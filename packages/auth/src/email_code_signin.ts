import type { Row, Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionExpiration } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { generateEmailCode, hashEmailCode } from "./email_code"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import { generateItemId } from "./random"
import type { Server, SharedServer } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import {
  createNotPasskeyOnlyCondition,
  createPasskeyOnlyLockStatements,
  createUserIdNotPasskeyOnlyCondition
} from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"

export interface EmailCodeSigninSession {
  id: string
  userId: string
  secretHash: Uint8Array
  emailCodeHash: Uint8Array
  emailCodeSalt: Uint8Array
  createdAt: Date
}

function compareSecretAgainstHash(
  emailCodeSigninSession: EmailCodeSigninSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), emailCodeSigninSession.secretHash)
}

export async function createEmailCodeSigninSessionFromUserEmailAddress(
  server: Server,
  userEmailAddress: string
): Promise<{
  emailCodeSigninSession: EmailCodeSigninSession
  emailCodeSigninSessionSecret: Uint8Array
  emailCode: string
}> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const emailCode = generateEmailCode()
  const emailCodeSalt = generateHashingSalt()
  const emailCodeHash = await hashEmailCode(server, emailCode, emailCodeSalt)

  let row: Row | null

  try {
    row = await server.database.queryOne(
      `INSERT INTO email_code_signin_session (id, user_id, secret_hash, email_code_hash, email_code_salt, created_at)
SELECT ?, user.id, ?, ?, ?, ? FROM user
WHERE user.email_address = ?
${createNotPasskeyOnlyCondition(server)}
RETURNING user_id`,
      [id, secretHash, emailCodeHash, emailCodeSalt, toUnixSeconds(now), userEmailAddress]
    )
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into email_code_signin_session table: ${String(error)}`)
  }

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const emailCodeSigninSession: EmailCodeSigninSession = {
    id,
    userId: row.string(0),
    secretHash,
    emailCodeHash,
    emailCodeSalt,
    createdAt: now
  }

  return { emailCodeSigninSession, emailCodeSigninSessionSecret: secret, emailCode }
}

export async function getEmailCodeSigninSession(
  server: Server,
  emailCodeSigninSessionId: string
): Promise<EmailCodeSigninSession> {
  const row = await server.database.queryOne(
    "SELECT user_id, secret_hash, email_code_hash, email_code_salt, created_at FROM email_code_signin_session WHERE id = ?",
    [emailCodeSigninSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const emailCodeSigninSession: EmailCodeSigninSession = {
    id: emailCodeSigninSessionId,
    userId: row.string(0),
    secretHash: row.bytes(1),
    emailCodeHash: row.bytes(2),
    emailCodeSalt: row.bytes(3),
    createdAt: fromUnixSeconds(row.number(4))
  }

  if (Date.now() - emailCodeSigninSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return emailCodeSigninSession
}

export async function getEmailCodeSigninSessionUserEmailAddress(
  server: SharedServer,
  emailCodeSigninSessionId: string
): Promise<string> {
  const row = await server.database.queryOne(
    "SELECT user.email_address FROM email_code_signin_session INNER JOIN user ON email_code_signin_session.user_id = user.id WHERE email_code_signin_session.id = ?",
    [emailCodeSigninSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  return row.string(0)
}

export class InvalidEmailCodeSigninSessionTokenError extends Error {
  constructor() {
    super("invalid email code signin session token")
  }
}

export async function validateEmailCodeSigninSessionToken(
  server: Server,
  emailCodeSigninSessionToken: string
): Promise<EmailCodeSigninSession> {
  let emailCodeSigninSessionId: string
  let emailCodeSigninSessionSecret: Uint8Array

  try {
    ;({ sessionId: emailCodeSigninSessionId, sessionSecret: emailCodeSigninSessionSecret } =
      parseSessionToken(emailCodeSigninSessionToken))
  } catch {
    throw new InvalidEmailCodeSigninSessionTokenError()
  }

  let emailCodeSigninSession: EmailCodeSigninSession

  try {
    emailCodeSigninSession = await getEmailCodeSigninSession(server, emailCodeSigninSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidEmailCodeSigninSessionTokenError()
    }

    throw new Error(`failed to get email code signin session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(emailCodeSigninSession, emailCodeSigninSessionSecret)) {
    throw new InvalidEmailCodeSigninSessionTokenError()
  }

  return emailCodeSigninSession
}

export const emailCodeSigninSessionTokenCookieName: string =
  sessionTokenCookieNames.emailCodeSigninSessionToken

export async function validateRequestEmailCodeSigninSessionToken(
  server: Server,
  request: Request
): Promise<{
  emailCodeSigninSession: EmailCodeSigninSession
  emailCodeSigninSessionToken: string
}> {
  const emailCodeSigninSessionToken = getCookie(request, emailCodeSigninSessionTokenCookieName)

  if (emailCodeSigninSessionToken === null) {
    throw new InvalidEmailCodeSigninSessionTokenError()
  }

  const emailCodeSigninSession = await validateEmailCodeSigninSessionToken(
    server,
    emailCodeSigninSessionToken
  )

  return { emailCodeSigninSession, emailCodeSigninSessionToken }
}

export async function completeEmailCodeSigninSession(
  server: Server,
  emailCodeSigninSessionId: string,
  userId: string
): Promise<{ authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const authSessionId = generateItemId()
  const authSessionSecret = generateSessionSecret()
  const authSessionSecretHash = hashSessionSecret(authSessionSecret)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      ...createPasskeyOnlyLockStatements(server, userId),
      {
        statement: `INSERT INTO auth_session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, ip_country, user_agent)
SELECT ?, user_id, ?, ?, ?, ?, ?, ?, ? FROM email_code_signin_session WHERE id = ?
${createUserIdNotPasskeyOnlyCondition(server)}
RETURNING id`,
        params: [
          authSessionId,
          authSessionSecretHash,
          toUnixSeconds(now),
          toUnixSeconds(now),
          toUnixSeconds(createAuthSessionExpiration(server, now)),
          server.ipAddress,
          server.ipCountry,
          server.userAgent,
          emailCodeSigninSessionId
        ]
      },
      {
        statement: "DELETE FROM email_code_signin_session WHERE id = ?",
        params: [emailCodeSigninSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete email code signin session: ${String(error)}`)
  }

  const authSessionRows = results.at(-2)

  if (authSessionRows === undefined || authSessionRows.count() < 1) {
    throw new ItemNotFoundError()
  }

  const authSession: AuthSession = {
    id: authSessionId,
    userId,
    secretHash: authSessionSecretHash,
    createdAt: now,
    updatedAt: now,
    expiresAt: createAuthSessionExpiration(server, now),
    ipAddress: server.ipAddress,
    ipCountry: server.ipCountry,
    userAgent: server.userAgent
  }

  return { authSession, authSessionSecret }
}

export async function deleteEmailCodeSigninSession(
  server: Server,
  emailCodeSigninSessionId: string
): Promise<void> {
  const result = await server.database.query(
    "DELETE FROM email_code_signin_session WHERE id = ? RETURNING id",
    [emailCodeSigninSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}
