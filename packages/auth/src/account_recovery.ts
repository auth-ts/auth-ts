import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionInsertInput, generateAuthSession } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { type Check, DatabaseConstraintError, parent } from "./database_adapter"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateItemId } from "./random"
import {
  createRecoveryCodeDeletionStep,
  createRecoveryCodes,
  hashRecoveryCode
} from "./recovery_code"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createVerificationExpiration, deleteVerification } from "./verification"
import { generateChallenge } from "./webauthn/parse"

// Can only register a passkey. It is not an auth session.
export interface AccountRecoverySession {
  id: string
  userId: string
  secretHash: Uint8Array
  passkeyRegistrationChallenge: Uint8Array | null
  passkeyVerificationChallenge: Uint8Array
  passkeyWebauthnCredentialId: Uint8Array | null
  passkeyCOSEPublicKey: Uint8Array | null
  passkeyWebauthnAuthenticatorId: Uint8Array | null
  passkeyVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  accountRecoverySession: AccountRecoverySession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), accountRecoverySession.secretHash)
}

export async function createAccountRecoverySession(
  server: Server,
  userId: string,
  recoveryCode: string
): Promise<{
  accountRecoverySession: AccountRecoverySession
  accountRecoverySessionSecret: Uint8Array
}> {
  const accountRecoverySessionSecret = generateSessionSecret()
  const passkeyRegistrationChallenge = generateChallenge()

  const accountRecoverySession: AccountRecoverySession = {
    id: generateItemId(),
    userId,
    secretHash: hashSessionSecret(accountRecoverySessionSecret),
    passkeyRegistrationChallenge,
    passkeyVerificationChallenge: passkeyRegistrationChallenge,
    passkeyWebauthnCredentialId: null,
    passkeyCOSEPublicKey: null,
    passkeyWebauthnAuthenticatorId: null,
    passkeyVerified: false,
    createdAt: getCurrentTimeSecondPrecision()
  }

  const [, count] = await server.database.transaction([
    // Replacing the recovery codes ends what was started with the old ones, so it has to see this one.
    createSigninMethodLockStep(userId),
    {
      insert: "verification",
      from: { table: "user", where: { id: userId, passkeyOnly: true } },
      values: {
        id: accountRecoverySession.id,
        action: "account_recovery",
        userId,
        secretHash: accountRecoverySession.secretHash,
        passkeyVerificationChallenge: accountRecoverySession.passkeyVerificationChallenge,
        createdAt: toUnixSeconds(accountRecoverySession.createdAt),
        expiresAt: toUnixSeconds(createVerificationExpiration(accountRecoverySession.createdAt))
      },
      when: [
        { exists: "recoveryCode", where: { userId, codeHash: hashRecoveryCode(recoveryCode) } }
      ],
      result: "count"
    },
    createRecoveryCodeDeletionStep(userId, recoveryCode)
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return { accountRecoverySession, accountRecoverySessionSecret }
}

export async function getAccountRecoverySession(
  server: Server,
  accountRecoverySessionId: string
): Promise<AccountRecoverySession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: accountRecoverySessionId,
      action: "account_recovery",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: [
      "userId",
      "secretHash",
      "passkeyVerificationChallenge",
      "webauthnCredentialId",
      "cosePublicKey",
      "webauthnAuthenticatorId",
      "identityVerified",
      "createdAt"
    ]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const accountRecoverySession: AccountRecoverySession = {
    id: accountRecoverySessionId,
    userId: record.userId!,
    secretHash: record.secretHash!,
    passkeyRegistrationChallenge: record.identityVerified
      ? null
      : record.passkeyVerificationChallenge,
    passkeyVerificationChallenge: record.passkeyVerificationChallenge!,
    passkeyWebauthnCredentialId: record.webauthnCredentialId,
    passkeyCOSEPublicKey: record.cosePublicKey,
    passkeyWebauthnAuthenticatorId: record.webauthnAuthenticatorId,
    passkeyVerified: record.identityVerified,
    createdAt: fromUnixSeconds(record.createdAt)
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
  let accountRecoverySessionId: string
  let accountRecoverySessionSecret: Uint8Array

  try {
    ;({ sessionId: accountRecoverySessionId, sessionSecret: accountRecoverySessionSecret } =
      parseSessionToken(accountRecoverySessionToken))
  } catch {
    throw new InvalidAccountRecoverySessionTokenError()
  }

  let accountRecoverySession: AccountRecoverySession

  try {
    accountRecoverySession = await getAccountRecoverySession(server, accountRecoverySessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidAccountRecoverySessionTokenError()
    }

    throw new Error(`failed to get account recovery session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(accountRecoverySession, accountRecoverySessionSecret)) {
    throw new InvalidAccountRecoverySessionTokenError()
  }

  return accountRecoverySession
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
  webauthnCredentialId: Uint8Array,
  cosePublicKey: Uint8Array,
  webauthnAuthenticatorId: Uint8Array
): Promise<void> {
  const count = await server.database.update("verification", {
    where: {
      id: accountRecoverySessionId,
      action: "account_recovery",
      identityVerified: false,
      passkeyVerificationChallenge: expectedPasskeyVerificationChallenge
    },
    set: {
      cosePublicKey,
      webauthnCredentialId,
      webauthnAuthenticatorId,
      passkeyVerificationChallenge: generateChallenge()
    }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function setAccountRecoverySessionPasskeyAsVerified(
  server: Server,
  accountRecoverySessionId: string,
  webauthnCredentialId: Uint8Array
): Promise<void> {
  const count = await server.database.update("verification", {
    where: {
      id: accountRecoverySessionId,
      action: "account_recovery",
      webauthnCredentialId,
      identityVerified: false
    },
    set: { identityVerified: true }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeAccountRecovery(
  server: Server,
  accountRecoverySessionId: string,
  userId: string,
  passkeyName: string
): Promise<{
  passkeyId: string
  recoveryCodes: string[]
  authSession: AuthSession
  authSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const passkeyId = generateItemId()
  const { authSession, authSessionSecret } = generateAuthSession(server, userId, now)

  // Everything after the first insert depends on it.
  const when: Check[] = [{ exists: "passkey", where: { id: passkeyId } }]
  const { recoveryCodes, steps } = createRecoveryCodes(userId, when, now)

  let count

  try {
    ;[, count] = await server.database.transaction([
      createSigninMethodLockStep(userId),
      {
        insert: "passkey",
        from: {
          table: "verification",
          where: {
            id: accountRecoverySessionId,
            action: "account_recovery",
            userId,
            identityVerified: true
          }
        },
        values: {
          id: passkeyId,
          userId,
          webauthnCredentialId: parent("webauthnCredentialId"),
          cosePublicKey: parent("cosePublicKey"),
          webauthnAuthenticatorId: parent("webauthnAuthenticatorId"),
          name: passkeyName,
          createdAt: toUnixSeconds(now)
        },
        when: [{ exists: "user", where: { id: userId, passkeyOnly: true } }],
        result: "count"
      },
      {
        delete: "verification",
        where: {
          userId,
          or: [
            { sessionId: { not: null } },
            { action: { in: ["account_recovery", "remembered_device"] } }
          ]
        },
        when
      },
      { delete: "session", where: { userId }, when },
      { delete: "passkey", where: { userId, id: { not: passkeyId } }, when },
      ...steps,
      { insert: "session", ...createAuthSessionInsertInput(server, authSession, when) }
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete account recovery: ${String(error)}`)
  }

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return { passkeyId, recoveryCodes, authSession, authSessionSecret }
}

export async function deleteAccountRecoverySession(
  server: Server,
  accountRecoverySessionId: string
): Promise<void> {
  await deleteVerification(server, accountRecoverySessionId, ["account_recovery"])
}
