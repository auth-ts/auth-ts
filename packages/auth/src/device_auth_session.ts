import {
  sessionTokenCookieNames,
  type SessionTokenKey,
  verifyingActionSessionTokenKeys
} from "./action_definitions"
import {
  authSessionTokenCookieName,
  cancelAuthSessionChanges,
  deleteAuthSession,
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
  image: string | null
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
    `SELECT auth_session.id, auth_session.user_id, auth_session.secret_hash, user.email_address, user.name, user.image, ${
      server.phoneNumber ? "user.phone_number" : "NULL AS phone_number"
    }, ${server.username ? "user.display_username" : "NULL AS display_username"}
FROM auth_session
INNER JOIN user ON user.id = auth_session.user_id
WHERE auth_session.id IN (${Array.from(authSessionTokens, () => "?").join(", ")}) AND auth_session.expires_at > ?
ORDER BY auth_session.created_at DESC, auth_session.id`,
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
        image: row.stringNullable(5),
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
  const authSessionToken = getDeviceAuthSessionTokens(server).get(authSessionId)

  if (authSessionToken === undefined) {
    throw new ItemNotFoundError()
  }

  const [deviceAuthSession] = await validateDeviceAuthSessionTokens(
    server,
    new Map([[authSessionId, authSessionToken]])
  )

  if (deviceAuthSession === undefined) {
    throw new ItemNotFoundError()
  }

  return { authSessionToken, userId: deviceAuthSession.userId }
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
    const deviceAuthSessions = await validateDeviceAuthSessionTokens(server, authSessionTokens)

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

    for (const { id, userId, current } of deviceAuthSessions) {
      if (id === authSessionId) {
        continue
      }

      if (userId === activated?.userId) {
        await deleteDeviceAuthSession(server, id)
      } else if (current) {
        await cancelAuthSessionChanges(server, id)
      }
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

export async function deleteDeviceAuthSession(
  server: Server,
  authSessionId: string
): Promise<void> {
  try {
    await deleteAuthSession(server, authSessionId)
  } catch (error) {
    if (!(error instanceof ItemNotFoundError)) {
      throw error
    }
  }

  server.authSessionCookies.set(deviceAuthSessionTokenCookiePrefix + authSessionId, "")
}

// Two sign-ins at the same time can leave an account with several sessions here.
export async function signOutDeviceAccount(server: Server, authSessionId: string): Promise<void> {
  const deviceAuthSessions = await validateDeviceAuthSessionTokens(
    server,
    getDeviceAuthSessionTokens(server)
  )

  const chosen = deviceAuthSessions.find(({ id }) => id === authSessionId)

  if (chosen === undefined) {
    throw new ItemNotFoundError()
  }

  // The chosen one goes last, so the user can try again if this fails halfway.
  const others = deviceAuthSessions.filter(
    ({ id, userId }) => userId === chosen.userId && id !== chosen.id
  )

  for (const { id, current } of [...others, chosen]) {
    await deleteDeviceAuthSession(server, id)

    if (current) {
      endActiveAuthSessionCookies(server)
    }
  }
}

export async function deleteDeviceAuthSessions(server: Server): Promise<void> {
  const deviceAuthSessions = await validateDeviceAuthSessionTokens(
    server,
    getDeviceAuthSessionTokens(server)
  )

  for (const { id } of deviceAuthSessions) {
    await deleteDeviceAuthSession(server, id)
  }

  for (const cookieName of [
    authSessionTokenCookieName,
    renewedAuthSessionTokenCookieName,
    ...getDeviceCookieNames(server)
  ]) {
    server.authSessionCookies.set(cookieName, "")
  }
}
