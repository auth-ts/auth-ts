import { sessionTokenCookieNames } from "./action_definitions"
import { type Session, createSessionInsertInput, generateSession } from "./session"
import { type Check, DatabaseConstraintError, parent, type Where } from "./database_adapter"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import {
  createPendingPasskey,
  type PasskeyCredential,
  passkeyCredentialFields,
  type PendingPasskey
} from "./passkey"
import { createId, createIdResult, createIdValues } from "./ids"
import {
  createRecoveryCodeDeletionStep,
  createRecoveryCodes,
  hashRecoveryCode,
  type RecoveryCodeUser
} from "./recovery_code"
import {
  createPasskeyPrompt,
  createRegistrationChallenge,
  type PasskeyPrompt,
  replaceRegistrationChallenge
} from "./passkey_algorithms"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, validateFlowSessionToken } from "./session_token"
import { createSigninMethodLockStep } from "./signin_method"
import { createVerificationTimes, deleteVerification } from "./verification"
import { createSignCountCondition } from "./webauthn"

// Can only register a passkey. It is not a signed-in session.
export interface AccountRecoverySession extends PendingPasskey, PasskeyPrompt {
  id: string
  userId: string
  secretHash: Uint8Array
  webauthnUserHandle: string
  passkeyVerificationChallenge: Uint8Array
  passkeyVerified: boolean
  createdAt: Date
}

export async function createAccountRecoverySession(
  server: Server,
  { userId, webauthnUserHandle }: RecoveryCodeUser,
  recoveryCode: string
): Promise<{
  accountRecoverySession: AccountRecoverySession
  accountRecoverySessionSecret: Uint8Array
}> {
  const accountRecoverySessionSecret = generateSessionSecret()
  const challenge = createRegistrationChallenge(server)

  const accountRecoverySession = {
    // The new passkey replaces the others, and belongs to the same account.
    webauthnUserHandle,
    userId,
    secretHash: hashSessionSecret(accountRecoverySessionSecret),
    ...createPasskeyPrompt(server, challenge, null),
    passkeyVerificationChallenge: challenge,
    ...createPendingPasskey({}),
    passkeyVerified: false,
    createdAt: new Date()
  }

  const [, id] = await server.database.transaction([
    // Replacing the recovery codes ends what was started with the old ones, so it has to see this one.
    createSigninMethodLockStep(userId),
    {
      insert: "verification",
      from: { table: "user", where: { id: userId, passkeyOnly: true } },
      values: {
        ...createIdValues(createId(server, "verification")),
        action: "account_recovery",
        ...(server.webauthnUserHandles && { targetId: accountRecoverySession.webauthnUserHandle }),
        userId,
        secretHash: accountRecoverySession.secretHash,
        passkeyVerificationChallenge: accountRecoverySession.passkeyVerificationChallenge,
        ...createVerificationTimes(accountRecoverySession.createdAt)
      },
      when: [
        { exists: "recoveryCode", where: { userId, codeHash: hashRecoveryCode(recoveryCode) } }
      ],
      result: "id"
    },
    createRecoveryCodeDeletionStep(userId, recoveryCode)
  ])

  if (id === null) {
    throw new ItemNotFoundError()
  }

  return { accountRecoverySession: { ...accountRecoverySession, id }, accountRecoverySessionSecret }
}

export async function getAccountRecoverySession(
  server: Server,
  accountRecoverySessionId: string
): Promise<AccountRecoverySession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: accountRecoverySessionId,
      action: "account_recovery",
      expiresAt: { gt: new Date() }
    },
    select: [
      "userId",
      "targetId",
      "secretHash",
      "passkeyVerificationChallenge",
      ...passkeyCredentialFields,
      "identityVerified",
      "createdAt"
    ]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const challenge = record.passkeyVerificationChallenge!
  // Also checks a passkey that was already verified.
  const prompt = createPasskeyPrompt(server, challenge, record.cosePublicKey)

  const accountRecoverySession: AccountRecoverySession = {
    id: accountRecoverySessionId,
    userId: record.userId!,
    secretHash: record.secretHash!,
    webauthnUserHandle: record.targetId ?? record.userId!,
    ...(record.identityVerified ? createPasskeyPrompt(server, null, null) : prompt),
    passkeyVerificationChallenge: challenge,
    ...createPendingPasskey(record),
    passkeyVerified: record.identityVerified,
    createdAt: record.createdAt
  }

  return accountRecoverySession
}

export class InvalidAccountRecoverySessionTokenError extends Error {
  constructor() {
    super("invalid account recovery session token")
  }
}

export async function validateAccountRecoverySessionToken(
  server: Server,
  accountRecoverySessionToken: string
): Promise<AccountRecoverySession> {
  return await validateFlowSessionToken(server, accountRecoverySessionToken, {
    getSession: getAccountRecoverySession,
    invalidTokenError: InvalidAccountRecoverySessionTokenError,
    label: "account recovery session"
  })
}

export const accountRecoverySessionTokenCookieName: string =
  sessionTokenCookieNames.accountRecoverySessionToken

export async function validateRequestAccountRecoverySessionToken(
  server: Server,
  request: Request
): Promise<{
  accountRecoverySession: AccountRecoverySession
  accountRecoverySessionToken: string
}> {
  const accountRecoverySessionToken = getServerCookie(
    server,
    accountRecoverySessionTokenCookieName,
    request
  )

  // The columns only exist with the option.
  if (accountRecoverySessionToken === null || !server.passkeyOnlyTables) {
    throw new InvalidAccountRecoverySessionTokenError()
  }

  const accountRecoverySession = await validateAccountRecoverySessionToken(
    server,
    accountRecoverySessionToken
  )

  return { accountRecoverySession, accountRecoverySessionToken }
}

export async function setAccountRecoverySessionPasskeyWebauthnCredential(
  server: Server,
  accountRecoverySessionId: string,
  expectedPasskeyVerificationChallenge: Uint8Array,
  credential: PasskeyCredential
): Promise<void> {
  const count = await server.database.update("verification", {
    where: {
      id: accountRecoverySessionId,
      action: "account_recovery",
      identityVerified: false,
      passkeyVerificationChallenge: expectedPasskeyVerificationChallenge
    },
    set: {
      ...credential,
      passkeyVerificationChallenge: replaceRegistrationChallenge(
        expectedPasskeyVerificationChallenge
      ),
      updatedAt: { max: new Date() }
    }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function setAccountRecoverySessionPasskeyAsVerified(
  server: Server,
  accountRecoverySessionId: string,
  webauthnCredentialId: Uint8Array,
  signCount: number
): Promise<void> {
  const count = await server.database.update("verification", {
    where: {
      id: accountRecoverySessionId,
      action: "account_recovery",
      webauthnCredentialId,
      signCount: createSignCountCondition(signCount),
      identityVerified: false
    },
    set: { identityVerified: true, signCount, updatedAt: { max: new Date() } }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeAccountRecovery(
  server: Server,
  { id, userId, passkeyWebauthnCredentialId }: AccountRecoverySession,
  passkeyName: string
): Promise<{
  passkeyId: string
  recoveryCodes: string[]
  session: Session
  sessionSecret: Uint8Array
}> {
  const now = new Date()

  if (passkeyWebauthnCredentialId === null) {
    throw new ItemNotFoundError()
  }

  const newPasskeyId = createId(server, "passkey")
  const { session, sessionSecret } = generateSession(server, userId, now)

  const verified: Where<"verification", never> = {
    id,
    action: "account_recovery",
    userId,
    identityVerified: true,
    ...(newPasskeyId === null && { webauthnCredentialId: passkeyWebauthnCredentialId })
  }

  const passkeyOnly: Check = { exists: "user", where: { id: userId, passkeyOnly: true } }

  // Everything after the first insert depends on it. Without its ID, the passkey could also have been
  // there before, so the recovery then has to be there until the end.
  const when: Check[] =
    newPasskeyId === null
      ? [
          { exists: "verification", where: verified },
          passkeyOnly,
          {
            exists: "passkey",
            where: { userId, webauthnCredentialId: passkeyWebauthnCredentialId }
          }
        ]
      : [{ exists: "passkey", where: { id: newPasskeyId } }]

  const otherPasskeys: Where<"passkey"> =
    newPasskeyId === null
      ? { userId, webauthnCredentialId: { not: passkeyWebauthnCredentialId } }
      : { userId, id: { not: newPasskeyId } }

  const lastSteps =
    newPasskeyId === null ? [{ delete: "verification", where: verified, when } as const] : []

  const { recoveryCodes, steps } = createRecoveryCodes(server, userId, when, now)

  let results

  try {
    results = await server.database.transaction([
      createSigninMethodLockStep(userId),
      {
        insert: "passkey",
        from: {
          table: "verification",
          where: verified
        },
        values: {
          ...createIdValues(newPasskeyId),
          userId,
          ...(server.webauthnUserHandles && { webauthnUserHandle: parent("targetId") }),
          webauthnCredentialId: parent("webauthnCredentialId"),
          cosePublicKey: parent("cosePublicKey"),
          webauthnAuthenticatorId: parent("webauthnAuthenticatorId"),
          backupEligible: parent("backupEligible"),
          signCount: parent("signCount"),
          name: passkeyName,
          createdAt: now
        },
        when: [passkeyOnly],
        result: "id"
      },
      {
        delete: "verification",
        where: {
          userId,
          ...(newPasskeyId === null && { id: { not: id } }),
          or: [
            { sessionId: { not: null } },
            { action: { in: ["account_recovery", "remembered_device"] } }
          ]
        },
        when
      },
      { delete: "session", where: { userId }, when },
      { delete: "passkey", where: otherPasskeys, when },
      ...steps,
      {
        insert: "session",
        ...createSessionInsertInput(server, session, when),
        ...createIdResult(session.id)
      },
      ...lastSteps
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete account recovery: ${String(error)}`)
  }

  const passkeyId = results[1]
  const sessionId = session.id ?? (results.at(-1 - lastSteps.length) as string | null)

  if (passkeyId === null || sessionId === null) {
    throw new ItemNotFoundError()
  }

  return {
    passkeyId,
    recoveryCodes,
    session: { ...session, id: sessionId, userId },
    sessionSecret
  }
}

export async function deleteAccountRecoverySession(
  server: Server,
  accountRecoverySessionId: string
): Promise<void> {
  await deleteVerification(server, accountRecoverySessionId, ["account_recovery"])
}
