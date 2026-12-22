import type { Row, Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, generateAuthSession } from "./auth_session"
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
  createSigninMethodLockStatement,
  createVerificationUserNotPasskeyOnlyCondition
} from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createVerificationExpiration, deleteVerification } from "./verification"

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
  userId: string,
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

  let row: Row | undefined

  try {
    const results = await server.database.transaction([
      createSigninMethodLockStatement(userId),
      {
        statement: `INSERT INTO verification (id, action, user_id, secret_hash, code_hash, code_salt, created_at, expires_at)
SELECT ?, 'email_code_signin', user.id, ?, ?, ?, ?, ? FROM user
WHERE user.id = ? AND user.email_address = ?
${createNotPasskeyOnlyCondition(server)}
RETURNING user_id`,
        params: [
          id,
          secretHash,
          emailCodeHash,
          emailCodeSalt,
          toUnixSeconds(now),
          toUnixSeconds(createVerificationExpiration(now)),
          userId,
          userEmailAddress
        ]
      }
    ])

    ;[row] = results[1] ?? []
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  if (row === undefined) {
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
    "SELECT user_id, secret_hash, code_hash, code_salt, created_at FROM verification WHERE id = ? AND action = 'email_code_signin' AND expires_at > ?",
    [emailCodeSigninSessionId, toUnixSeconds(new Date())]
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

  return emailCodeSigninSession
}

export async function getEmailCodeSigninSessionUserEmailAddress(
  server: SharedServer,
  emailCodeSigninSessionId: string
): Promise<string> {
  const row = await server.database.queryOne(
    `SELECT ${server.emailAddressColumn ? "user.email_address" : "NULL AS email_address"} FROM verification INNER JOIN user ON verification.user_id = user.id WHERE verification.id = ? AND verification.action = 'email_code_signin'`,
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

  const { authSession, authSessionSecret } = generateAuthSession(server, userId, now)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      ...createPasskeyOnlyLockStatements(server, userId),
      {
        statement: `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, user_agent${server.clientIPCountryHeader ? ", ip_country" : ""})
SELECT ?, user_id, ?, ?, ?, ?, ?, ?${server.clientIPCountryHeader ? ", ?" : ""} FROM verification WHERE id = ? AND action = 'email_code_signin'
${createVerificationUserNotPasskeyOnlyCondition(server)}
RETURNING id`,
        params: [
          authSession.id,
          authSession.secretHash,
          toUnixSeconds(authSession.createdAt),
          toUnixSeconds(authSession.updatedAt),
          toUnixSeconds(authSession.expiresAt),
          authSession.ipAddress,
          authSession.userAgent,
          ...(server.clientIPCountryHeader ? [authSession.ipCountry] : []),
          emailCodeSigninSessionId
        ]
      },
      {
        statement: "DELETE FROM verification WHERE id = ? AND action = 'email_code_signin'",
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

  return { authSession, authSessionSecret }
}

export async function deleteEmailCodeSigninSession(
  server: Server,
  emailCodeSigninSessionId: string
): Promise<void> {
  await deleteVerification(server, emailCodeSigninSessionId, ["email_code_signin"])
}
