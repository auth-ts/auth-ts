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
  deviceAuthSessionTokenCookiePrefix,
  endActiveAuthSessionCookies,
  renewedAuthSessionTokenCookieName
} from "./cookies"
import { constantTimeCompare } from "./crypto"
import { ItemNotFoundError } from "./errors"
import { logActionInternalError } from "./logging"
import type { Server } from "./server"
import { getCookie, getCookieNames, hashSessionSecret, parseSessionToken } from "./session"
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
// Enough for sessions that have ended too. The number of parameters in a query is limited.
const maxDeviceAuthSessionTokenCount = 20

function getDeviceCookieNames(server: Server): string[] {
  return server.accountSwitching
    ? getCookieNames(server.request).filter(
        (name) =>
          name.startsWith(deviceAuthSessionTokenCookiePrefix) &&
          name !== renewedAuthSessionTokenCookieName
      )
    : []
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
    const authSessionToken = getCookie(server.request, cookieName)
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

  const rows = await server.database.query(
    `SELECT session.id, session.user_id, session.secret_hash, ${
      server.emailAddressColumn ? "user.email_address" : "NULL AS email_address"
    }, user.name, user.picture, ${
      server.phoneNumber ? "user.phone_number" : "NULL AS phone_number"
    }, ${server.username ? "user.display_username" : "NULL AS display_username"}
FROM session
INNER JOIN user ON user.id = session.user_id
WHERE session.id IN (${Array.from(authSessionTokens, () => "?").join(", ")}) AND session.expires_at > ?
ORDER BY session.created_at DESC, session.id`,
    [...authSessionTokens.keys(), toUnixSeconds(new Date())]
  )

  const activeAuthSessionId = getAuthSessionId(getRequestAuthSessionToken(server))
  const deviceAuthSessions: DeviceAuthSession[] = []

  for (const row of rows) {
    const id = row.string(0)
    const { sessionSecret } = parseSessionToken(authSessionTokens.get(id)!)

    if (constantTimeCompare(hashSessionSecret(sessionSecret), row.bytes(2))) {
      deviceAuthSessions.push({
        id,
        userId: row.string(1),
        emailAddress: row.stringNullable(3),
        phoneNumber: row.stringNullable(6),
        displayUsername: row.stringNullable(7),
        name: row.stringNullable(4),
        picture: row.stringNullable(5),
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

  cookies.set(authSessionTokenCookieName, authSessionToken)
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
      if (getCookie(server.request, sessionTokenCookieNames[key]) !== null) {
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

    await deleteDeviceAuthSessions(
      server,
      duplicates.map(({ id }) => id)
    )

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
  authSessionIds: string[],
  forgottenUserId: string | null = null
): Promise<void> {
  if (authSessionIds.length < 1) {
    return
  }

  await deleteAuthSessions(server, authSessionIds, forgottenUserId)

  for (const id of authSessionIds) {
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

  await deleteDeviceAuthSessions(
    server,
    accountSessions.map(({ id }) => id),
    forgetDevice ? chosen.userId : null
  )

  if (accountSessions.some(({ current }) => current)) {
    endActiveAuthSessionCookies(server)
  }
}

export async function signOutAllDeviceAccounts(server: Server): Promise<void> {
  const deviceAuthSessions = await validateDeviceAuthSessionTokens(
    server,
    getDeviceAuthSessionTokens(server)
  )

  await deleteDeviceAuthSessions(
    server,
    deviceAuthSessions.map(({ id }) => id)
  )

  for (const cookieName of [
    authSessionTokenCookieName,
    renewedAuthSessionTokenCookieName,
    ...getDeviceCookieNames(server)
  ]) {
    server.authSessionCookies.set(cookieName, "")
  }
}
