import type { Duration } from "./parse-duration"
import { parseDurationSeconds } from "./parse-duration"

/**
 * The cookie attributes this library controls.
 *
 * Only `name`, `value`, `path`, and lifetime are caller-supplied. `HttpOnly`,
 * `Secure`, and `SameSite=Lax` are not configurable: every cookie built here
 * carries a session credential, and making those optional would turn a typo
 * into an XSS or CSRF exposure. There is no `Domain` option either — these
 * cookies stay host-only so the token is never broadcast to sibling subdomains.
 */
export interface CookieAttributes {
  /** Cookie name, e.g. `"auth-ts.refresh"`; see {@link hostPrefixed} for what the browser stores. */
  name: string
  /** Raw cookie value; percent-encoded on the way out. */
  value: string
  /** `Path` attribute — the auth mount by default. */
  path: string
  /** Lifetime as a duration; omit for a session cookie. */
  maxAge?: Duration
  /** False only on plain-HTTP localhost. */
  secure?: boolean
}

/**
 * The name a cookie is set under: `__Host-` prefixed wherever the browser
 * allows it.
 *
 * A browser accepts a `__Host-` cookie only when it is `Secure`, `Path=/` and
 * carries no `Domain`, and then only from the host itself — so a compromised
 * sibling subdomain cannot plant one, which is what would otherwise sign a
 * visitor with no session into an attacker's account. The prefix is dropped
 * where the browser would refuse the cookie outright: plain-HTTP localhost,
 * and a `cookie.path` narrowed to the mount. Readers accept both names.
 */
export function hostPrefixed(name: string, secure: boolean, path: string) {
  return secure && path === "/" ? `__Host-${name}` : name
}

/** Accepted names for a cookie, strongest last. */
export function acceptedCookieNames(
  name: string,
  secure: boolean,
  path: string
) {
  const hosted = `__Host-${name}`
  return secure && path === "/" ? [hosted] : [name, hosted]
}

function serializeAttributes(
  path: string,
  secure: boolean,
  maxAgeSeconds?: number
) {
  const attributes = [`Path=${path}`, "HttpOnly", "SameSite=Lax"]
  if (secure) attributes.push("Secure")
  if (maxAgeSeconds !== undefined) attributes.push(`Max-Age=${maxAgeSeconds}`)
  return attributes.join("; ")
}

/** Builds a `Set-Cookie` value with this library's fixed security attributes. */
export function serializeCookie(cookie: CookieAttributes) {
  const maxAgeSeconds =
    cookie.maxAge === undefined
      ? undefined
      : parseDurationSeconds(cookie.maxAge)
  const encodedValue = encodeURIComponent(cookie.value)
  const secure = cookie.secure ?? true
  const attributes = serializeAttributes(cookie.path, secure, maxAgeSeconds)

  return `${hostPrefixed(cookie.name, secure, cookie.path)}=${encodedValue}; ${attributes}`
}

/**
 * Builds a `Set-Cookie` value that deletes a cookie.
 *
 * The path must match the one it was set with, or the browser keeps the original
 * and the user stays signed in after clicking sign out.
 */
export function clearCookie(name: string, path: string, secure = true) {
  return `${hostPrefixed(name, secure, path)}=; ${serializeAttributes(path, secure, 0)}`
}

/** `Secure` unless the URL is plain-HTTP localhost. */
export function shouldUseSecureCookies(url?: string) {
  if (!url) return true

  const { protocol, hostname } = new URL(url)
  if (protocol === "https:") return true

  return (
    hostname !== "localhost" &&
    hostname !== "127.0.0.1" &&
    hostname !== "[::1]" &&
    hostname !== "::1"
  )
}
