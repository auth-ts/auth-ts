import {
  sessionTokenCookieNames,
  type SessionTokenKey,
  verifyingActionSessionTokenKeys
} from "./action_definitions"
import {
  sessionTokenCookieName,
  cancelSessionChanges,
  deleteSessions,
  getRequestSessionToken
} from "./session"
import {
  endSessionJWT,
  endDeviceSessions,
  setEndedSessions,
  getSessionId,
  getCookieNamesWithId,
  getServerCookie,
  deviceSessionTokenCookiePrefix,
  endActiveSessionCookies,
  endCookie,
  notRememberedSessionTokenCookieName,
  renewedSessionTokenCookieName,
  setActiveSessionCookies,
  temporarySessionTokenCookieName
} from "./cookies"
import { constantTimeCompare } from "./crypto"
import { parent } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import { logActionInternalError } from "./logging"
import type { Server } from "./server"
import { hashSessionSecret, parseSessionToken } from "./session_token"
import { toUnixSeconds } from "./time"

export interface DeviceSession {
  id: string
  userId: string
  emailAddress: string | null
  phoneNumber: string | null
  displayUsername: string | null
  name: string | null
  picture: string | null
  current: boolean
}

const maxAccountCount = 5
// Enough for sessions that have ended too. The number of values in a query is limited.
const maxDeviceSessionTokenCount = 20

function getDeviceCookieNames(server: Server): string[] {
  if (!server.accountSwitching) {
    return []
  }

  return getCookieNamesWithId(server, deviceSessionTokenCookiePrefix).filter(
    (name) => name !== renewedSessionTokenCookieName && name !== temporarySessionTokenCookieName
  )
}

function isDeviceSessionToken(cookieName: string, sessionToken: string | null): boolean {
  const sessionId = getSessionId(sessionToken)
  return sessionId !== null && cookieName === deviceSessionTokenCookiePrefix + sessionId
}

// The tokens this browser sent by session ID, starting with the active one. Not validated yet.
function getDeviceSessionTokens(server: Server): Map<string, string> {
  const sessionTokens = new Map<string, string>()
  const activeSessionToken = getRequestSessionToken(server)
  const activeSessionId = getSessionId(activeSessionToken)

  if (activeSessionToken !== null && activeSessionId !== null) {
    sessionTokens.set(activeSessionId, activeSessionToken)
  }

  for (const cookieName of getDeviceCookieNames(server)) {
    const sessionToken = getServerCookie(server, cookieName)
    const sessionId = getSessionId(sessionToken)

    if (
      sessionToken !== null &&
      sessionId !== null &&
      isDeviceSessionToken(cookieName, sessionToken) &&
      !sessionTokens.has(sessionId) &&
      sessionTokens.size < maxDeviceSessionTokenCount
    ) {
      sessionTokens.set(sessionId, sessionToken)
    }
  }

  return sessionTokens
}

// The active session comes first, then the newest. This never extends a session.
async function validateDeviceSessionTokens(
  server: Server,
  sessionTokens: Map<string, string>
): Promise<DeviceSession[]> {
  if (sessionTokens.size < 1) {
    return []
  }

  const now = toUnixSeconds(new Date())

  const records = await server.database.findMany("session", {
    where: {
      id: { in: [...sessionTokens.keys()] },
      expiresAt: { gt: now },
      ...(server.session.maxAge !== null && { createdAt: { gt: now - server.session.maxAge } })
    },
    select: ["id", "userId", "secretHash"],
    include: {
      user: {
        table: "user",
        where: { id: parent("userId") },
        select: [
          "name",
          "picture",
          ...(server.emailAddressColumn ? (["emailAddress"] as const) : []),
          ...(server.phoneNumber ? (["phoneNumber"] as const) : []),
          ...(server.username ? (["displayUsername"] as const) : [])
        ]
      }
    },
    orderBy: [
      ["createdAt", "desc"],
      ["id", "asc"]
    ]
  })

  const activeSessionId = getSessionId(getRequestSessionToken(server))
  const deviceSessions: DeviceSession[] = []

  for (const { id, userId, secretHash, user } of records) {
    const { sessionSecret } = parseSessionToken(sessionTokens.get(id)!)

    if (user !== null && constantTimeCompare(hashSessionSecret(sessionSecret), secretHash)) {
      deviceSessions.push({
        id,
        userId,
        emailAddress: user.emailAddress ?? null,
        phoneNumber: user.phoneNumber ?? null,
        displayUsername: user.displayUsername ?? null,
        name: user.name,
        picture: user.picture,
        current: id === activeSessionId
      })
    }
  }

  return deviceSessions.sort((a, b) => Number(b.current) - Number(a.current))
}

export async function getDeviceSessions(server: Server): Promise<DeviceSession[]> {
  const deviceSessions = await validateDeviceSessionTokens(server, getDeviceSessionTokens(server))

  return deviceSessions.filter(
    ({ userId }, index) =>
      deviceSessions.findIndex((session) => session.userId === userId) === index
  )
}

export async function getDeviceSession(
  server: Server,
  sessionId: string
): Promise<{ sessionToken: string; userId: string }> {
  const sessionTokens = getDeviceSessionTokens(server)
  const deviceSessions = await validateDeviceSessionTokens(server, sessionTokens)
  const chosen = deviceSessions.find(({ id }) => id === sessionId)

  if (chosen === undefined) {
    throw new ItemNotFoundError()
  }

  // Activating the session needs the others too.
  server.deviceSessions = deviceSessions
  return { sessionToken: sessionTokens.get(sessionId)!, userId: chosen.userId }
}

// Signing in again to an account that is already here never reaches the limit.
export async function isAccountLimitReached(
  server: Server,
  userId: string | null
): Promise<boolean> {
  if (!server.accountSwitching) {
    return false
  }

  const deviceSessions = await getDeviceSessions(server)

  return (
    deviceSessions.length >= maxAccountCount &&
    !deviceSessions.some((session) => session.userId === userId)
  )
}

// Runs after signing in or switching. The other accounts on this device stay signed in.
export async function activateDeviceSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  sessionToken: string
): Promise<void> {
  const cookies = server.sessionCookies
  const sessionId = getSessionId(sessionToken)!
  const sessionTokens = getDeviceSessionTokens(server)
  const previousSessionId = getSessionId(getRequestSessionToken(server))

  setActiveSessionCookies(server, sessionToken)
  cookies.set(renewedSessionTokenCookieName, "")

  if (previousSessionId !== null && previousSessionId !== sessionId) {
    cookies.set(
      deviceSessionTokenCookiePrefix + previousSessionId,
      sessionTokens.get(previousSessionId)!
    )

    const accountChangeKeys: SessionTokenKey[] = [
      "identityVerificationSessionToken",
      ...Object.values(verifyingActionSessionTokenKeys)
    ]

    for (const key of accountChangeKeys) {
      if (getServerCookie(server, sessionTokenCookieNames[key]) !== null) {
        cookies.set(sessionTokenCookieNames[key], "")
      }
    }
  }

  sessionTokens.set(sessionId, sessionToken)
  cookies.set(deviceSessionTokenCookiePrefix + sessionId, sessionToken)

  // The user is signed in by now, so an error here is only logged.
  try {
    const deviceSessions =
      server.deviceSessions ?? (await validateDeviceSessionTokens(server, sessionTokens))

    endInvalidDeviceSessions(server, sessionTokens, deviceSessions)

    const activated = deviceSessions.find(({ id }) => id === sessionId)

    const others = deviceSessions.filter(({ id }) => id !== sessionId)
    const duplicates = others.filter(({ userId }) => userId === activated?.userId)
    const previous = others.find(({ current }) => current)

    await deleteDeviceSessions(server, duplicates)

    if (previous !== undefined && !duplicates.includes(previous)) {
      await cancelSessionChanges(server, previous.id)
    }
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to update the other sessions on this device: ${String(error)}`
    )
  }
}

function endInvalidDeviceSessions(
  server: Server,
  sessionTokens: Map<string, string>,
  validSessions: DeviceSession[]
): void {
  const validIds = validSessions.map(({ id }) => id)

  // These never had a session. The cookie of a valid one may already have been replaced.
  const malformedCookieNames = getDeviceCookieNames(server).filter(
    (name) =>
      !isDeviceSessionToken(name, getServerCookie(server, name)) &&
      !validIds.includes(name.slice(deviceSessionTokenCookiePrefix.length))
  )

  // Later requests delete the rest, so that a response doesn't get too long.
  for (const cookieName of malformedCookieNames.slice(0, maxDeviceSessionTokenCount)) {
    server.sessionCookies.set(cookieName, "")
  }

  // Above the limit, there can be more that weren't checked. Those stay.
  endDeviceSessions(
    server,
    [...sessionTokens.keys()].filter((id) => !validIds.includes(id))
  )
}

// Runs after deleting sessions of a user. Two sign-ins at the same time can leave several here.
export async function endDeletedDeviceSessions(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string
): Promise<void> {
  const sessionTokens = getDeviceSessionTokens(server)

  // The active session always ends.
  if (!server.accountSwitching || sessionTokens.size < 2) {
    return
  }

  // The sessions are deleted by now, so an error here is only logged.
  try {
    const validSessions = await validateDeviceSessionTokens(server, sessionTokens)
    endInvalidDeviceSessions(server, sessionTokens, validSessions)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to end the other sessions on this device: ${String(error)}`
    )
  }
}

async function deleteDeviceSessions(
  server: Server,
  sessions: DeviceSession[],
  forgottenUserId: string | null = null
): Promise<void> {
  if (sessions.length < 1) {
    return
  }

  await deleteSessions(server, sessions, forgottenUserId)

  endDeviceSessions(
    server,
    sessions.map(({ id }) => id)
  )
}

// Two sign-ins at the same time can leave an account with several sessions here.
export async function signOutDeviceAccount(
  server: Server,
  sessionId: string,
  forgetDevice: boolean
): Promise<void> {
  const sessionTokens = getDeviceSessionTokens(server)
  const deviceSessions = await validateDeviceSessionTokens(server, sessionTokens)

  const chosen = deviceSessions.find(({ id }) => id === sessionId)

  if (chosen === undefined) {
    // It was ended from elsewhere, and its JWT would still be accepted.
    if (sessionTokens.has(sessionId)) {
      endDeviceSessions(server, [sessionId])
    }

    throw new ItemNotFoundError()
  }

  const accountSessions = deviceSessions.filter(({ userId }) => userId === chosen.userId)

  await deleteDeviceSessions(server, accountSessions, forgetDevice ? chosen.userId : null)

  if (accountSessions.some(({ current }) => current)) {
    endActiveSessionCookies(server)
  }
}

export async function signOutAllDeviceAccounts(server: Server): Promise<void> {
  const sessionTokens = getDeviceSessionTokens(server)

  await deleteDeviceSessions(server, await validateDeviceSessionTokens(server, sessionTokens))
  // Also the ones that were ended from elsewhere.
  setEndedSessions(server, [...sessionTokens.keys()])

  for (const cookieName of [
    sessionTokenCookieName,
    renewedSessionTokenCookieName,
    ...getDeviceCookieNames(server)
  ]) {
    server.sessionCookies.set(cookieName, "")
  }

  endCookie(server, temporarySessionTokenCookieName)
  endSessionJWT(server)
  endCookie(server, notRememberedSessionTokenCookieName)
}
