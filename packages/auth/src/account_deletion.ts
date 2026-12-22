import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionAccountDeletion
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createUserIdentityVerifiedStatements,
  createUserVerificationInsertStatement,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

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

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionAccountDeletion,
      accountDeletionSession.id,
      now
    )

  await insertUserVerification(server, [
    createUserVerificationInsertStatement({
      id: accountDeletionSession.id,
      action: "account_deletion",
      authSessionId,
      secretHash: accountDeletionSession.secretHash,
      createdAt: now
    }),
    ...(server.identityVerification
      ? [createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)]
      : [])
  ])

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
    "SELECT session_id, secret_hash, identity_verified, created_at FROM verification WHERE id = ? AND action = 'account_deletion' AND expires_at > ?",
    [accountDeletionSessionId, toUnixSeconds(new Date())]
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
  const results = await server.database.transaction(
    createUserIdentityVerifiedStatements(server, accountDeletionSessionId, "account_deletion")
  )

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeAccountDeletion(
  server: Server,
  accountDeletionSessionId: string
): Promise<void> {
  const { passkey, oauth } = server.authMethods

  const userIdQuery =
    "SELECT user_id FROM verification WHERE id = ? AND action = 'account_deletion' AND identity_verified = 1"

  // Some databases don't enforce foreign keys, so the user's rows are deleted here too.
  // The query reads this verification, so that table is last.
  const userTables = [
    ...(server.twoFactorTOTP ? ["totp_credential"] : []),
    ...(passkey ? ["passkey"] : []),
    ...(server.recoveryCodeTables ? ["recovery_code"] : []),
    ...(oauth ? ["oauth_account"] : []),
    "session",
    "verification"
  ]

  const [userRows] = await server.database.transaction([
    {
      statement: `DELETE FROM user WHERE id IN (${userIdQuery}) RETURNING id`,
      params: [accountDeletionSessionId]
    },
    ...userTables.map((table) => ({
      statement: `DELETE FROM ${table} WHERE user_id IN (${userIdQuery})`,
      params: [accountDeletionSessionId]
    }))
  ])

  if (userRows === undefined || userRows.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function deleteAccountDeletionSession(
  server: Server,
  accountDeletionSessionId: string
): Promise<void> {
  await deleteUserVerification(server, accountDeletionSessionId, "account_deletion")
}
