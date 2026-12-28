import { sessionTokenCookieNames } from "./action_definitions"
import { type Check, DatabaseConstraintError, type Where } from "./database_adapter"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import {
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionPasskeyRegistration,
  insertUserChange
} from "./identity_verification"
import { createId, createIdValues } from "./ids"
import type { Passkey } from "./passkey"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, validateFlowSessionToken } from "./session_token"
import { createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createUserVerificationInsertStep,
  createVerificationDeletionStep,
  deleteUserVerification
} from "./verification"
import { generateChallenge } from "./webauthn/parse"

export interface PasskeyRegistrationSession {
  id: string
  sessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  webauthnUserHandle: string
  passkeyRegistrationChallenge: Uint8Array | null
  passkeyCOSEPublicKey: Uint8Array | null
  passkeyWebauthnCredentialId: Uint8Array | null
  passkeyWebauthnAuthenticatorId: Uint8Array | null
  createdAt: Date
}

export async function createPasskeyRegistrationSession(
  server: Server,
  sessionId: string,
  webauthnUserHandle: string
): Promise<{
  passkeyRegistrationSession: PasskeyRegistrationSession
  passkeyRegistrationSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const passkeyRegistrationSessionSecret = generateSessionSecret()

  const secretHash = hashSessionSecret(passkeyRegistrationSessionSecret)
  const passkeyRegistrationChallenge = generateChallenge()

  const insertStep = createUserVerificationInsertStep({
    action: "passkey_registration",
    sessionId,
    secretHash,
    createdAt: now
  })

  const { id, identityVerificationSession, identityVerificationSessionSecret } =
    await insertUserChange(
      server,
      sessionId,
      {
        verifyingAction: identityVerificationSessionVerifyingActionPasskeyRegistration,
        insertStep: {
          ...insertStep,
          values: {
            ...insertStep.values,
            ...(server.webauthnUserHandles && { targetId: webauthnUserHandle }),
            passkeyVerificationChallenge: passkeyRegistrationChallenge
          }
        },
        createdAt: now
      },
      true
    )

  return {
    passkeyRegistrationSession: {
      id,
      sessionId,
      secretHash,
      identityVerified: false,
      webauthnUserHandle,
      passkeyRegistrationChallenge,
      passkeyCOSEPublicKey: null,
      passkeyWebauthnCredentialId: null,
      passkeyWebauthnAuthenticatorId: null,
      createdAt: now
    },
    passkeyRegistrationSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getPasskeyRegistrationSession(
  server: Server,
  passkeyRegistrationSessionId: string
): Promise<PasskeyRegistrationSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: passkeyRegistrationSessionId,
      action: "passkey_registration",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: [
      "userId",
      "sessionId",
      "targetId",
      "secretHash",
      "identityVerified",
      "passkeyVerificationChallenge",
      "cosePublicKey",
      "webauthnCredentialId",
      "webauthnAuthenticatorId",
      "createdAt"
    ]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const passkeyRegistrationSession: PasskeyRegistrationSession = {
    id: passkeyRegistrationSessionId,
    sessionId: record.sessionId!,
    secretHash: record.secretHash!,
    identityVerified: record.identityVerified,
    webauthnUserHandle: record.targetId ?? record.userId!,
    passkeyRegistrationChallenge: record.passkeyVerificationChallenge,
    passkeyCOSEPublicKey: record.cosePublicKey,
    passkeyWebauthnCredentialId: record.webauthnCredentialId,
    passkeyWebauthnAuthenticatorId: record.webauthnAuthenticatorId,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return passkeyRegistrationSession
}

export class InvalidPasskeyRegistrationSessionTokenError extends Error {
  constructor() {
    super("invalid passkey registration session token")
  }
}

export async function validatePasskeyRegistrationSessionToken(
  server: Server,
  passkeyRegistrationSessionToken: string
): Promise<PasskeyRegistrationSession> {
  return await validateFlowSessionToken(server, passkeyRegistrationSessionToken, {
    getSession: getPasskeyRegistrationSession,
    invalidTokenError: InvalidPasskeyRegistrationSessionTokenError,
    label: "passkey registration session"
  })
}

export const passkeyRegistrationSessionTokenCookieName: string =
  sessionTokenCookieNames.passkeyRegistrationSessionToken

export async function validateRequestPasskeyRegistrationSessionToken(
  server: Server,
  request: Request
): Promise<{
  passkeyRegistrationSession: PasskeyRegistrationSession
  passkeyRegistrationSessionToken: string
}> {
  const passkeyRegistrationSessionToken = getServerCookie(
    server,
    passkeyRegistrationSessionTokenCookieName,
    request
  )

  // The columns only exist with the option.
  if (passkeyRegistrationSessionToken === null || !server.authMethods.passkey) {
    throw new InvalidPasskeyRegistrationSessionTokenError()
  }

  const passkeyRegistrationSession = await validatePasskeyRegistrationSessionToken(
    server,
    passkeyRegistrationSessionToken
  )

  return { passkeyRegistrationSession, passkeyRegistrationSessionToken }
}

export async function setPasskeyRegistrationSessionPasskeyWebauthnCredential(
  server: Server,
  passkeyRegistrationSessionId: string,
  webauthnCredentialId: Uint8Array,
  cosePublicKey: Uint8Array,
  webauthnAuthenticatorId: Uint8Array
): Promise<void> {
  const count = await server.database.update("verification", {
    where: {
      id: passkeyRegistrationSessionId,
      action: "passkey_registration",
      cosePublicKey: null,
      webauthnCredentialId: null,
      webauthnAuthenticatorId: null
    },
    set: { cosePublicKey, webauthnCredentialId, webauthnAuthenticatorId }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export const maxPasskeyCountLimit = 10

export async function completePasskeyRegistration(
  server: Server,
  passkeyRegistrationSession: PasskeyRegistrationSession,
  userId: string,
  passkeyName: string
): Promise<Passkey> {
  const {
    id,
    webauthnUserHandle,
    passkeyWebauthnCredentialId: webauthnCredentialId,
    passkeyCOSEPublicKey: cosePublicKey,
    passkeyWebauthnAuthenticatorId: webauthnAuthenticatorId
  } = passkeyRegistrationSession

  if (webauthnCredentialId === null || cosePublicKey === null || webauthnAuthenticatorId === null) {
    throw new ItemNotFoundError()
  }

  const now = getCurrentTimeSecondPrecision()

  const passkeyId = createId(server, "passkey")

  const passkey = {
    userId,
    webauthnCredentialId,
    cosePublicKey,
    webauthnAuthenticatorId,
    name: passkeyName
  }

  const verified = {
    id,
    action: "passkey_registration",
    userId,
    webauthnCredentialId,
    identityVerified: true
  }

  // Two sessions can both have started before the user had a passkey. Passkeys from before the database
  // made the IDs have no handle, which stands for the user ID.
  const otherHandles: Where<"passkey", never>[] = [
    { webauthnUserHandle: { not: webauthnUserHandle } },
    ...(webauthnUserHandle === userId ? [] : [{ webauthnUserHandle: null }])
  ]

  const sameHandle: Check[] = server.webauthnUserHandles
    ? [{ missing: "passkey", where: { userId, or: otherHandles } }]
    : []

  let passkeyCount
  let insertedId

  try {
    ;[, passkeyCount, insertedId] = await server.database.transaction([
      // On Postgres, two at the same moment could otherwise both count the same passkeys.
      createSigninMethodLockStep(userId),
      { count: "passkey", where: { userId } },
      {
        insert: "passkey",
        from: {
          table: "verification",
          where: verified
        },
        values: {
          ...createIdValues(passkeyId),
          ...passkey,
          ...(server.webauthnUserHandles && { webauthnUserHandle }),
          createdAt: toUnixSeconds(now)
        },
        when: [{ count: "passkey", where: { userId }, lt: maxPasskeyCountLimit }, ...sameHandle],
        result: "id"
      },
      passkeyId === null
        ? createVerificationDeletionStep(verified, [
            { exists: "passkey", where: { webauthnCredentialId, userId } }
          ])
        : createVerificationDeletionStep({ id, action: "passkey_registration" }, [
            { exists: "passkey", where: { id: passkeyId } }
          ])
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete passkey registration: ${String(error)}`)
  }

  if (insertedId === null) {
    if (passkeyCount >= maxPasskeyCountLimit) {
      throw new ItemConflictError()
    }

    throw new ItemNotFoundError()
  }

  return { ...passkey, id: insertedId, webauthnUserHandle, createdAt: now }
}

export async function deletePasskeyRegistrationSession(
  server: Server,
  passkeyRegistrationSessionId: string
): Promise<void> {
  await deleteUserVerification(server, passkeyRegistrationSessionId, "passkey_registration")
}
