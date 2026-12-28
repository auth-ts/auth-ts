import { sessionTokenCookieNames } from "./action_definitions"
import {
  getServerCookie,
  getSessionId,
  notRememberedSessionTokenCookieName,
  renewSessionTokenCookie,
  renewedSessionTokenCookieName,
  temporarySessionTokenCookieName
} from "./cookies"
import {
  type Check,
  DatabaseConstraintError,
  type InsertInput,
  parent,
  type SelectedFields,
  type UpdateInput,
  type Where
} from "./database_adapter"
import { ItemConflictError, ItemNotFoundError, PasskeyRequiredError } from "./errors"
import { createId, createIdValues } from "./ids"
import { logActionInternalError } from "./logging"
import {
  createRememberedDeviceDeletionStep,
  getRememberedDeviceCookieName
} from "./remembered_device"
import type { ActionServer, Server, SharedServer } from "./server"
import {
  compareSecretAgainstHash,
  generateSessionSecret,
  hashSessionSecret,
  parseSessionToken
} from "./session_token"
import {
  createNotPasskeyOnlyCondition,
  createPasskeyOnlyLockSteps,
  createSigninMethodLockStep
} from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createSessionUserLockStep,
  createSessionVerificationsCondition,
  createVerificationDeletionStep
} from "./verification"

export interface Session {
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

export interface SessionInfo {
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
  /** Maximum total seconds a session can last from when it was created, even if kept active. Unlimited by default. */
  maxAge?: number
  /** Whether a browser can be signed in to up to five accounts and switch between them. */
  accountSwitching?: boolean
}

export interface ResolvedSessionOptions {
  expiresIn: number
  updateAge: number
  maxAge: number | null
  accountSwitching: boolean
}

const maxSessionOptionSeconds = 60 * 60 * 24 * 365 * 100

function checkSeconds(
  name: "expiresIn" | "updateAge" | "maxAge",
  seconds: number,
  minSeconds: number
): void {
  if (!Number.isInteger(seconds) || seconds < minSeconds || seconds > maxSessionOptionSeconds) {
    throw new Error(
      `session.${name} must be a whole number of seconds, from ${minSeconds} to ${maxSessionOptionSeconds}`
    )
  }
}

export function resolveSessionOptions({
  expiresIn = 60 * 60 * 24 * 7,
  updateAge,
  maxAge,
  accountSwitching = false
}: SessionOptions = {}): ResolvedSessionOptions {
  // Times are stored in whole seconds, so a shorter session could never be extended.
  checkSeconds("expiresIn", expiresIn, 2)

  if (updateAge !== undefined) {
    checkSeconds("updateAge", updateAge, 1)
  }

  if (updateAge !== undefined && updateAge >= expiresIn) {
    throw new Error(`session.updateAge must be less than session.expiresIn, which is ${expiresIn}`)
  }

  if (maxAge !== undefined) {
    checkSeconds("maxAge", maxAge, 2)

    if (maxAge < expiresIn) {
      throw new Error(`session.maxAge must be at least session.expiresIn, which is ${expiresIn}`)
    }
  }

  return {
    expiresIn,
    updateAge: updateAge ?? Math.min(60 * 60, Math.floor(expiresIn / 2)),
    maxAge: maxAge ?? null,
    accountSwitching
  }
}

export function createSessionExpiration(server: Server, now: Date, createdAt: Date = now): Date {
  const slidingExpiresAt = now.getTime() + server.session.expiresIn * 1000

  if (server.session.maxAge === null) {
    return new Date(slidingExpiresAt)
  }

  return new Date(Math.min(slidingExpiresAt, createdAt.getTime() + server.session.maxAge * 1000))
}

export const sessionTokenCookieName: string = sessionTokenCookieNames.sessionToken

// The IDs are null until the database has made them.
export interface NewSession extends Omit<Session, "id" | "userId"> {
  id: string | null
  userId: string | null
}

// Each sign-in inserts it together with what it uses up.
export function generateSession(
  server: Server,
  userId: string | null,
  now: Date
): { session: NewSession; sessionSecret: Uint8Array } {
  const sessionSecret = generateSessionSecret()

  const session: NewSession = {
    id: createId(server, "session"),
    userId,
    secretHash: hashSessionSecret(sessionSecret),
    createdAt: now,
    updatedAt: now,
    expiresAt: createSessionExpiration(server, now),
    ipAddress: server.ipAddress,
    ipCountry: server.ipCountry,
    userAgent: server.userAgent
  }

  return { session, sessionSecret }
}

// Finds a session that was inserted earlier in the same transaction. No other one has its secret.
export function createNewSessionCondition({
  id,
  userId,
  secretHash
}: NewSession): Where<"session", never> {
  return id === null ? { ...(userId !== null && { userId }), secretHash } : { id }
}

export function createSessionInsertInput(
  server: Server,
  session: NewSession,
  when: Check[],
  // Has to match only the user who is signing in.
  user: Where<"user", never> = { id: session.userId! }
): InsertInput<"session"> {
  return {
    from: { table: "user", where: user },
    values: {
      ...createIdValues(session.id),
      userId: session.userId ?? parent("id"),
      secretHash: session.secretHash,
      createdAt: toUnixSeconds(session.createdAt),
      updatedAt: toUnixSeconds(session.updatedAt),
      expiresAt: toUnixSeconds(session.expiresAt),
      ipAddress: session.ipAddress,
      ...(server.clientIPCountryHeader !== null && { ipCountry: session.ipCountry }),
      userAgent: session.userAgent
    },
    when
  }
}

// Passkey sign-in has its own function, so this one refuses passkey-only accounts.
export async function createSession(
  server: Server,
  userId: string,
  // Has to be there still if it replaced the second step.
  rememberedDeviceId: string | null = null
): Promise<{ session: Session; sessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const { session, sessionSecret } = generateSession(server, userId, now)

  const insertInput = createSessionInsertInput(
    server,
    session,
    rememberedDeviceId === null
      ? []
      : [
          {
            exists: "verification",
            where: {
              id: rememberedDeviceId,
              action: "remembered_device",
              userId,
              expiresAt: { gt: toUnixSeconds(now) }
            }
          }
        ],
    { id: userId, ...createNotPasskeyOnlyCondition(server) }
  )

  let id: string | null = null
  let passkeyOnlyCount = 0

  try {
    if (server.passkeyOnlyTables || rememberedDeviceId !== null || session.id === null) {
      const lockSteps = createPasskeyOnlyLockSteps(server, userId)

      const results = await server.database.transaction([
        ...lockSteps,
        { insert: "session", ...insertInput, result: "id" },
        ...(rememberedDeviceId === null
          ? []
          : [
              {
                update: "verification",
                where: { id: rememberedDeviceId, action: "remembered_device" },
                ...createRememberedDeviceTarget(session)
              } as const
            ]),
        ...(server.passkeyOnlyTables
          ? [{ count: "user", where: { id: userId, passkeyOnly: true } } as const]
          : [])
      ])

      id = results[lockSteps.length] as string | null
      passkeyOnlyCount = server.passkeyOnlyTables ? (results.at(-1) as number) : 0
    } else if ((await server.database.insert("session", insertInput)) > 0) {
      id = session.id
    }
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into session table: ${String(error)}`)
  }

  if (id === null) {
    if (passkeyOnlyCount > 0) {
      throw new PasskeyRequiredError()
    }

    throw new ItemNotFoundError()
  }

  return { session: { ...session, id, userId }, sessionSecret }
}

// The remembered device belongs to the session that it signed in to last.
function createRememberedDeviceTarget(
  session: NewSession
): Pick<UpdateInput<"verification">, "from" | "when" | "set"> {
  const where = createNewSessionCondition(session)

  return session.id === null
    ? { from: { table: "session", where }, set: { targetId: parent("id") } }
    : { when: [{ exists: "session", where }], set: { targetId: session.id } }
}

function getSessionInfoFields(server: SharedServer) {
  return [
    "id",
    "createdAt",
    "updatedAt",
    "expiresAt",
    "ipAddress",
    "userAgent",
    ...(server.clientIPCountryHeader === null ? [] : (["ipCountry"] as const))
  ] as const
}

function createSessionInfo(
  server: SharedServer,
  record: SelectedFields<"session", ReturnType<typeof getSessionInfoFields>>
): SessionInfo {
  const createdAt = fromUnixSeconds(record.createdAt)
  const storedExpiresAt = fromUnixSeconds(record.expiresAt)

  const expiresAt =
    server.session.maxAge === null
      ? storedExpiresAt
      : new Date(
          Math.min(storedExpiresAt.getTime(), createdAt.getTime() + server.session.maxAge * 1000)
        )

  return {
    id: record.id,
    createdAt,
    updatedAt: fromUnixSeconds(record.updatedAt),
    expiresAt,
    ipAddress: record.ipAddress,
    ipCountry: record.ipCountry ?? null,
    userAgent: record.userAgent
  }
}

export async function getSession(server: Server, sessionId: string): Promise<Session> {
  const record = await server.database.findOne("session", {
    where: { id: sessionId },
    select: ["userId", "secretHash", ...getSessionInfoFields(server)]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const session: Session = {
    ...createSessionInfo(server, record),
    userId: record.userId,
    secretHash: record.secretHash
  }

  if (Date.now() >= session.expiresAt.getTime()) {
    throw new ItemNotFoundError()
  }

  return session
}

export async function getUserSessions(
  server: SharedServer,
  userId: string
): Promise<SessionInfo[]> {
  const now = toUnixSeconds(new Date())

  const records = await server.database.findMany("session", {
    where: {
      userId,
      expiresAt: { gt: now },
      ...(server.session.maxAge !== null && { createdAt: { gt: now - server.session.maxAge } })
    },
    select: getSessionInfoFields(server),
    orderBy: [
      ["updatedAt", "desc"],
      ["createdAt", "desc"],
      ["id", "asc"]
    ]
  })

  return records.map((record) => createSessionInfo(server, record))
}

export class InvalidSessionTokenError extends Error {
  constructor() {
    super("invalid session token")
  }
}

export async function validateSessionToken(server: Server, sessionToken: string): Promise<Session> {
  let sessionId: string
  let sessionSecret: Uint8Array

  try {
    ;({ sessionId, sessionSecret } = parseSessionToken(sessionToken))
  } catch {
    throw new InvalidSessionTokenError()
  }

  let session: Session

  try {
    session = await getSession(server, sessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidSessionTokenError()
    }

    throw new Error(`failed to get session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(session, sessionSecret)) {
    throw new InvalidSessionTokenError()
  }

  const now = getCurrentTimeSecondPrecision()

  if (now.getTime() >= session.updatedAt.getTime() + server.session.updateAge * 1000) {
    const previouslyUpdatedAt = session.updatedAt
    session.updatedAt = now
    session.expiresAt = createSessionExpiration(server, now, session.createdAt)
    session.ipAddress = server.ipAddress
    session.ipCountry = server.ipCountry
    session.userAgent = server.userAgent

    const count = await server.database.update("session", {
      where: { id: session.id, updatedAt: toUnixSeconds(previouslyUpdatedAt) },
      set: {
        updatedAt: toUnixSeconds(session.updatedAt),
        expiresAt: toUnixSeconds(session.expiresAt),
        ipAddress: session.ipAddress,
        ...(server.clientIPCountryHeader !== null && { ipCountry: session.ipCountry }),
        userAgent: session.userAgent
      }
    })

    // Another request extended or deleted it first.
    if (count < 1) {
      try {
        return await getSession(server, sessionId)
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          throw new InvalidSessionTokenError()
        }

        throw new Error(`failed to get session: ${String(error)}`)
      }
    }

    server.extendedSessionToken = sessionToken
  }

  return session
}

export function getRequestSessionToken(server: Server): string | null {
  const temporarySessionToken = getServerCookie(server, temporarySessionTokenCookieName)

  if (temporarySessionToken !== null) {
    return temporarySessionToken
  }

  if (getServerCookie(server, notRememberedSessionTokenCookieName) !== null) {
    return null
  }

  const sessionToken = getServerCookie(server, sessionTokenCookieName)

  return sessionToken === null && server.accountSwitching
    ? getServerCookie(server, renewedSessionTokenCookieName)
    : sessionToken
}

export async function validateActionSession(
  server: ActionServer,
  sessionToken: string
): Promise<{ session: Session } | { errorCode: "invalid_session_token" | "unexpected_error" }> {
  let session

  try {
    session = await validateSessionToken(server, sessionToken)
  } catch (error) {
    if (error instanceof InvalidSessionTokenError) {
      return { errorCode: "invalid_session_token" }
    }

    logActionInternalError(server, `failed to validate session token: ${String(error)}`)
    return { errorCode: "unexpected_error" }
  }

  return { session }
}

export async function validateRequestSessionToken(
  server: Server
): Promise<{ session: Session; sessionToken: string }> {
  const sessionToken = getRequestSessionToken(server)

  if (sessionToken === null) {
    throw new InvalidSessionTokenError()
  }

  const session = await validateSessionToken(server, sessionToken)
  await renewSessionTokenCookie(server)

  return { session, sessionToken }
}

// Ends every unfinished account change the session has started, but not the session.
export async function cancelSessionChanges(server: Server, sessionId: string): Promise<void> {
  await server.database.transaction([
    createSessionUserLockStep(sessionId),
    { delete: "verification", where: { sessionId: sessionId } }
  ])
}

export async function deleteSession(
  server: Server,
  session: Pick<Session, "id" | "userId">,
  forgottenUserId: string | null
): Promise<void> {
  if ((await deleteSessions(server, [session], forgottenUserId)) < 1) {
    throw new ItemNotFoundError()
  }
}

// Returns how many of them still existed. With a user ID, this browser is no longer remembered.
export async function deleteSessions(
  server: Server,
  sessions: Pick<Session, "id" | "userId">[],
  forgottenUserId: string | null = null
): Promise<number> {
  const sessionIds = sessions.map(({ id }) => id)

  const results = await server.database.transaction([
    // One at a time and always in this order, or two browsers with the same accounts could each lock
    // a user that the other one waits for.
    ...Array.from(new Set(sessions.map(({ userId }) => userId)))
      .sort()
      .map(createSigninMethodLockStep),
    ...(forgottenUserId === null
      ? []
      : [createRememberedDeviceDeletionStep(server, forgottenUserId, sessionIds)]),
    // Some databases don't enforce foreign keys, so these records are deleted first.
    createVerificationDeletionStep(createSessionVerificationsCondition(sessionIds)),
    { delete: "session", where: { id: { in: sessionIds } }, result: "count" }
  ])

  if (forgottenUserId !== null) {
    server.sessionCookies.set(getRememberedDeviceCookieName(forgottenUserId), "")
  }

  return results.at(-1) ?? 0
}

// Runs after signing in without accountSwitching. Otherwise a slow response that extends the previous
// session could bring it back.
export async function deleteReplacedSession(
  server: ActionServer,
  newSessionToken: string
): Promise<void> {
  const sessionToken = getRequestSessionToken(server)
  const sessionId = getSessionId(sessionToken)

  if (sessionToken === null || sessionId === null || sessionId === getSessionId(newSessionToken)) {
    return
  }

  // The user is signed in by now, so an error here is only logged.
  try {
    const session = await getSession(server, sessionId)

    // Anyone can send the ID of someone else's session.
    if (compareSecretAgainstHash(session, parseSessionToken(sessionToken).sessionSecret)) {
      await deleteSessions(server, [session])
    }
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return
    }

    logActionInternalError(server, `failed to delete the previous session: ${String(error)}`)
  }
}

export async function deleteUserSessions(server: SharedServer, userId: string): Promise<void> {
  await server.database.transaction([
    createSigninMethodLockStep(userId),
    {
      delete: "verification",
      where: { userId, or: [{ sessionId: { not: null } }, { action: "remembered_device" }] }
    },
    { delete: "session", where: { userId } }
  ])
}

export async function deleteAllSessions(server: SharedServer): Promise<void> {
  await server.database.transaction([
    {
      delete: "verification",
      where: { or: [{ sessionId: { not: null } }, { action: "remembered_device" }] }
    },
    { delete: "session", where: {} }
  ])
}
