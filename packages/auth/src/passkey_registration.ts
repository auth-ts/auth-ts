import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { DatabaseConstraintError } from "./database_adapter"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionPasskeyRegistration
} from "./identity_verification"
import type { Passkey } from "./passkey"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createUserVerificationInsertStep,
  createVerificationDeletionStep,
  deleteUserVerification,
  insertUserVerification
} from "./verification"
import { generateChallenge } from "./webauthn/parse"

export interface PasskeyRegistrationSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  passkeyRegistrationChallenge: Uint8Array | null
  passkeyCOSEPublicKey: Uint8Array | null
  passkeyWebauthnCredentialId: Uint8Array | null
  passkeyWebauthnAuthenticatorId: Uint8Array | null
  createdAt: Date
}

function compareSecretAgainstHash(
  passkeyRegistrationSession: PasskeyRegistrationSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), passkeyRegistrationSession.secretHash)
}

export async function createPasskeyRegistrationSession(
  server: Server,
  authSessionId: string
): Promise<{
  passkeyRegistrationSession: PasskeyRegistrationSession
  passkeyRegistrationSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const passkeyRegistrationSessionSecret = generateSessionSecret()

  const passkeyRegistrationSession: PasskeyRegistrationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(passkeyRegistrationSessionSecret),
    identityVerified: false,
    passkeyRegistrationChallenge: generateChallenge(),
    passkeyCOSEPublicKey: null,
    passkeyWebauthnCredentialId: null,
    passkeyWebauthnAuthenticatorId: null,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionPasskeyRegistration,
      passkeyRegistrationSession.id,
      now
    )

  const insertStep = createUserVerificationInsertStep({
    id: passkeyRegistrationSession.id,
    action: "passkey_registration",
    authSessionId,
    secretHash: passkeyRegistrationSession.secretHash,
    createdAt: now
  })

  await insertUserVerification(server, authSessionId, [
    {
      ...insertStep,
      values: {
        ...insertStep.values,
        passkeyVerificationChallenge: passkeyRegistrationSession.passkeyRegistrationChallenge
      }
    },
    createIdentityVerificationSessionInsertStep(server, identityVerificationSession)
  ])

  return {
    passkeyRegistrationSession,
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
      "sessionId",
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
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    identityVerified: record.identityVerified,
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
  let passkeyRegistrationSessionId: string
  let passkeyRegistrationSessionSecret: Uint8Array

  try {
    ;({ sessionId: passkeyRegistrationSessionId, sessionSecret: passkeyRegistrationSessionSecret } =
      parseSessionToken(passkeyRegistrationSessionToken))
  } catch {
    throw new InvalidPasskeyRegistrationSessionTokenError()
  }

  let passkeyRegistrationSession: PasskeyRegistrationSession

  try {
    passkeyRegistrationSession = await getPasskeyRegistrationSession(
      server,
      passkeyRegistrationSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPasskeyRegistrationSessionTokenError()
    }

    throw new Error(`failed to get passkey registration session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(passkeyRegistrationSession, passkeyRegistrationSessionSecret)) {
    throw new InvalidPasskeyRegistrationSessionTokenError()
  }

  return passkeyRegistrationSession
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
    passkeyWebauthnCredentialId: webauthnCredentialId,
    passkeyCOSEPublicKey: cosePublicKey,
    passkeyWebauthnAuthenticatorId: webauthnAuthenticatorId
  } = passkeyRegistrationSession

  if (webauthnCredentialId === null || cosePublicKey === null || webauthnAuthenticatorId === null) {
    throw new ItemNotFoundError()
  }

  const now = getCurrentTimeSecondPrecision()

  const passkey: Passkey = {
    id: generateItemId(),
    userId,
    webauthnCredentialId,
    cosePublicKey,
    webauthnAuthenticatorId,
    name: passkeyName,
    createdAt: now
  }

  let passkeyCount
  let count

  try {
    ;[, passkeyCount, count] = await server.database.transaction([
      // On Postgres, two at the same moment could otherwise both count the same passkeys.
      createSigninMethodLockStep(userId),
      { count: "passkey", where: { userId } },
      {
        insert: "passkey",
        from: {
          table: "verification",
          where: {
            id,
            action: "passkey_registration",
            userId,
            webauthnCredentialId,
            identityVerified: true
          }
        },
        values: { ...passkey, createdAt: toUnixSeconds(now) },
        when: [{ count: "passkey", where: { userId }, lt: maxPasskeyCountLimit }],
        result: "count"
      },
      createVerificationDeletionStep({ id, action: "passkey_registration" }, [
        { exists: "passkey", where: { id: passkey.id } }
      ])
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete passkey registration: ${String(error)}`)
  }

  if (count < 1) {
    if (passkeyCount >= maxPasskeyCountLimit) {
      throw new ItemConflictError()
    }

    throw new ItemNotFoundError()
  }

  return passkey
}

export async function deletePasskeyRegistrationSession(
  server: Server,
  passkeyRegistrationSessionId: string
): Promise<void> {
  await deleteUserVerification(server, passkeyRegistrationSessionId, "passkey_registration")
}
