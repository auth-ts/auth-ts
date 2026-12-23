import type { Row, Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, generateAuthSession } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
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

export interface PhoneCodeSigninSession {
  id: string
  userId: string
  secretHash: Uint8Array
  phoneCodeHash: Uint8Array
  phoneCodeSalt: Uint8Array
  createdAt: Date
}

function compareSecretAgainstHash(
  phoneCodeSigninSession: PhoneCodeSigninSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), phoneCodeSigninSession.secretHash)
}

export async function createPhoneCodeSigninSessionFromUserPhoneNumber(
  server: Server,
  userId: string,
  userPhoneNumber: string
): Promise<{
  phoneCodeSigninSession: PhoneCodeSigninSession
  phoneCodeSigninSessionSecret: Uint8Array
  phoneCode: string
}> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const phoneCode = generatePhoneCode()
  const phoneCodeSalt = generateHashingSalt()
  const phoneCodeHash = await hashPhoneCode(server, phoneCode, phoneCodeSalt)

  let row: Row | undefined

  try {
    const results = await server.database.transaction([
      createSigninMethodLockStatement(userId),
      {
        statement: `INSERT INTO verification (id, action, user_id, secret_hash, code_hash, code_salt, created_at, expires_at)
SELECT ?, 'phone_code_signin', user.id, ?, ?, ?, ?, ? FROM user
WHERE user.id = ? AND user.phone_number = ?
${createNotPasskeyOnlyCondition(server)}
RETURNING user_id`,
        params: [
          id,
          secretHash,
          phoneCodeHash,
          phoneCodeSalt,
          toUnixSeconds(now),
          toUnixSeconds(createVerificationExpiration(now)),
          userId,
          userPhoneNumber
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

  const phoneCodeSigninSession: PhoneCodeSigninSession = {
    id,
    userId: row.string(0),
    secretHash,
    phoneCodeHash,
    phoneCodeSalt,
    createdAt: now
  }

  return { phoneCodeSigninSession, phoneCodeSigninSessionSecret: secret, phoneCode }
}

export async function getPhoneCodeSigninSession(
  server: Server,
  phoneCodeSigninSessionId: string
): Promise<PhoneCodeSigninSession> {
  const row = await server.database.queryOne(
    "SELECT user_id, secret_hash, code_hash, code_salt, created_at FROM verification WHERE id = ? AND action = 'phone_code_signin' AND expires_at > ?",
    [phoneCodeSigninSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const phoneCodeSigninSession: PhoneCodeSigninSession = {
    id: phoneCodeSigninSessionId,
    userId: row.string(0),
    secretHash: row.bytes(1),
    phoneCodeHash: row.bytes(2),
    phoneCodeSalt: row.bytes(3),
    createdAt: fromUnixSeconds(row.number(4))
  }

  return phoneCodeSigninSession
}

export async function getPhoneCodeSigninSessionUserPhoneNumber(
  server: SharedServer,
  phoneCodeSigninSessionId: string
): Promise<string> {
  const row = await server.database.queryOne(
    "SELECT user.phone_number FROM verification INNER JOIN user ON verification.user_id = user.id WHERE verification.id = ? AND verification.action = 'phone_code_signin'",
    [phoneCodeSigninSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  return row.string(0)
}

export class InvalidPhoneCodeSigninSessionTokenError extends Error {
  constructor() {
    super("invalid phone code signin session token")
  }
}

export async function validatePhoneCodeSigninSessionToken(
  server: Server,
  phoneCodeSigninSessionToken: string
): Promise<PhoneCodeSigninSession> {
  let phoneCodeSigninSessionId: string
  let phoneCodeSigninSessionSecret: Uint8Array

  try {
    ;({ sessionId: phoneCodeSigninSessionId, sessionSecret: phoneCodeSigninSessionSecret } =
      parseSessionToken(phoneCodeSigninSessionToken))
  } catch {
    throw new InvalidPhoneCodeSigninSessionTokenError()
  }

  let phoneCodeSigninSession: PhoneCodeSigninSession

  try {
    phoneCodeSigninSession = await getPhoneCodeSigninSession(server, phoneCodeSigninSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPhoneCodeSigninSessionTokenError()
    }

    throw new Error(`failed to get phone code signin session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(phoneCodeSigninSession, phoneCodeSigninSessionSecret)) {
    throw new InvalidPhoneCodeSigninSessionTokenError()
  }

  return phoneCodeSigninSession
}

export const phoneCodeSigninSessionTokenCookieName: string =
  sessionTokenCookieNames.phoneCodeSigninSessionToken

export async function validateRequestPhoneCodeSigninSessionToken(
  server: Server,
  request: Request
): Promise<{
  phoneCodeSigninSession: PhoneCodeSigninSession
  phoneCodeSigninSessionToken: string
}> {
  const phoneCodeSigninSessionToken = getCookie(request, phoneCodeSigninSessionTokenCookieName)

  if (phoneCodeSigninSessionToken === null) {
    throw new InvalidPhoneCodeSigninSessionTokenError()
  }

  const phoneCodeSigninSession = await validatePhoneCodeSigninSessionToken(
    server,
    phoneCodeSigninSessionToken
  )

  return { phoneCodeSigninSession, phoneCodeSigninSessionToken }
}

export async function completePhoneCodeSigninSession(
  server: Server,
  phoneCodeSigninSessionId: string,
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
SELECT ?, user_id, ?, ?, ?, ?, ?, ?${server.clientIPCountryHeader ? ", ?" : ""} FROM verification WHERE id = ? AND action = 'phone_code_signin'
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
          phoneCodeSigninSessionId
        ]
      },
      {
        statement: "DELETE FROM verification WHERE id = ? AND action = 'phone_code_signin'",
        params: [phoneCodeSigninSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete phone code signin session: ${String(error)}`)
  }

  const authSessionRows = results.at(-2)

  if (authSessionRows === undefined || authSessionRows.count() < 1) {
    throw new ItemNotFoundError()
  }

  return { authSession, authSessionSecret }
}

export async function deletePhoneCodeSigninSession(
  server: Server,
  phoneCodeSigninSessionId: string
): Promise<void> {
  await deleteVerification(server, phoneCodeSigninSessionId, ["phone_code_signin"])
}
