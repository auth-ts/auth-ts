import type { AuthConfig } from "../core/auth-config"
import type { AuthInternals } from "../core/auth-internals"
import { randomBytesBase64url } from "../lib/generate-random"
import { readCookie, requestCookies } from "../lib/parse-cookies"
import { parseDuration } from "../lib/parse-duration"
import {
  acceptedCookieNames,
  clearCookie,
  clearHintCookie,
  serializeCookie,
  serializeHintCookie
} from "../lib/serialize-cookie"
import { HINT_COOKIE_NAME, hintedUser } from "../shared/hint-cookie"

/**
 * The cookie one user's refresh token lives in.
 *
 * One cookie per user rather than a list packed into one: the browser cannot
 * read any of them, so the alternative is a parked-token array with its own
 * park, prune, promote, and demote helpers — and a hard ceiling, since a single
 * cookie stops at 4096 bytes. Separate cookies share no such budget.
 */
export function refreshCookieName(config: AuthConfig, userId: string) {
  return `${config.cookie.name}.${encodeSegment(userId)}`
}

/**
 * Percent-encodes a user id for use inside a cookie name.
 *
 * A cookie name is a token, so a `;` or `=` in it ends the name and starts an
 * attribute. Ids core generates cannot contain either, but `generateId` is the
 * consumer's, and `encodeURIComponent` alone still leaves `()` — separators.
 */
function encodeSegment(userId: string) {
  return encodeURIComponent(userId).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

/** Reverses {@link encodeSegment}, leaving a name it cannot decode as it is. */
function decodeSegment(segment: string) {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * Every refresh token this browser presented, by the user it belongs to.
 *
 * Read under the `__Host-` name, and under the plain one only where the server
 * writes plain names. A plain cookie anywhere else was planted by a sibling
 * subdomain, which is the login fixation the prefix exists to stop.
 */
export function readRefreshCookies(internals: AuthInternals, headers: Headers) {
  const tokens = new Map<string, string>()

  for (const expected of acceptedCookieNames(
    `${internals.config.cookie.name}.`,
    internals.secureCookies,
    internals.config.cookie.path
  )) {
    for (const [name, value] of requestCookies(headers)) {
      if (!name.startsWith(expected) || !value) continue
      const userId = decodeSegment(name.slice(expected.length))
      if (userId) tokens.set(userId, value)
    }
  }

  return tokens
}

/**
 * The domain the hint cookie is scoped to, or `undefined` for host-only.
 *
 * Configuration, not derivation. Working it out from the request means guessing
 * where the registrable domain ends, and a guess that lands on a public suffix
 * — `vercel.app`, `github.io` — is refused by the browser rather than here, so
 * the hint silently never arrives. A stated domain is either right or visibly
 * wrong.
 */
function hintCookieDomain(internals: AuthInternals) {
  return internals.config.cookie.hintDomain
}

// Refreshes renew neither cookie
function cookieMaxAge({ session }: AuthConfig) {
  return parseDuration(session.ttl) > parseDuration("400d")
    ? session.ttl
    : "400d"
}

/** Names the active user, freshly stamped. */
export function activeHint(internals: AuthInternals, userId: string) {
  return serializeHintCookie({
    value: `${userId}.${randomBytesBase64url(6)}`,
    maxAge: cookieMaxAge(internals.config),
    secure: internals.secureCookies,
    domain: hintCookieDomain(internals)
  })
}

/** Makes one user the browser's active account. */
export function refreshCookies(
  internals: AuthInternals,
  { rawToken, userId }: { rawToken: string; userId: string }
) {
  const { config } = internals

  return [
    serializeCookie({
      name: refreshCookieName(config, userId),
      value: rawToken,
      path: config.cookie.path,
      maxAge: cookieMaxAge(config),
      secure: internals.secureCookies
    }),
    activeHint(internals, userId)
  ]
}

/**
 * The `Set-Cookie` values that retire the named users' sessions, or every one
 * of them.
 *
 * `userIds` retires those alone and points the hint at whoever is left,
 * because signing one user out of a shared browser must not sign out the rest.
 * A hint that already names a survivor is not written again.
 * Omitting it retires everything this browser presented, which is only correct
 * where the caller has established that none of it resolves to a live session.
 *
 * With `cookie.hintDomain` set the hint is written `out` rather than cleared. A
 * cross-subdomain deployment cannot tell a hint that was never delivered from
 * one that says no, so it treats a missing hint as "ask" — and only an explicit
 * `out` buys the silence this exists for.
 */
export function clearedRefreshCookies(
  internals: AuthInternals,
  { headers, userIds }: { headers?: Headers; userIds?: readonly string[] }
) {
  const { config } = internals
  const secure = internals.secureCookies
  const domain = hintCookieDomain(internals)

  const presented = headers
    ? readRefreshCookies(internals, headers)
    : new Map<string, string>()
  const retiring = userIds ?? [...presented.keys()]
  const cookies = retiring.map((id) =>
    clearCookie(refreshCookieName(config, id), config.cookie.path, secure)
  )

  const remaining = [...presented.keys()].filter((id) => !retiring.includes(id))
  const hinted = hintedUser(headers && readCookie(headers, HINT_COOKIE_NAME))
  // An active survivor keeps the hint
  if (hinted !== undefined && remaining.includes(hinted)) return cookies

  const [survivor] = remaining
  cookies.push(
    survivor !== undefined
      ? activeHint(internals, survivor)
      : domain
        ? serializeHintCookie({
            value: "out",
            maxAge: config.session.ttl,
            secure,
            domain
          })
        : clearHintCookie({ secure })
  )

  return cookies
}
