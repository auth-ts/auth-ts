import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { hashUserPassword } from "./user"

export interface PasswordUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  userIdentityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  passwordUpdateSession: PasswordUpdateSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), passwordUpdateSession.secretHash)
}

export async function createPasswordUpdateSession(
  server: Server,
  authSessionId: string
): Promise<{
  passwordUpdateSession: PasswordUpdateSession
  passwordUpdateSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const passwordUpdateSession: PasswordUpdateSession = {
    id,
    authSessionId,
    secretHash,
    userIdentityVerified: false,
    createdAt: now
  }

  try {
    await server.database.execute(
      "INSERT INTO password_update_session (id, auth_session_id, secret_hash, created_at) VALUES (?, ?, ?, ?)",
      [
        passwordUpdateSession.id,
        passwordUpdateSession.authSessionId,
        passwordUpdateSession.secretHash,
        toUnixSeconds(passwordUpdateSession.createdAt)
      ]
    )
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into password_update_session table: ${String(error)}`)
  }

  return { passwordUpdateSession, passwordUpdateSessionSecret: secret }
}

export async function getPasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string
): Promise<PasswordUpdateSession> {
  const row = await server.database.queryOne(
    "SELECT auth_session_id, secret_hash, user_identity_verified, created_at FROM password_update_session WHERE id = ?",
    [passwordUpdateSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const passwordUpdateSession: PasswordUpdateSession = {
    id: passwordUpdateSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    userIdentityVerified: Boolean(row.number(2)),
    createdAt: fromUnixSeconds(row.number(3))
  }

  if (Date.now() - passwordUpdateSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return passwordUpdateSession
}

export class InvalidPasswordUpdateSessionTokenError extends Error {
  constructor() {
    super("invalid password update session token")
  }
}

export async function validatePasswordUpdateSessionToken(
  server: Server,
  passwordUpdateSessionToken: string
): Promise<PasswordUpdateSession> {
  let passwordUpdateSessionId: string
  let passwordUpdateSessionSecret: Uint8Array

  try {
    ;({ sessionId: passwordUpdateSessionId, sessionSecret: passwordUpdateSessionSecret } =
      parseSessionToken(passwordUpdateSessionToken))
  } catch {
    throw new InvalidPasswordUpdateSessionTokenError()
  }

  let passwordUpdateSession: PasswordUpdateSession

  try {
    passwordUpdateSession = await getPasswordUpdateSession(server, passwordUpdateSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPasswordUpdateSessionTokenError()
    }

    throw new Error(`failed to get password update session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(passwordUpdateSession, passwordUpdateSessionSecret)) {
    throw new InvalidPasswordUpdateSessionTokenError()
  }

  return passwordUpdateSession
}

export const passwordUpdateSessionTokenCookieName: string =
  sessionTokenCookieNames.passwordUpdateSessionToken

export async function validateRequestPasswordUpdateSessionToken(
  server: Server,
  request: Request
): Promise<{ passwordUpdateSession: PasswordUpdateSession; passwordUpdateSessionToken: string }> {
  const passwordUpdateSessionToken = getCookie(request, passwordUpdateSessionTokenCookieName)

  if (passwordUpdateSessionToken === null) {
    throw new InvalidPasswordUpdateSessionTokenError()
  }

  const passwordUpdateSession = await validatePasswordUpdateSessionToken(
    server,
    passwordUpdateSessionToken
  )

  return { passwordUpdateSession, passwordUpdateSessionToken }
}

export async function setPasswordUpdateSessionAsUserIdentityVerified(
  server: Server,
  passwordUpdateSessionId: string
): Promise<void> {
  await server.database.execute(
    "UPDATE password_update_session SET user_identity_verified = 1 WHERE id = ? AND user_identity_verified = 0",
    [passwordUpdateSessionId]
  )
}

export async function completePasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string,
  newUserPassword: string
): Promise<void> {
  const newUserPasswordSalt = generateHashingSalt()
  const newUserPasswordHash = await hashUserPassword(server, newUserPassword, newUserPasswordSalt)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE user SET password_hash = ?, password_salt = ?
FROM auth_session
JOIN password_update_session ON password_update_session.auth_session_id = auth_session.id
WHERE user.id = auth_session.user_id
AND password_update_session.id = ?
AND password_update_session.user_identity_verified = 1
RETURNING user.id`,
        params: [newUserPasswordHash, newUserPasswordSalt, passwordUpdateSessionId]
      },
      {
        statement:
          "DELETE FROM password_update_session WHERE id = ? AND user_identity_verified = 1",
        params: [passwordUpdateSessionId]
      }
    ])
  } catch (error) {
    throw new Error(`failed to complete password update: ${String(error)}`)
  }

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function deletePasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string
): Promise<void> {
  const result = await server.database.query(
    "DELETE FROM password_update_session WHERE id = ? RETURNING id",
    [passwordUpdateSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}
