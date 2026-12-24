import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import {
  getServerCookie,
  notRememberedAuthSessionTokenCookieName,
  rememberedDeviceTokenCookiePrefix,
  renewAuthSessionTokenCookie,
  renewedAuthSessionTokenCookieName,
  temporaryAuthSessionTokenCookieName
} from "./cookies"
import {
  type Check,
  DatabaseConstraintError,
  type InsertInput,
  type SelectedFields
} from "./database_adapter"
import { ItemConflictError, ItemNotFoundError, PasskeyRequiredError } from "./errors"
import { logActionInternalError } from "./logging"
import { createRememberedDeviceDeletionStep } from "./remembered_device"
import type { Server, SharedServer } from "./server"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { generateItemId } from "./random"
import {
  createNotPasskeyOnlyCondition,
  createPasskeyOnlyLockSteps,
  createSigninMethodLockStep
} from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createAuthSessionUserLockStep,
  createAuthSessionVerificationsCondition,
  createVerificationDeletionStep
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

export function createAuthSessionExpiration(
  server: Server,
  now: Date,
  createdAt: Date = now
): Date {
  const slidingExpiresAt = now.getTime() + server.session.expiresIn * 1000

  if (server.session.maxAge === null) {
    return new Date(slidingExpiresAt)
  }

  return new Date(Math.min(slidingExpiresAt, createdAt.getTime() + server.session.maxAge * 1000))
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

export function createAuthSessionInsertInput(
  server: Server,
  authSession: AuthSession,
  when: Check[]
): InsertInput<"session"> {
  return {
    from: { table: "user", where: { id: authSession.userId } },
    values: {
      id: authSession.id,
      userId: authSession.userId,
      secretHash: authSession.secretHash,
      createdAt: toUnixSeconds(authSession.createdAt),
      updatedAt: toUnixSeconds(authSession.updatedAt),
      expiresAt: toUnixSeconds(authSession.expiresAt),
      ipAddress: authSession.ipAddress,
      ...(server.clientIPCountryHeader !== null && { ipCountry: authSession.ipCountry }),
      userAgent: authSession.userAgent
    },
    when
  }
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

  const insertInput: InsertInput<"session"> = {
    ...createAuthSessionInsertInput(
      server,
      authSession,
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
          ]
    ),
    from: { table: "user", where: { id: userId, ...createNotPasskeyOnlyCondition(server) } }
  }

  let count: number | undefined
  let passkeyOnlyCount: number | undefined

  try {
    if (server.passkeyOnlyTables || rememberedDeviceId !== null) {
      const lockSteps = createPasskeyOnlyLockSteps(server, userId)

      const results = await server.database.transaction([
        ...lockSteps,
        { insert: "session", ...insertInput, result: "count" },
        ...(rememberedDeviceId === null
          ? []
          : [
              {
                update: "verification",
                where: { id: rememberedDeviceId, action: "remembered_device" },
                when: [{ exists: "session", where: { id: authSession.id } }],
                set: { targetId: authSession.id }
              } as const
            ]),
        ...(server.passkeyOnlyTables
          ? [{ count: "user", where: { id: userId, passkeyOnly: true } } as const]
          : [])
      ])

      count = results[lockSteps.length]
      passkeyOnlyCount = server.passkeyOnlyTables ? results.at(-1) : undefined
    } else {
      count = await server.database.insert("session", insertInput)
    }
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into session table: ${String(error)}`)
  }

  if (count === undefined || count < 1) {
    if (passkeyOnlyCount !== undefined && passkeyOnlyCount > 0) {
      throw new PasskeyRequiredError()
    }

    throw new ItemNotFoundError()
  }

  return { authSession, authSessionSecret }
}

function getAuthSessionInfoFields(server: SharedServer) {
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

function createAuthSessionInfo(
  server: SharedServer,
  record: SelectedFields<"session", ReturnType<typeof getAuthSessionInfoFields>>
): AuthSessionInfo {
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

export async function getAuthSession(server: Server, authSessionId: string): Promise<AuthSession> {
  const record = await server.database.findOne("session", {
    where: { id: authSessionId },
    select: ["userId", "secretHash", ...getAuthSessionInfoFields(server)]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const authSession: AuthSession = {
    ...createAuthSessionInfo(server, record),
    userId: record.userId,
    secretHash: record.secretHash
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
  const now = toUnixSeconds(new Date())

  const records = await server.database.findMany("session", {
    where: {
      userId,
      expiresAt: { gt: now },
      ...(server.session.maxAge !== null && { createdAt: { gt: now - server.session.maxAge } })
    },
    select: getAuthSessionInfoFields(server),
    orderBy: [
      ["updatedAt", "desc"],
      ["createdAt", "desc"],
      ["id", "asc"]
    ]
  })

  return records.map((record) => createAuthSessionInfo(server, record))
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
    authSession.expiresAt = createAuthSessionExpiration(server, now, authSession.createdAt)
    authSession.ipAddress = server.ipAddress
    authSession.ipCountry = server.ipCountry
    authSession.userAgent = server.userAgent

    const count = await server.database.update("session", {
      where: { id: authSession.id, updatedAt: toUnixSeconds(previouslyUpdatedAt) },
      set: {
        updatedAt: toUnixSeconds(authSession.updatedAt),
        expiresAt: toUnixSeconds(authSession.expiresAt),
        ipAddress: authSession.ipAddress,
        ...(server.clientIPCountryHeader !== null && { ipCountry: authSession.ipCountry }),
        userAgent: authSession.userAgent
      }
    })

    // Another request extended or deleted it first.
    if (count < 1) {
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
  const temporaryAuthSessionToken = getServerCookie(server, temporaryAuthSessionTokenCookieName)

  if (temporaryAuthSessionToken !== null) {
    return temporaryAuthSessionToken
  }

  const remembered = getServerCookie(server, notRememberedAuthSessionTokenCookieName) === null
  const authSessionToken = getServerCookie(server, authSessionTokenCookieName)

  if (!server.accountSwitching) {
    return remembered ? authSessionToken : null
  }

  return authSessionToken === null && remembered
    ? getServerCookie(server, renewedAuthSessionTokenCookieName)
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

// Ends every unfinished account change the session has started, but not the session.
export async function cancelAuthSessionChanges(
  server: Server,
  authSessionId: string
): Promise<void> {
  await server.database.transaction([
    createAuthSessionUserLockStep(authSessionId),
    { delete: "verification", where: { sessionId: authSessionId } }
  ])
}

export async function deleteAuthSession(
  server: Server,
  authSession: Pick<AuthSession, "id" | "userId">,
  forgottenUserId: string | null
): Promise<void> {
  if ((await deleteAuthSessions(server, [authSession], forgottenUserId)) < 1) {
    throw new ItemNotFoundError()
  }
}

// Returns how many of them still existed. With a user ID, this browser is no longer remembered.
export async function deleteAuthSessions(
  server: Server,
  authSessions: Pick<AuthSession, "id" | "userId">[],
  forgottenUserId: string | null = null
): Promise<number> {
  const authSessionIds = authSessions.map(({ id }) => id)

  const results = await server.database.transaction([
    // One at a time and always in this order, or two browsers with the same accounts could each lock
    // a user that the other one waits for.
    ...Array.from(new Set(authSessions.map(({ userId }) => userId)))
      .sort()
      .map(createSigninMethodLockStep),
    ...(forgottenUserId === null
      ? []
      : [createRememberedDeviceDeletionStep(server, forgottenUserId, authSessionIds)]),
    // Some databases don't enforce foreign keys, so these records are deleted first.
    createVerificationDeletionStep(createAuthSessionVerificationsCondition(authSessionIds)),
    { delete: "session", where: { id: { in: authSessionIds } }, result: "count" }
  ])

  if (forgottenUserId !== null) {
    server.authSessionCookies.set(rememberedDeviceTokenCookiePrefix + forgottenUserId, "")
  }

  return results.at(-1) ?? 0
}

export async function deleteUserAuthSessions(server: SharedServer, userId: string): Promise<void> {
  await server.database.transaction([
    createSigninMethodLockStep(userId),
    {
      delete: "verification",
      where: { userId, or: [{ sessionId: { not: null } }, { action: "remembered_device" }] }
    },
    { delete: "session", where: { userId } }
  ])
}

export async function deleteAllAuthSessions(server: SharedServer): Promise<void> {
  await server.database.transaction([
    {
      delete: "verification",
      where: { or: [{ sessionId: { not: null } }, { action: "remembered_device" }] }
    },
    { delete: "session", where: {} }
  ])
}
