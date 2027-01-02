import type { ActionResult } from "./actions"
import {
  type ActionName,
  actionRules,
  type SessionTokenKey,
  sessionTokenCookieNames,
  type VerifyingAction,
  verifyingActionSessionTokenKeys
} from "./action_definitions"
import { deleteReplacedSession, getRequestSessionToken } from "./session"
import { activateDeviceSession } from "./device_session"
import { rememberedDeviceDurationSeconds } from "./remembered_device"
import type { ActionServer, Server } from "./server"
import { toUnixSeconds } from "./time"
import { verificationDurationSeconds } from "./verification"
import {
  createTemporarySessionToken,
  decodeId,
  encodeId,
  getCookie,
  getCookieNames,
  isTemporarySessionToken
} from "./session_token"

export interface CookieOptions {
  /** Seconds. Without it, the cookie ends when the browser closes. */
  maxAge?: number
  httpOnly: true
  sameSite: "lax"
  path: "/"
  domain?: string
  secure: boolean
}

export interface CookiesOptions {
  /** Your own prefix for the cookie names, such as `myapp` for `myapp.session_token`. */
  prefix?: string
  /** Shares the cookies between subdomains, such as `example.com`. This host only by default. */
  domain?: string
}

export type SetCookie = (name: string, value: string, options: CookieOptions) => unknown

// The longest browsers allow. The server decides when a session ends.
const sessionTokenCookieMaxAge = 60 * 60 * 24 * 400
const pendingSessionTokenCookieMaxAge = 60 * 60 * 24

// With accountSwitching on, session_token holds the active session and each signed-in account
// also has a cookie of its own.
export const deviceSessionTokenCookiePrefix = "session_token_"
export const renewedSessionTokenCookieName = "session_token_renewed"
// Holds the active session after signing in with rememberMe: false. A slow response that extends a
// remembered session never sets it.
export const temporarySessionTokenCookieName = "session_token_temporary"
// Stays when the browser closes. Without it, that slow response could bring the remembered session
// back. Choosing a remembered session deletes it.
export const notRememberedSessionTokenCookieName = "session_token_not_remembered"
// A short-lived JWT next to the active session. It's never accepted without it.
export const sessionJWTCookieName = "session_jwt"
// Followed by the ID of a session that ended in this browser, with the time it ended. Its JWT isn't
// accepted anymore. Each has a cookie of its own, so it doesn't matter which response is last.
const endedSessionCookiePrefix = "session_ended_"
// Only the oldest are deleted, so that they don't pile up when JWTs last for days.
const maxEndedSessionCount = 20
// Followed by the user ID, so each account in a browser is remembered separately. Holds the token and
// the time it was made.
export const rememberedDeviceTokenCookiePrefix = "remembered_device_token_"
// Followed by the ID of a passkey sign-in, with its token and the time it started. Every open sign-in
// page can have started one for the browser's autofill, so a new one doesn't replace the others.
const passkeySigninAttemptTokenCookiePrefix = "passkey_signin_attempt_token_"
// Only the oldest are deleted, so that they don't pile up when the page is opened again and again.
const maxPasskeySigninAttemptCount = 10

// Browsers only accept a cookie with one of these names over HTTPS, and with `__Host-` also only for
// this host.
export function getCookiePrefix(server: Server): string {
  const securePrefix = server.cookieDomain === null ? "__Host-" : "__Secure-"
  const prefix = server.https() ? securePrefix : ""
  // Neither part has a dot, so two apps with different prefixes never use the same name.
  return server.cookiePrefix === null ? prefix : `${prefix}${server.cookiePrefix}.`
}

export function getCookieName(server: Server, name: string): string {
  return getCookiePrefix(server) + name
}

// The names that end with an ID. An encoded ID has no underscore, so the names of another app with a
// longer prefix never match.
export function getCookieNamesWithId(server: Server, namePrefix: string): string[] {
  const prefix = getCookiePrefix(server)

  return getCookieNames(server.request)
    .filter((name) => name.startsWith(prefix + namePrefix))
    .map((name) => name.slice(prefix.length))
    .filter((name) => /^[a-z0-9]+$/.test(name.slice(namePrefix.length)))
}

// The token of a cookie that also has the time it was made. The time isn't secret or checked. It only
// shows which cookies are the oldest.
export function createTimedToken(token: string, createdAt: Date): string {
  return `${token}.${createdAt.getTime()}`
}

export function readTimedCookie(
  server: Server,
  name: string
): { token: string; createdAt: number } | null {
  const match = getServerCookie(server, name)?.match(/^(.+)\.(\d+)$/)
  return match ? { token: match[1]!, createdAt: Number(match[2]) } : null
}

// The newest first, and the ones without a time last. Browsers can send them in any order. Two from the
// same millisecond are sorted by name, so that every response deletes the same ones.
export function getTimedCookieNames(server: Server, namePrefix: string): string[] {
  return getCookieNamesWithId(server, namePrefix)
    .map((name) => ({ name, createdAt: readTimedCookie(server, name)?.createdAt ?? 0 }))
    .sort((a, b) => b.createdAt - a.createdAt || (a.name < b.name ? 1 : -1))
    .map(({ name }) => name)
}

export function getServerCookie(
  server: Server,
  name: string,
  request: Request = server.request
): string | null {
  return getCookie(request, getCookieName(server, name))
}

// An encoded ID and a secret of 32 bytes in base64. The last character before the "=" only has 4 bits.
const sessionTokenPattern = /^([a-z0-9]+)\.[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=(?:\.temporary)?$/

export function getSessionId(sessionToken: string | null): string | null {
  const encodedId = sessionToken?.match(sessionTokenPattern)?.[1]
  return encodedId === undefined ? null : decodeId(encodedId)
}

export function setActiveSessionCookies(server: Server, sessionToken: string): void {
  const cookies = server.sessionCookies
  const previousSessionId = getSessionId(getRequestSessionToken(server))

  // With accountSwitching on, the previous account stays signed in.
  if (
    !server.accountSwitching &&
    previousSessionId !== null &&
    previousSessionId !== getSessionId(sessionToken)
  ) {
    setEndedSessions(server, [previousSessionId])
  }

  // It's useless next to another session, but still has the ID of the previous user.
  endSessionJWT(server)

  if (isTemporarySessionToken(sessionToken)) {
    endCookie(server, sessionTokenCookieNames.sessionToken)
    cookies.set(temporarySessionTokenCookieName, sessionToken)
    cookies.set(notRememberedSessionTokenCookieName, "true")
  } else {
    cookies.set(sessionTokenCookieNames.sessionToken, sessionToken)
    endCookie(server, temporarySessionTokenCookieName)
    endCookie(server, notRememberedSessionTokenCookieName)
  }
}

export function endCookie(server: Server, name: string): void {
  if (getServerCookie(server, name) !== null) {
    server.sessionCookies.set(name, "")
  }
}

// For a session that ends along with another one. The cookie stays if it already holds what another tab
// has started since.
export function endPendingSession(
  server: Server,
  key: Exclude<SessionTokenKey, "sessionToken">,
  sessionId: string
): void {
  const name = sessionTokenCookieNames[key]

  if (getSessionId(getServerCookie(server, name)) === sessionId) {
    server.sessionCookies.set(name, "")
  }
}

export function getPasskeySigninAttemptToken(server: Server, attemptId: string): string | null {
  const name = passkeySigninAttemptTokenCookiePrefix + encodeId(attemptId)
  return readTimedCookie(server, name)?.token ?? null
}

export function setPasskeySigninAttemptToken(
  server: Server,
  attemptId: string,
  attemptToken: string,
  startedAt: Date
): void {
  const names = getTimedCookieNames(server, passkeySigninAttemptTokenCookiePrefix)

  for (const name of names.slice(maxPasskeySigninAttemptCount - 1)) {
    server.sessionCookies.set(name, "")
  }

  server.sessionCookies.set(
    passkeySigninAttemptTokenCookiePrefix + encodeId(attemptId),
    createTimedToken(attemptToken, startedAt)
  )
}

export function endPasskeySigninAttemptToken(server: Server, attemptId: string): void {
  endCookie(server, passkeySigninAttemptTokenCookiePrefix + encodeId(attemptId))
}

// With accountSwitching on, extending a session never sets session_token, so a slow response
// can't undo a switch. The renewed cookie takes over once the browser drops the first one.
function getExtendedSessionCookies(server: Server): [name: string, value: string][] {
  const { extendedSessionToken } = server

  // Without a Max-Age, there is nothing to renew.
  if (extendedSessionToken === null || isTemporarySessionToken(extendedSessionToken)) {
    return []
  }

  return server.accountSwitching
    ? [
        [
          deviceSessionTokenCookiePrefix + encodeId(getSessionId(extendedSessionToken)!),
          extendedSessionToken
        ],
        [renewedSessionTokenCookieName, extendedSessionToken]
      ]
    : [[sessionTokenCookieNames.sessionToken, extendedSessionToken]]
}

// Late responses could bring the session back otherwise, one with its token and one with a JWT.
export function setEndedSessions(server: Server, sessionIds: string[]): void {
  if (server.jwt?.enabled !== true) {
    return
  }

  const cookies = server.sessionCookies
  const endedNames = sessionIds.map((id) => endedSessionCookiePrefix + encodeId(id))

  for (const name of endedNames) {
    cookies.set(name, String(toUnixSeconds(new Date())))
  }

  const requestNames = getCookieNamesWithId(server, endedSessionCookiePrefix)
    .map((name) => ({ name, endedAt: Number(getServerCookie(server, name)) || 0 }))
    .sort((a, b) => b.endedAt - a.endedAt)
    .map(({ name }) => name)

  // The same request may have ended others before, and deleted some of the oldest.
  const queuedNames = [...cookies]
    .filter(([name, value]) => name.startsWith(endedSessionCookiePrefix) && value !== "")
    .map(([name]) => name)

  const names = new Set([
    ...endedNames,
    ...queuedNames,
    ...requestNames.filter((name) => !cookies.has(name))
  ])

  for (const name of [...names].slice(maxEndedSessionCount)) {
    if (requestNames.includes(name)) {
      cookies.set(name, "")
    } else {
      cookies.delete(name)
    }
  }
}

// Also when the request didn't have it, because another response may have set it in the meantime.
export function endSessionJWT(server: Server): void {
  if (server.jwt?.enabled === true || getServerCookie(server, sessionJWTCookieName) !== null) {
    server.sessionCookies.set(sessionJWTCookieName, "")
  }
}

export function isEndedSession(server: Server, sessionId: string): boolean {
  return getServerCookie(server, endedSessionCookiePrefix + encodeId(sessionId)) !== null
}

export function endDeviceSessions(server: Server, sessionIds: string[]): void {
  const extendedSessionId = getSessionId(server.extendedSessionToken)

  // It was extended before it was ended from elsewhere.
  if (extendedSessionId !== null && sessionIds.includes(extendedSessionId)) {
    server.extendedSessionToken = null
  }

  for (const sessionId of sessionIds) {
    server.sessionCookies.set(deviceSessionTokenCookiePrefix + encodeId(sessionId), "")
  }

  setEndedSessions(server, sessionIds)
}

export function endActiveSessionCookies(server: Server): void {
  const sessionId = getSessionId(getRequestSessionToken(server))
  server.sessionCookies.set(sessionTokenCookieNames.sessionToken, "")
  endCookie(server, temporarySessionTokenCookieName)
  endSessionJWT(server)

  if (server.accountSwitching) {
    server.sessionCookies.set(renewedSessionTokenCookieName, "")
  }

  if (sessionId !== null) {
    const endSessions = server.accountSwitching ? endDeviceSessions : setEndedSessions
    endSessions(server, [sessionId])
  }
}

export async function setSessionTokenCookies(
  server: ActionServer,
  headers: Headers,
  sessionTokens: Partial<Record<SessionTokenKey, string>>
): Promise<void> {
  const { sessionToken, ...otherSessionTokens } = server.rememberMe
    ? sessionTokens
    : createTemporarySessionTokens(sessionTokens)

  if (sessionToken === "") {
    endActiveSessionCookies(server)
  } else if (sessionToken !== undefined && server.accountSwitching) {
    await activateDeviceSession(server, sessionToken)
  } else if (sessionToken !== undefined) {
    setActiveSessionCookies(server, sessionToken)
    await deleteReplacedSession(server, sessionToken)
  }

  const cookies = new Map([...getExtendedSessionCookies(server), ...server.sessionCookies])

  for (const [key, sessionToken] of Object.entries(otherSessionTokens)) {
    cookies.set(sessionTokenCookieNames[key as SessionTokenKey], sessionToken)
  }

  for (const [name, value] of cookies) {
    headers.append("Set-Cookie", serializeCookie(server, name, value))
  }
}

function createTemporarySessionTokens(
  sessionTokens: Partial<Record<SessionTokenKey, string>>
): Partial<Record<SessionTokenKey, string>> {
  return Object.fromEntries(
    Object.entries(sessionTokens).map(([key, sessionToken]) => [
      key,
      sessionToken === "" ? "" : createTemporarySessionToken(sessionToken)
    ])
  )
}

// The actions that cancel a change with an identity check. While passwords are the only method, the
// endpoint refuses the ones that need another method before they get here.
const verifyingActionCancellations: ReadonlySet<ActionName> = new Set(
  (Object.keys(verifyingActionSessionTokenKeys) as VerifyingAction[]).map(
    (verifyingAction) => `cancel_${verifyingAction}` as const
  )
)

export function getActionSessionTokens(
  server: Server,
  actionName: ActionName,
  sentSessionTokenKeys: readonly SessionTokenKey[],
  result: ActionResult
): Partial<Record<SessionTokenKey, string>> {
  const sessionTokens: Partial<Record<SessionTokenKey, string>> = {}

  for (const key of getEndedSessionTokenKeys(actionName, sentSessionTokenKeys, result)) {
    sessionTokens[key] = ""
  }

  // The user may have switched since this request was sent, so the active session stays. The one in the
  // request has ended, and its JWT with it.
  if (server.accountSwitching && "errorCode" in result && sessionTokens.sessionToken === "") {
    const sessionId = getSessionId(getRequestSessionToken(server))
    delete sessionTokens.sessionToken

    if (sessionId !== null) {
      endDeviceSessions(server, [sessionId])
    }
  }

  // Nothing else can use this cookie while passwords are the only method.
  if (
    !server.identityVerification &&
    "values" in result &&
    verifyingActionCancellations.has(actionName)
  ) {
    sessionTokens.identityVerificationSessionToken = ""
  }

  if ("values" in result) {
    for (const [key, value] of Object.entries(result.values)) {
      if (isSessionTokenKey(key)) {
        sessionTokens[key] = value as string
      }
    }
  } else if (result.twoFactorVerificationSessionToken !== undefined) {
    sessionTokens.twoFactorVerificationSessionToken = result.twoFactorVerificationSessionToken
  }

  return sessionTokens
}

export async function renewSessionTokenCookie(server: Server): Promise<void> {
  try {
    for (const [name, value] of getExtendedSessionCookies(server)) {
      await server.setCookie?.(
        getCookieName(server, name),
        value,
        createCookieOptions(server, name, value)
      )
    }
  } catch {
    // Some frameworks can't set cookies while rendering. The session is extended, so this cookie is only
    // sent again by a request that extends it again, once updateAge has passed.
  }
}

// Returns the cookies that setCookie isn't there to set.
export async function sendSessionTokenCookies(
  server: Server,
  sessionTokens: Partial<Record<SessionTokenKey, string>>
): Promise<Headers> {
  return await sendCookies(server, [
    // With setCookie, validateRequestSessionToken has already renewed this one.
    ...(server.setCookie === null ? getExtendedSessionCookies(server) : []),
    ...Object.entries(sessionTokens).map(
      ([key, sessionToken]) =>
        [sessionTokenCookieNames[key as SessionTokenKey], sessionToken] as const
    )
  ])
}

// The same for any other cookies.
export async function sendCookies(
  server: Server,
  cookies: Iterable<readonly [name: string, value: string]>
): Promise<Headers> {
  const headers = new Headers()

  for (const [name, value] of cookies) {
    if (server.setCookie === null) {
      headers.append("Set-Cookie", serializeCookie(server, name, value))
    } else {
      await server.setCookie(
        getCookieName(server, name),
        value,
        createCookieOptions(server, name, value)
      )
    }
  }

  return headers
}

export function isSessionTokenKey(key: string): key is SessionTokenKey {
  return Object.hasOwn(sessionTokenCookieNames, key)
}

function getEndedSessionTokenKeys(
  actionName: ActionName,
  sentSessionTokenKeys: readonly SessionTokenKey[],
  result: ActionResult
): readonly SessionTokenKey[] {
  if ("values" in result) {
    // Signing out of another account keeps the active one, so it doesn't ask for its token.
    return actionRules[actionName].ends.success.filter(
      (key) => key !== "sessionToken" || sentSessionTokenKeys.includes(key)
    )
  }

  if (result.errorCode === "invalid_session_token") {
    return sentSessionTokenKeys
  }

  if (
    result.errorCode === "session_mismatch" ||
    /^invalid_\w+_session_token$/.test(result.errorCode)
  ) {
    return sentSessionTokenKeys.filter((key) => key !== "sessionToken")
  }

  const endedByError: Partial<Record<string, readonly SessionTokenKey[]>> =
    actionRules[actionName].ends.error ?? {}

  return endedByError[result.errorCode] ?? []
}

export function serializeCookie(server: Server, name: string, value: string): string {
  const options = createCookieOptions(server, name, value)
  const maxAge = isTemporarySessionToken(value) ? "" : `; Max-Age=${options.maxAge}`
  const domain = options.domain === undefined ? "" : `; Domain=${options.domain}`
  const secure = options.secure ? "; Secure" : ""

  return `${getCookieName(server, name)}=${value}${maxAge}; HttpOnly; SameSite=Lax; Path=/${domain}${secure}`
}

function getCookieMaxAge({ jwt, session }: Server, name: string, value: string): number {
  if (value === "") {
    return 0
  }

  if (name.startsWith(rememberedDeviceTokenCookiePrefix)) {
    return rememberedDeviceDurationSeconds
  }

  if (name.startsWith(passkeySigninAttemptTokenCookiePrefix)) {
    return verificationDurationSeconds
  }

  // As long as its last JWT, and a minute more for a request that was running when it ended.
  if (name.startsWith(endedSessionCookiePrefix)) {
    return Math.min(jwt!.durationSeconds, session.updateAge) + 60
  }

  return name === sessionTokenCookieNames.sessionToken ||
    name.startsWith(deviceSessionTokenCookiePrefix)
    ? sessionTokenCookieMaxAge
    : pendingSessionTokenCookieMaxAge
}

export function createCookieOptions(server: Server, name: string, value: string): CookieOptions {
  return {
    maxAge: getCookieMaxAge(server, name, value),
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    domain: server.cookieDomain ?? undefined,
    secure: server.https()
  }
}
