import type { Row, Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionExpiration } from "./auth_session"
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
  createUserIdNotPasskeyOnlyCondition
} from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"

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

  let row: Row | null

  try {
    row = await server.database.queryOne(
      `INSERT INTO phone_code_signin_session (id, user_id, secret_hash, phone_code_hash, phone_code_salt, created_at)
SELECT ?, user.id, ?, ?, ?, ? FROM user
WHERE user.phone_number = ?
${createNotPasskeyOnlyCondition(server)}
RETURNING user_id`,
      [id, secretHash, phoneCodeHash, phoneCodeSalt, toUnixSeconds(now), userPhoneNumber]
    )
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into phone_code_signin_session table: ${String(error)}`)
  }

  if (row === null) {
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
    "SELECT user_id, secret_hash, phone_code_hash, phone_code_salt, created_at FROM phone_code_signin_session WHERE id = ?",
    [phoneCodeSigninSessionId]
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

  if (Date.now() - phoneCodeSigninSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return phoneCodeSigninSession
}

export async function getPhoneCodeSigninSessionUserPhoneNumber(
  server: SharedServer,
  phoneCodeSigninSessionId: string
): Promise<string> {
  const row = await server.database.queryOne(
    "SELECT user.phone_number FROM phone_code_signin_session INNER JOIN user ON phone_code_signin_session.user_id = user.id WHERE phone_code_signin_session.id = ?",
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

  const authSessionId = generateItemId()
  const authSessionSecret = generateSessionSecret()
  const authSessionSecretHash = hashSessionSecret(authSessionSecret)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      ...createPasskeyOnlyLockStatements(server, userId),
      {
        statement: `INSERT INTO auth_session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, ip_country, user_agent)
SELECT ?, user_id, ?, ?, ?, ?, ?, ?, ? FROM phone_code_signin_session WHERE id = ?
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
          phoneCodeSigninSessionId
        ]
      },
      {
        statement: "DELETE FROM phone_code_signin_session WHERE id = ?",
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

export async function deletePhoneCodeSigninSession(
  server: Server,
  phoneCodeSigninSessionId: string
): Promise<void> {
  const result = await server.database.query(
    "DELETE FROM phone_code_signin_session WHERE id = ? RETURNING id",
    [phoneCodeSigninSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}
