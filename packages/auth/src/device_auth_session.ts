import {
  sessionTokenCookieNames,
  type SessionTokenKey,
  verifyingActionSessionTokenKeys
} from "./action_definitions"
import {
  authSessionTokenCookieName,
  cancelAuthSessionChanges,
  deleteAuthSessions,
  getRequestAuthSessionToken
} from "./auth_session"
import {
  getAuthSessionId,
  getCookieNamesWithId,
  getServerCookie,
  deviceAuthSessionTokenCookiePrefix,
  endActiveAuthSessionCookies,
  endCookie,
  notRememberedAuthSessionTokenCookieName,
  renewedAuthSessionTokenCookieName,
  setActiveAuthSessionCookies,
  temporaryAuthSessionTokenCookieName
} from "./cookies"
import { constantTimeCompare } from "./crypto"
import { parent } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import { logActionInternalError } from "./logging"
import type { Server } from "./server"
import { hashSessionSecret, parseSessionToken } from "./session"
import { toUnixSeconds } from "./time"

export interface DeviceAuthSession {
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
const maxDeviceAuthSessionTokenCount = 20

function getDeviceCookieNames(server: Server): string[] {
  if (!server.accountSwitching) {
    return []
  }

  return getCookieNamesWithId(server, deviceAuthSessionTokenCookiePrefix).filter(
    (name) =>
      name !== renewedAuthSessionTokenCookieName && name !== temporaryAuthSessionTokenCookieName
  )
}

// The tokens this browser sent by session ID, starting with the active one. Not validated yet.
function getDeviceAuthSessionTokens(server: Server): Map<string, string> {
  const authSessionTokens = new Map<string, string>()
  const activeAuthSessionToken = getRequestAuthSessionToken(server)
  const activeAuthSessionId = getAuthSessionId(activeAuthSessionToken)

  if (activeAuthSessionToken !== null && activeAuthSessionId !== null) {
    authSessionTokens.set(activeAuthSessionId, activeAuthSessionToken)
  }

  for (const cookieName of getDeviceCookieNames(server)) {
    const authSessionToken = getServerCookie(server, cookieName)
    const authSessionId = getAuthSessionId(authSessionToken)

    if (
      authSessionToken !== null &&
      authSessionId !== null &&
      cookieName === deviceAuthSessionTokenCookiePrefix + authSessionId &&
      !authSessionTokens.has(authSessionId) &&
      authSessionTokens.size < maxDeviceAuthSessionTokenCount
    ) {
      authSessionTokens.set(authSessionId, authSessionToken)
    }
  }

  return authSessionTokens
}

// The active session comes first, then the newest. This never extends a session.
async function validateDeviceAuthSessionTokens(
  server: Server,
  authSessionTokens: Map<string, string>
): Promise<DeviceAuthSession[]> {
  if (authSessionTokens.size < 1) {
    return []
  }

  const now = toUnixSeconds(new Date())

  const records = await server.database.findMany("session", {
    where: {
      id: { in: [...authSessionTokens.keys()] },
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

  const activeAuthSessionId = getAuthSessionId(getRequestAuthSessionToken(server))
  const deviceAuthSessions: DeviceAuthSession[] = []

  for (const { id, userId, secretHash, user } of records) {
    const { sessionSecret } = parseSessionToken(authSessionTokens.get(id)!)

    if (user !== null && constantTimeCompare(hashSessionSecret(sessionSecret), secretHash)) {
      deviceAuthSessions.push({
        id,
        userId,
        emailAddress: user.emailAddress ?? null,
        phoneNumber: user.phoneNumber ?? null,
        displayUsername: user.displayUsername ?? null,
        name: user.name,
        picture: user.picture,
        current: id === activeAuthSessionId
      })
    }
  }

  return deviceAuthSessions.sort((a, b) => Number(b.current) - Number(a.current))
}

export async function getDeviceAuthSessions(server: Server): Promise<DeviceAuthSession[]> {
  const deviceAuthSessions = await validateDeviceAuthSessionTokens(
    server,
    getDeviceAuthSessionTokens(server)
  )

  return deviceAuthSessions.filter(
    ({ userId }, index) =>
      deviceAuthSessions.findIndex((authSession) => authSession.userId === userId) === index
  )
}

export async function getDeviceAuthSession(
  server: Server,
  authSessionId: string
): Promise<{ authSessionToken: string; userId: string }> {
  const authSessionTokens = getDeviceAuthSessionTokens(server)
  const deviceAuthSessions = await validateDeviceAuthSessionTokens(server, authSessionTokens)
  const chosen = deviceAuthSessions.find(({ id }) => id === authSessionId)

  if (chosen === undefined) {
    throw new ItemNotFoundError()
  }

  // Activating the session needs the others too.
  server.deviceAuthSessions = deviceAuthSessions
  return { authSessionToken: authSessionTokens.get(authSessionId)!, userId: chosen.userId }
}

// Signing in again to an account that is already here never reaches the limit.
export async function isAccountLimitReached(
  server: Server,
  userId: string | null
): Promise<boolean> {
  if (!server.accountSwitching) {
    return false
  }

  const deviceAuthSessions = await getDeviceAuthSessions(server)

  return (
    deviceAuthSessions.length >= maxAccountCount &&
    !deviceAuthSessions.some((authSession) => authSession.userId === userId)
  )
}

// Runs after signing in or switching. The other accounts on this device stay signed in.
export async function activateDeviceAuthSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  authSessionToken: string
): Promise<void> {
  const cookies = server.authSessionCookies
  const authSessionId = getAuthSessionId(authSessionToken)!
  const authSessionTokens = getDeviceAuthSessionTokens(server)
  const previousAuthSessionId = getAuthSessionId(getRequestAuthSessionToken(server))

  setActiveAuthSessionCookies(server, authSessionToken)
  cookies.set(renewedAuthSessionTokenCookieName, "")

  if (previousAuthSessionId !== null && previousAuthSessionId !== authSessionId) {
    cookies.set(
      deviceAuthSessionTokenCookiePrefix + previousAuthSessionId,
      authSessionTokens.get(previousAuthSessionId)!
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

  authSessionTokens.set(authSessionId, authSessionToken)
  cookies.set(deviceAuthSessionTokenCookiePrefix + authSessionId, authSessionToken)

  // The user is signed in by now, so an error here is only logged.
  try {
    const deviceAuthSessions =
      server.deviceAuthSessions ??
      (await validateDeviceAuthSessionTokens(server, authSessionTokens))

    const validCookieNames = deviceAuthSessions.map(
      ({ id }) => deviceAuthSessionTokenCookiePrefix + id
    )

    for (const cookieName of [
      ...getDeviceCookieNames(server),
      ...Array.from(authSessionTokens.keys(), (id) => deviceAuthSessionTokenCookiePrefix + id)
    ]) {
      if (!validCookieNames.includes(cookieName)) {
        cookies.set(cookieName, "")
      }
    }

    const activated = deviceAuthSessions.find(({ id }) => id === authSessionId)

    const others = deviceAuthSessions.filter(({ id }) => id !== authSessionId)
    const duplicates = others.filter(({ userId }) => userId === activated?.userId)
    const previous = others.find(({ current }) => current)

    await deleteDeviceAuthSessions(server, duplicates)

    if (previous !== undefined && !duplicates.includes(previous)) {
      await cancelAuthSessionChanges(server, previous.id)
    }
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to update the other auth sessions on this device: ${String(error)}`
    )
  }
}

async function deleteDeviceAuthSessions(
  server: Server,
  authSessions: DeviceAuthSession[],
  forgottenUserId: string | null = null
): Promise<void> {
  if (authSessions.length < 1) {
    return
  }

  await deleteAuthSessions(server, authSessions, forgottenUserId)

  for (const { id } of authSessions) {
    server.authSessionCookies.set(deviceAuthSessionTokenCookiePrefix + id, "")
  }
}

// Two sign-ins at the same time can leave an account with several sessions here.
export async function signOutDeviceAccount(
  server: Server,
  authSessionId: string,
  forgetDevice: boolean
): Promise<void> {
  const deviceAuthSessions = await validateDeviceAuthSessionTokens(
    server,
    getDeviceAuthSessionTokens(server)
  )

  const chosen = deviceAuthSessions.find(({ id }) => id === authSessionId)

  if (chosen === undefined) {
    throw new ItemNotFoundError()
  }

  const accountSessions = deviceAuthSessions.filter(({ userId }) => userId === chosen.userId)

  await deleteDeviceAuthSessions(server, accountSessions, forgetDevice ? chosen.userId : null)

  if (accountSessions.some(({ current }) => current)) {
    endActiveAuthSessionCookies(server)
  }
}

export async function signOutAllDeviceAccounts(server: Server): Promise<void> {
  const deviceAuthSessions = await validateDeviceAuthSessionTokens(
    server,
    getDeviceAuthSessionTokens(server)
  )

  await deleteDeviceAuthSessions(server, deviceAuthSessions)

  for (const cookieName of [
    authSessionTokenCookieName,
    renewedAuthSessionTokenCookieName,
    ...getDeviceCookieNames(server)
  ]) {
    server.authSessionCookies.set(cookieName, "")
  }

  endCookie(server, temporaryAuthSessionTokenCookieName)
  endCookie(server, notRememberedAuthSessionTokenCookieName)
}
