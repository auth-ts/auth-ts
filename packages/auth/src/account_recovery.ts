import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionExpiration, getAuthSessionTables } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateItemId } from "./random"
import {
  createRecoveryCodeDeletionStatement,
  createRecoveryCodes,
  hashRecoveryCode
} from "./recovery_code"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generateChallenge } from "./webauthn/parse"

// Can only register a passkey. It is not an auth session.
export interface AccountRecoverySession {
  id: string
  userId: string
  secretHash: Uint8Array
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

  const accountRecoverySession: AccountRecoverySession = {
    id: generateItemId(),
    userId,
    secretHash: hashSessionSecret(accountRecoverySessionSecret),
    passkeyVerificationChallenge: generateChallenge(),
    passkeyWebauthnCredentialId: null,
    passkeyCOSEPublicKey: null,
    passkeyWebauthnAuthenticatorId: null,
    passkeyVerified: false,
    createdAt: getCurrentTimeSecondPrecision()
  }

  const results = await server.database.transaction([
    {
      statement: `INSERT INTO account_recovery_session (id, user_id, secret_hash, passkey_verification_challenge, created_at)
SELECT ?, user.id, ?, ?, ? FROM user
INNER JOIN recovery_code ON recovery_code.user_id = user.id
WHERE user.id = ?
AND user.passkey_only = 1
AND recovery_code.code_hash = ?
RETURNING id`,
      params: [
        accountRecoverySession.id,
        accountRecoverySession.secretHash,
        accountRecoverySession.passkeyVerificationChallenge,
        toUnixSeconds(accountRecoverySession.createdAt),
        accountRecoverySession.userId,
        hashRecoveryCode(recoveryCode)
      ]
    },
    createRecoveryCodeDeletionStatement(userId, recoveryCode)
  ])

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }

  return { accountRecoverySession, accountRecoverySessionSecret }
}

export async function getAccountRecoverySession(
  server: Server,
  accountRecoverySessionId: string
): Promise<AccountRecoverySession> {
  const row = await server.database.queryOne(
    "SELECT user_id, secret_hash, passkey_verification_challenge, passkey_webauthn_credential_id, passkey_cose_public_key, passkey_webauthn_authenticator_id, passkey_verified, created_at FROM account_recovery_session WHERE id = ?",
    [accountRecoverySessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const accountRecoverySession: AccountRecoverySession = {
    id: accountRecoverySessionId,
    userId: row.string(0),
    secretHash: row.bytes(1),
    passkeyVerificationChallenge: row.bytes(2),
    passkeyWebauthnCredentialId: row.bytesNullable(3),
    passkeyCOSEPublicKey: row.bytesNullable(4),
    passkeyWebauthnAuthenticatorId: row.bytesNullable(5),
    passkeyVerified: Boolean(row.number(6)),
    createdAt: fromUnixSeconds(row.number(7))
  }

  if (Date.now() - accountRecoverySession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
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
  const accountRecoverySessionToken = getCookie(request, accountRecoverySessionTokenCookieName)

  if (accountRecoverySessionToken === null) {
    throw new InvalidAccountRecoverySessionTokenError()
  }

  const accountRecoverySession = await validateAccountRecoverySessionToken(
    server,
    accountRecoverySessionToken
  )

  return { accountRecoverySession, accountRecoverySessionToken }
}

// A passkey that turned out not to work can still be replaced.
export async function setAccountRecoverySessionPasskeyWebauthnCredential(
  server: Server,
  accountRecoverySessionId: string,
  webauthnCredentialId: Uint8Array,
  cosePublicKey: Uint8Array,
  webauthnAuthenticatorId: Uint8Array
): Promise<void> {
  const result = await server.database.query(
    `UPDATE account_recovery_session
SET passkey_cose_public_key = ?, passkey_webauthn_credential_id = ?, passkey_webauthn_authenticator_id = ?
WHERE id = ? AND passkey_verified = 0 RETURNING id`,
    [cosePublicKey, webauthnCredentialId, webauthnAuthenticatorId, accountRecoverySessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function setAccountRecoverySessionPasskeyAsVerified(
  server: Server,
  accountRecoverySessionId: string,
  webauthnCredentialId: Uint8Array
): Promise<void> {
  const result = await server.database.query(
    "UPDATE account_recovery_session SET passkey_verified = 1 WHERE id = ? AND passkey_webauthn_credential_id = ? AND passkey_verified = 0 RETURNING id",
    [accountRecoverySessionId, webauthnCredentialId]
  )

  if (result.count() < 1) {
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
  const authSessionSecret = generateSessionSecret()

  const authSession: AuthSession = {
    id: generateItemId(),
    userId,
    secretHash: hashSessionSecret(authSessionSecret),
    createdAt: now,
    updatedAt: now,
    expiresAt: createAuthSessionExpiration(server, now),
    ipAddress: server.ipAddress,
    ipCountry: server.ipCountry,
    userAgent: server.userAgent
  }

  // Everything after the first insert depends on it.
  const condition = "EXISTS (SELECT 1 FROM passkey WHERE id = ?)"
  const { recoveryCodes, statements } = createRecoveryCodes(userId, condition, [passkeyId], now)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      createSigninMethodLockStatement(userId),
      {
        statement: `INSERT INTO passkey (id, user_id, webauthn_credential_id, cose_public_key, webauthn_authenticator_id, name, created_at)
SELECT ?, user.id, account_recovery_session.passkey_webauthn_credential_id, account_recovery_session.passkey_cose_public_key, account_recovery_session.passkey_webauthn_authenticator_id, ?, ? FROM account_recovery_session
INNER JOIN user ON user.id = account_recovery_session.user_id
WHERE account_recovery_session.id = ?
AND account_recovery_session.passkey_verified = 1
AND user.id = ?
AND user.passkey_only = 1
RETURNING id`,
        params: [passkeyId, passkeyName, toUnixSeconds(now), accountRecoverySessionId, userId]
      },
      ...[...getAuthSessionTables(server), "account_deletion_session"].map((table) => ({
        statement: `DELETE FROM ${table} WHERE auth_session_id IN (SELECT id FROM auth_session WHERE user_id = ?) AND ${condition}`,
        params: [userId, passkeyId]
      })),
      {
        statement: `DELETE FROM auth_session WHERE user_id = ? AND ${condition}`,
        params: [userId, passkeyId]
      },
      {
        statement: `DELETE FROM passkey WHERE user_id = ? AND id <> ? AND ${condition}`,
        params: [userId, passkeyId, passkeyId]
      },
      ...statements,
      {
        statement: `INSERT INTO auth_session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, ip_country, user_agent)
SELECT ?, id, ?, ?, ?, ?, ?, ?, ? FROM user WHERE id = ? AND ${condition}`,
        params: [
          authSession.id,
          authSession.secretHash,
          toUnixSeconds(authSession.createdAt),
          toUnixSeconds(authSession.updatedAt),
          toUnixSeconds(authSession.expiresAt),
          authSession.ipAddress,
          authSession.ipCountry,
          authSession.userAgent,
          authSession.userId,
          passkeyId
        ]
      },
      {
        statement: `DELETE FROM account_recovery_session WHERE user_id = ? AND ${condition}`,
        params: [userId, passkeyId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete account recovery: ${String(error)}`)
  }

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }

  return { passkeyId, recoveryCodes, authSession, authSessionSecret }
}

export async function deleteAccountRecoverySession(
  server: Server,
  accountRecoverySessionId: string
): Promise<void> {
  const result = await server.database.query(
    "DELETE FROM account_recovery_session WHERE id = ? RETURNING id",
    [accountRecoverySessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}
