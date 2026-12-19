import type { AuthConfig } from "../core/auth-config"
import type { AuthInternals } from "../core/auth-internals"
import { requestCookies } from "../lib/parse-cookies"
import { parseDurationSeconds } from "../lib/parse-duration"
import {
  acceptedCookieNames,
  clearCookie,
  serializeCookie
} from "../lib/serialize-cookie"
import {
  HINT_COOKIE_NAME,
  hintValue,
  readHints,
  winningHint
} from "../shared/hint-cookie"
import {
  MAX_REFRESH_COOKIES,
  splitSessionToken
} from "../shared/session-transport"

/** A refresh cookie; its name only selects. */
export interface RefreshCookie {
  userId: string
  sessionId: string
  token: string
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

/** Up to `limit` agreeing cookies, hinted user's first. */
export function readRefreshCookies(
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

  const hinted = winningHint(readHints(headers.get("cookie")))?.userId
  // Each costs a store read
  return [...cookies.values()]
    .sort(
      (first, second) =>
        Number(second.userId === hinted) - Number(first.userId === hinted)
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

/** Writes one hint; no value clears it. */
export function hintCookie(
  internals: AuthInternals,
  name: string,
  value?: string
) {
  // Every page must read it
  const attributes = ["Path=/", "SameSite=Lax"]
  if (internals.secureCookies) attributes.push("Secure")
  const domain = internals.config.cookie.hintDomain
  if (domain) attributes.push(`Domain=${domain}`)
  attributes.push(
    `Max-Age=${value === undefined ? 0 : cookieMaxAge(internals.config)}`
  )

  return `${name}=${value ?? ""}; ${attributes.join("; ")}`
}

/** Names the active user, newly stamped. */
export function activeHint(
  internals: AuthInternals,
  headers: Headers | undefined,
  userId?: string
) {
  const hints = readHints(headers?.get("cookie"))
  // A late response must lose to this
  const stamp = Math.min(
    Number.MAX_SAFE_INTEGER,
    Math.max(Date.now(), (hints[0]?.stamp ?? -1) + 1)
  )
  const name = `${HINT_COOKIE_NAME}.${stamp}`
  const older = new Set(hints.map((hint) => hint.name))
  older.delete(name)

  return [
    ...[...older].map((stale) => hintCookie(internals, stale)),
    hintCookie(internals, name, hintValue(userId))
  ]
}

/** Clears the named users' cookies, or everyone's. */
export function clearedRefreshCookies(
  internals: AuthInternals,
  { headers, userIds }: { headers?: Headers; userIds?: readonly string[] }
) {
  // Clearing reads no store, so no cap
  const presented = headers
    ? readRefreshCookies(internals, headers, Number.POSITIVE_INFINITY)
    : []
  const retiring = presented.filter(
    ({ userId }) => !userIds || userIds.includes(userId)
  )
  const cookies = retiring.map((cookie) =>
    clearRefreshCookie(internals, cookie)
  )

  const remaining = presented
    .filter((cookie) => !retiring.includes(cookie))
    .map(({ userId }) => userId)
  const hints = readHints(headers?.get("cookie"))
  const hinted = winningHint(hints)?.userId
  // An active survivor keeps the hint
  if (hinted !== undefined && remaining.includes(hinted)) return cookies

  const [survivor] = remaining
  // Across origins, no hint means ask
  if (survivor !== undefined || internals.config.cookie.hintDomain)
    return [...cookies, ...activeHint(internals, headers, survivor)]

  return [
    ...cookies,
    ...new Set(hints.map(({ name }) => hintCookie(internals, name)))
  ]
}
