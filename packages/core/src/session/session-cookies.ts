import type { AuthConfig } from "../core/auth-config"
import type { AuthInternals } from "../core/auth-internals"
import { readCookie, requestCookies } from "../lib/parse-cookies"
import { parseDurationSeconds } from "../lib/parse-duration"
import {
  acceptedCookieNames,
  clearCookie,
  serializeCookie
} from "../lib/serialize-cookie"
import {
  MAX_REFRESH_COOKIES,
  splitSessionToken
} from "../shared/session-transport"
import { newestSessions, presentedSessions } from "./presented-sessions"
import { findSession, parseSessionToken } from "./session-token"

/** A refresh cookie; its name only selects. */
export interface RefreshCookie {
  userId: string
  sessionId: string
  token: string
  ownCookieMissing?: true
}

/** One session's refresh cookie name. */
export function refreshCookieName(
  config: AuthConfig,
  { userId, sessionId }: Pick<RefreshCookie, "userId" | "sessionId">
) {
  return `${config.cookie.name}.${encodeSegment(userId)}.${encodeSegment(sessionId)}`
}

// Ids are free-form; names split at dots
function encodeSegment(id: string) {
  return encodeURIComponent(id).replace(
    /[.!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

function decodeSegment(segment: string) {
  try {
    return decodeURIComponent(segment)
  } catch {
    return ""
  }
}

/** The active cookie, if it holds a session token. */
export function readActiveCookie(internals: AuthInternals, headers: Headers) {
  let token: string | undefined
  for (const name of acceptedCookieNames(
    internals.config.cookie.name,
    internals.secureCookies,
    internals.config.cookie.path
  ))
    token = readCookie(headers, name) ?? token
  const sessionId = token && splitSessionToken(token)?.id

  return token && sessionId ? { sessionId, token } : undefined
}

/** Up to `limit` agreeing cookies, the active one first. */
export async function readRefreshCookies(
  internals: AuthInternals,
  headers: Headers,
  limit = MAX_REFRESH_COOKIES
) {
  const cookies = new Map<string, RefreshCookie>()

  // A plain name beside `__Host-` is planted
  for (const expected of acceptedCookieNames(
    `${internals.config.cookie.name}.`,
    internals.secureCookies,
    internals.config.cookie.path
  )) {
    for (const [name, token] of requestCookies(headers)) {
      if (!name.startsWith(expected)) continue
      const selector = name.slice(expected.length)
      const [userId = "", sessionId = "", ...rest] = selector
        .split(".")
        .map(decodeSegment)
      if (!userId || !sessionId || rest.length > 0) continue
      if (splitSessionToken(token)?.id !== sessionId) continue
      cookies.set(selector, { userId, sessionId, token })
    }
  }

  const active = readActiveCookie(internals, headers)
  const presented = [...cookies.values()]
  if (
    active &&
    !presented.some(({ sessionId }) => sessionId === active.sessionId)
  ) {
    const credential = await parseSessionToken(active.token)
    const session = credential && (await findSession(internals, credential))
    if (session)
      presented.push({
        ...active,
        userId: session.userId,
        ownCookieMissing: true
      })
  }
  // Each costs a store read
  return presented
    .sort(
      (first, second) =>
        Number(second.sessionId === active?.sessionId) -
        Number(first.sessionId === active?.sessionId)
    )
    .slice(0, limit)
}

function cookieMaxAge({ session }: AuthConfig) {
  return Math.max(400 * 24 * 60 * 60, parseDurationSeconds(session.ttl))
}

/** Writes one session's cookie, renewing its lifetime. */
export function refreshCookie(internals: AuthInternals, cookie: RefreshCookie) {
  return serializeCookie({
    name: refreshCookieName(internals.config, cookie),
    value: cookie.token,
    path: internals.config.cookie.path,
    maxAge: `${cookieMaxAge(internals.config)}s`,
    secure: internals.secureCookies
  })
}

/** Clears one session's cookie, no other. */
export function clearRefreshCookie(
  internals: AuthInternals,
  cookie: Pick<RefreshCookie, "userId" | "sessionId">
) {
  return clearCookie(
    refreshCookieName(internals.config, cookie),
    internals.config.cookie.path,
    internals.secureCookies
  )
}

/** Writes the active cookie; no token clears it. */
export function activeCookie(internals: AuthInternals, token?: string) {
  const { name, path } = internals.config.cookie
  return token === undefined
    ? clearCookie(name, path, internals.secureCookies)
    : serializeCookie({
        name,
        value: token,
        path,
        maxAge: `${cookieMaxAge(internals.config)}s`,
        secure: internals.secureCookies
      })
}

/** Clears the named users' or session's cookies, or everyone's; moves the active cookie. */
export async function clearedRefreshCookies(
  internals: AuthInternals,
  {
    headers,
    userIds,
    sessionId
  }: { headers: Headers; userIds?: readonly string[]; sessionId?: string }
) {
  const presented = await readRefreshCookies(
    internals,
    headers,
    Number.POSITIVE_INFINITY
  )
  const retiring = presented.filter(
    (cookie) =>
      (!userIds || userIds.includes(cookie.userId)) &&
      (!sessionId || cookie.sessionId === sessionId)
  )
  const cookies = retiring.map((cookie) =>
    clearRefreshCookie(internals, cookie)
  )
  const remaining = presented.filter((cookie) => !retiring.includes(cookie))
  const active = readActiveCookie(internals, headers)?.sessionId
  if (
    active === undefined
      ? remaining.length === 0
      : remaining.some(({ sessionId }) => sessionId === active)
  )
    return cookies

  const [next] = newestSessions(
    await presentedSessions(internals, remaining.slice(0, MAX_REFRESH_COOKIES)),
    "updatedAt"
  )

  return [...cookies, activeCookie(internals, next?.token)]
}
