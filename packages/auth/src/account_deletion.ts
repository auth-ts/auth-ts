import { sessionTokenCookieNames } from "./action_definitions"
import { getAuthSessionTables } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemNotFoundError } from "./errors"
import type { IdentityVerificationSession } from "./identity_verification"
import { identityVerificationSessionVerifyingActionAccountDeletion } from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generateChallenge } from "./webauthn/parse"

export interface AccountDeletionSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  accountDeletionSession: AccountDeletionSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), accountDeletionSession.secretHash)
}

export async function createAccountDeletionSession(
  server: Server,
  authSessionId: string
): Promise<{
  accountDeletionSession: AccountDeletionSession
  accountDeletionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const accountDeletionSessionSecret = generateSessionSecret()

  const accountDeletionSession: AccountDeletionSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(accountDeletionSessionSecret),
    identityVerified: false,
    createdAt: now
  }

  const identityVerificationSessionSecret = generateSessionSecret()

  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionAccountDeletion,
    verifyingActionId: accountDeletionSession.id,
    passkeyVerificationChallenge: generateChallenge(),
    emailCodeHash: null,
    emailCodeSalt: null,
    phoneCodeHash: null,
    phoneCodeSalt: null,
    phoneCodeCreatedAt: null,
    createdAt: now
  }

  try {
    await server.database.transaction([
      {
        statement:
          "INSERT INTO account_deletion_session (id, auth_session_id, secret_hash, created_at) VALUES (?, ?, ?, ?)",
        params: [
          accountDeletionSession.id,
          accountDeletionSession.authSessionId,
          accountDeletionSession.secretHash,
          toUnixSeconds(accountDeletionSession.createdAt)
        ]
      },
      ...(server.identityVerification
        ? [
            {
              statement:
                "INSERT INTO identity_verification_session (id, auth_session_id, secret_hash, verifying_action, verifying_action_id, passkey_verification_challenge, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
              params: [
                identityVerificationSession.id,
                identityVerificationSession.authSessionId,
                identityVerificationSession.secretHash,
                identityVerificationSession.verifyingAction,
                identityVerificationSession.verifyingActionId,
                identityVerificationSession.passkeyVerificationChallenge,
                toUnixSeconds(identityVerificationSession.createdAt)
              ]
            }
          ]
        : [])
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError()
    }

    throw new Error(`failed to create account deletion session: ${String(error)}`)
  }

  return {
    accountDeletionSession,
    accountDeletionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getAccountDeletionSession(
  server: Server,
  accountDeletionSessionId: string
): Promise<AccountDeletionSession> {
  const row = await server.database.queryOne(
    "SELECT auth_session_id, secret_hash, identity_verified, created_at FROM account_deletion_session WHERE id = ?",
    [accountDeletionSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const accountDeletionSession: AccountDeletionSession = {
    id: accountDeletionSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    identityVerified: Boolean(row.number(2)),
    createdAt: fromUnixSeconds(row.number(3))
  }

  if (Date.now() - accountDeletionSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return accountDeletionSession
}

export class InvalidAccountDeletionSessionTokenError extends Error {
  constructor() {
    super("invalid account deletion session token")
  }
}

export async function validateAccountDeletionSessionToken(
  server: Server,
  accountDeletionSessionToken: string
): Promise<AccountDeletionSession> {
  let accountDeletionSessionId: string
  let accountDeletionSessionSecret: Uint8Array

  try {
    ;({ sessionId: accountDeletionSessionId, sessionSecret: accountDeletionSessionSecret } =
      parseSessionToken(accountDeletionSessionToken))
  } catch {
    throw new InvalidAccountDeletionSessionTokenError()
  }

  let accountDeletionSession: AccountDeletionSession

  try {
    accountDeletionSession = await getAccountDeletionSession(server, accountDeletionSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidAccountDeletionSessionTokenError()
    }

    throw new Error(`failed to get account deletion session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(accountDeletionSession, accountDeletionSessionSecret)) {
    throw new InvalidAccountDeletionSessionTokenError()
  }

  return accountDeletionSession
}

export const accountDeletionSessionTokenCookieName: string =
  sessionTokenCookieNames.accountDeletionSessionToken

export async function validateRequestAccountDeletionSessionToken(
  server: Server,
  request: Request
): Promise<{
  accountDeletionSession: AccountDeletionSession
  accountDeletionSessionToken: string
}> {
  const accountDeletionSessionToken = getCookie(request, accountDeletionSessionTokenCookieName)

  if (accountDeletionSessionToken === null) {
    throw new InvalidAccountDeletionSessionTokenError()
  }

  const accountDeletionSession = await validateAccountDeletionSessionToken(
    server,
    accountDeletionSessionToken
  )

  return { accountDeletionSession, accountDeletionSessionToken }
}

export async function setAccountDeletionSessionAsUserIdentityVerified(
  server: Server,
  accountDeletionSessionId: string
): Promise<void> {
  const result = await server.database.query(
    "UPDATE account_deletion_session SET identity_verified = 1 WHERE id = ? AND identity_verified = 0 RETURNING id",
    [accountDeletionSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeAccountDeletion(
  server: Server,
  accountDeletionSessionId: string
): Promise<void> {
  const { password, passkey, signinCode, oauth } = server.authMethods

  const userIdQuery = `SELECT auth_session.user_id FROM account_deletion_session
INNER JOIN auth_session ON account_deletion_session.auth_session_id = auth_session.id
WHERE account_deletion_session.id = ?
AND account_deletion_session.identity_verified = 1`

  // Some databases don't enforce foreign keys, so the user's rows are deleted here too.
  const userTables = [
    ...(password ? ["password_reset_session"] : []),
    ...(passkey ? ["passkey"] : []),
    ...(server.passkeyOnlyTables ? ["account_recovery_session"] : []),
    ...(server.recoveryCodeTables ? ["recovery_code"] : []),
    ...(signinCode && server.emailAddress ? ["email_code_signin_session"] : []),
    ...(signinCode && server.phoneNumber ? ["phone_code_signin_session"] : []),
    ...(oauth ? ["oauth_account"] : [])
  ]

  const authSessionIdsQuery = `SELECT id FROM auth_session WHERE user_id IN (${userIdQuery})`

  const [userRows] = await server.database.transaction([
    {
      statement: `DELETE FROM user WHERE id IN (${userIdQuery}) RETURNING id`,
      params: [accountDeletionSessionId]
    },
    ...userTables.map((table) => ({
      statement: `DELETE FROM ${table} WHERE user_id IN (${userIdQuery})`,
      params: [accountDeletionSessionId]
    })),
    ...getAuthSessionTables(server).map((table) => ({
      statement: `DELETE FROM ${table} WHERE auth_session_id IN (${authSessionIdsQuery})`,
      params: [accountDeletionSessionId]
    })),
    // The queries above read this account deletion session, so it is deleted last.
    {
      statement: `DELETE FROM account_deletion_session WHERE auth_session_id IN (${authSessionIdsQuery}) AND id <> ?`,
      params: [accountDeletionSessionId, accountDeletionSessionId]
    },
    {
      statement: `DELETE FROM auth_session WHERE user_id IN (${userIdQuery})`,
      params: [accountDeletionSessionId]
    },
    {
      statement: "DELETE FROM account_deletion_session WHERE id = ? AND identity_verified = 1",
      params: [accountDeletionSessionId]
    }
  ])

  if (userRows === undefined || userRows.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function deleteAccountDeletionSession(
  server: Server,
  accountDeletionSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'account_deletion' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM account_deletion_session WHERE id = ?)",
            params: [accountDeletionSessionId, accountDeletionSessionId]
          }
        ]
      : []),
    {
      statement: "DELETE FROM account_deletion_session WHERE id = ? RETURNING id",
      params: [accountDeletionSessionId]
    }
  ])

  const accountDeletionSessionRows = results.at(-1)

  if (accountDeletionSessionRows === undefined || accountDeletionSessionRows.count() < 1) {
    throw new ItemNotFoundError()
  }
}
