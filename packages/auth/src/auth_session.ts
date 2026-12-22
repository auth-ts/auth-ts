import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import {
  rememberedDeviceTokenCookiePrefix,
  renewAuthSessionTokenCookie,
  renewedAuthSessionTokenCookieName
} from "./cookies"
import { type DatabaseStatement, isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError, PasskeyRequiredError } from "./errors"
import { logActionInternalError } from "./logging"
import { createRememberedDeviceDeletionStatement } from "./remembered_device"
import type { Server, SharedServer } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { generateItemId } from "./random"
import {
  createNotPasskeyOnlyCondition,
  createPasskeyOnlyLockStatements,
  createSigninMethodLockStatement
} from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createAuthSessionVerificationsCondition,
  createVerificationDeletionStatement
} from "./verification"

export interface AuthSession {
  id: string
  userId: string
  secretHash: Uint8Array
  createdAt: Date
  // When the session was created or last extended.
  updatedAt: Date
  expiresAt: Date
  ipAddress: string | null
  ipCountry: string | null
  userAgent: string | null
}

export interface AuthSessionInfo {
  id: string
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
  ipAddress: string | null
  ipCountry: string | null
  userAgent: string | null
}

export interface SessionOptions {
  /** Seconds until a session ends if it isn't used. 7 days by default. */
  expiresIn?: number
  /** Seconds before a session in use can be extended again. An hour by default. */
  updateAge?: number
  /** Whether a browser can be signed in to up to five accounts and switch between them. */
  accountSwitching?: boolean
}

const maxSessionOptionSeconds = 60 * 60 * 24 * 365 * 100

function checkSeconds(name: "expiresIn" | "updateAge", seconds: number, minSeconds: number): void {
  if (!Number.isInteger(seconds) || seconds < minSeconds || seconds > maxSessionOptionSeconds) {
    throw new Error(
      `session.${name} must be a whole number of seconds, from ${minSeconds} to ${maxSessionOptionSeconds}`
    )
  }
}

export function resolveSessionOptions({
  expiresIn = 60 * 60 * 24 * 7,
  updateAge,
  accountSwitching = false
}: SessionOptions = {}): Required<SessionOptions> {
  // Times are stored in whole seconds, so a shorter session could never be extended.
  checkSeconds("expiresIn", expiresIn, 2)

  if (updateAge !== undefined) {
    checkSeconds("updateAge", updateAge, 1)
  }

  if (updateAge !== undefined && updateAge >= expiresIn) {
    throw new Error(`session.updateAge must be less than session.expiresIn, which is ${expiresIn}`)
  }

  return {
    expiresIn,
    updateAge: updateAge ?? Math.min(60 * 60, Math.floor(expiresIn / 2)),
    accountSwitching
  }
}

export function createAuthSessionExpiration(server: Server, now: Date): Date {
  return new Date(now.getTime() + server.session.expiresIn * 1000)
}

export const authSessionTokenCookieName: string = sessionTokenCookieNames.authSessionToken

function compareSecretAgainstHash(authSession: AuthSession, secret: Uint8Array): boolean {
  return constantTimeCompare(hashSessionSecret(secret), authSession.secretHash)
}

// Each sign-in inserts it together with what it uses up.
export function generateAuthSession(
  server: Server,
  userId: string,
  now: Date
): { authSession: AuthSession; authSessionSecret: Uint8Array } {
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

  return { authSession, authSessionSecret }
}

// Passkey sign-in has its own function, so this one refuses passkey-only accounts.
export async function createAuthSession(
  server: Server,
  userId: string,
  // Has to be there still if it replaced the second step.
  rememberedDeviceId: string | null = null
): Promise<{ authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const { authSession, authSessionSecret } = generateAuthSession(server, userId, now)

  const insertStatement: DatabaseStatement = {
    statement: `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, user_agent${server.clientIPCountryHeader ? ", ip_country" : ""})
SELECT ?, id, ?, ?, ?, ?, ?, ?${server.clientIPCountryHeader ? ", ?" : ""} FROM user WHERE id = ? ${createNotPasskeyOnlyCondition(server)}
${rememberedDeviceId === null ? "" : "AND EXISTS (SELECT 1 FROM verification WHERE id = ? AND action = 'remembered_device' AND user_id = ? AND expires_at > ?)"}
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
      authSession.userId,
      ...(rememberedDeviceId === null ? [] : [rememberedDeviceId, userId, toUnixSeconds(now)])
    ]
  }

  let rows
  let userRows

  try {
    if (server.passkeyOnlyTables || rememberedDeviceId !== null) {
      const lockStatements = createPasskeyOnlyLockStatements(server, userId)

      const results = await server.database.transaction([
        ...lockStatements,
        insertStatement,
        ...(rememberedDeviceId === null
          ? []
          : [
              {
                statement:
                  "UPDATE verification SET target_id = ? WHERE id = ? AND action = 'remembered_device' AND EXISTS (SELECT 1 FROM session WHERE id = ?)",
                params: [authSession.id, rememberedDeviceId, authSession.id]
              }
            ]),
        ...(server.passkeyOnlyTables
          ? [
              {
                statement: "SELECT id FROM user WHERE id = ? AND passkey_only = 1",
                params: [userId]
              }
            ]
          : [])
      ])

      rows = results[lockStatements.length]
      userRows = server.passkeyOnlyTables ? results.at(-1) : undefined
    } else {
      rows = await server.database.query(insertStatement.statement, insertStatement.params)
    }
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into session table: ${String(error)}`)
  }

  if (rows === undefined || rows.count() < 1) {
    if (userRows !== undefined && userRows.count() > 0) {
      throw new PasskeyRequiredError()
    }

    throw new ItemNotFoundError()
  }

  return { authSession, authSessionSecret }
}

export async function getAuthSession(server: Server, authSessionId: string): Promise<AuthSession> {
  const row = await server.database.queryOne(
    `SELECT user_id, secret_hash, created_at, updated_at, expires_at, ip_address, ${server.clientIPCountryHeader ? "ip_country" : "NULL AS ip_country"}, user_agent FROM session WHERE id = ?`,
    [authSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const authSession: AuthSession = {
    id: authSessionId,
    userId: row.string(0),
    secretHash: row.bytes(1),
    createdAt: fromUnixSeconds(row.number(2)),
    updatedAt: fromUnixSeconds(row.number(3)),
    expiresAt: fromUnixSeconds(row.number(4)),
    ipAddress: row.stringNullable(5),
    ipCountry: row.stringNullable(6),
    userAgent: row.stringNullable(7)
  }

  if (Date.now() >= authSession.expiresAt.getTime()) {
    throw new ItemNotFoundError()
  }

  return authSession
}

export async function getUserAuthSessions(
  server: SharedServer,
  userId: string
): Promise<AuthSessionInfo[]> {
  const rows = await server.database.query(
    `SELECT id, created_at, updated_at, expires_at, ip_address, ${server.clientIPCountryHeader ? "ip_country" : "NULL AS ip_country"}, user_agent FROM session WHERE user_id = ? AND expires_at > ? ORDER BY updated_at DESC, created_at DESC, id`,
    [userId, toUnixSeconds(new Date())]
  )

  const authSessions: AuthSessionInfo[] = []

  for (const row of rows) {
    authSessions.push({
      id: row.string(0),
      createdAt: fromUnixSeconds(row.number(1)),
      updatedAt: fromUnixSeconds(row.number(2)),
      expiresAt: fromUnixSeconds(row.number(3)),
      ipAddress: row.stringNullable(4),
      ipCountry: row.stringNullable(5),
      userAgent: row.stringNullable(6)
    })
  }

  return authSessions
}

export class InvalidAuthSessionTokenError extends Error {
  constructor() {
    super("invalid auth session token")
  }
}

export async function validateAuthSessionToken(
  server: Server,
  authSessionToken: string
): Promise<AuthSession> {
  let authSessionId: string
  let authSessionSecret: Uint8Array

  try {
    ;({ sessionId: authSessionId, sessionSecret: authSessionSecret } =
      parseSessionToken(authSessionToken))
  } catch {
    throw new InvalidAuthSessionTokenError()
  }

  let authSession: AuthSession

  try {
    authSession = await getAuthSession(server, authSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidAuthSessionTokenError()
    }

    throw new Error(`failed to get auth session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(authSession, authSessionSecret)) {
    throw new InvalidAuthSessionTokenError()
  }

  const now = getCurrentTimeSecondPrecision()

  if (now.getTime() >= authSession.updatedAt.getTime() + server.session.updateAge * 1000) {
    const previouslyUpdatedAt = authSession.updatedAt
    authSession.updatedAt = now
    authSession.expiresAt = createAuthSessionExpiration(server, now)
    authSession.ipAddress = server.ipAddress
    authSession.ipCountry = server.ipCountry
    authSession.userAgent = server.userAgent

    const result = await server.database.query(
      `UPDATE session SET updated_at = ?, expires_at = ?, ip_address = ?, user_agent = ?${server.clientIPCountryHeader ? ", ip_country = ?" : ""} WHERE id = ? AND updated_at = ? RETURNING id`,
      [
        toUnixSeconds(authSession.updatedAt),
        toUnixSeconds(authSession.expiresAt),
        authSession.ipAddress,
        authSession.userAgent,
        ...(server.clientIPCountryHeader ? [authSession.ipCountry] : []),
        authSession.id,
        toUnixSeconds(previouslyUpdatedAt)
      ]
    )

    // Another request extended or deleted it first.
    if (result.count() < 1) {
      try {
        return await getAuthSession(server, authSessionId)
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          throw new InvalidAuthSessionTokenError()
        }

        throw new Error(`failed to get auth session: ${String(error)}`)
      }
    }

    server.extendedAuthSessionToken = authSessionToken
  }

  return authSession
}

export function getRequestAuthSessionToken(server: Server): string | null {
  const authSessionToken = getCookie(server.request, authSessionTokenCookieName)

  return authSessionToken === null && server.accountSwitching
    ? getCookie(server.request, renewedAuthSessionTokenCookieName)
    : authSessionToken
}

export async function validateActionAuthSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  authSessionToken: string
): Promise<
  { authSession: AuthSession } | { errorCode: "invalid_auth_session_token" | "unexpected_error" }
> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { authSession }
}

export async function validateRequestAuthSessionToken(
  server: Server
): Promise<{ authSession: AuthSession; authSessionToken: string }> {
  const authSessionToken = getRequestAuthSessionToken(server)

  if (authSessionToken === null) {
    throw new InvalidAuthSessionTokenError()
  }

  const authSession = await validateAuthSessionToken(server, authSessionToken)
  await renewAuthSessionTokenCookie(server)

  return { authSession, authSessionToken }
}

// Runs before the rows of these sessions end, for the same reason as the one for a verification.
export function createAuthSessionUsersLockStatement(authSessionIds: string[]): DatabaseStatement {
  return {
    statement: `UPDATE user SET created_at = created_at WHERE id IN (SELECT user_id FROM session WHERE id IN (${authSessionIds.map(() => "?").join(", ")}))`,
    params: authSessionIds
  }
}

// Ends every unfinished account change the session has started, but not the session.
export async function cancelAuthSessionChanges(
  server: Server,
  authSessionId: string
): Promise<void> {
  await server.database.transaction([
    createAuthSessionUsersLockStatement([authSessionId]),
    { statement: "DELETE FROM verification WHERE session_id = ?", params: [authSessionId] }
  ])
}

export async function deleteAuthSession(
  server: Server,
  authSessionId: string,
  forgottenUserId: string | null
): Promise<void> {
  if ((await deleteAuthSessions(server, [authSessionId], forgottenUserId)) < 1) {
    throw new ItemNotFoundError()
  }
}

// Returns how many of them still existed. With a user ID, this browser is no longer remembered.
export async function deleteAuthSessions(
  server: Server,
  authSessionIds: string[],
  forgottenUserId: string | null = null
): Promise<number> {
  const placeholders = authSessionIds.map(() => "?").join(", ")

  const results = await server.database.transaction([
    createAuthSessionUsersLockStatement(authSessionIds),
    ...(forgottenUserId === null
      ? []
      : [createRememberedDeviceDeletionStatement(server, forgottenUserId, authSessionIds)]),
    // Some databases don't enforce foreign keys, so these rows are deleted first.
    createVerificationDeletionStatement(createAuthSessionVerificationsCondition(placeholders), [
      ...authSessionIds,
      ...authSessionIds
    ]),
    {
      statement: `DELETE FROM session WHERE id IN (${placeholders}) RETURNING id`,
      params: authSessionIds
    }
  ])

  if (forgottenUserId !== null) {
    server.authSessionCookies.set(rememberedDeviceTokenCookiePrefix + forgottenUserId, "")
  }

  return results.at(-1)?.count() ?? 0
}

export async function deleteUserAuthSessions(server: SharedServer, userId: string): Promise<void> {
  await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement:
        "DELETE FROM verification WHERE user_id = ? AND (session_id IS NOT NULL OR action = 'remembered_device')",
      params: [userId]
    },
    { statement: "DELETE FROM session WHERE user_id = ?", params: [userId] }
  ])
}
