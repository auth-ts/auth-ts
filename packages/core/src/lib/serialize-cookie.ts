import type { Duration } from "./parse-duration"
import { parseDurationSeconds } from "./parse-duration"

/** Caller-set attributes; security flags are fixed. */
export interface CookieAttributes {
  name: string
  value: string
  path: string
  /** Omit for a session cookie. */
  maxAge?: Duration
  /** False only on plain-HTTP localhost. */
  secure?: boolean
}

/** `__Host-` prefixed wherever the browser allows. */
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

/** Builds a `Set-Cookie` value. */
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

/** Deletes a cookie; the path must match. */
export function clearCookie(name: string, path: string, secure = true) {
  return `${hostPrefixed(name, secure, path)}=; ${serializeAttributes(path, secure, 0)}`
}

/** `Secure` unless the URL is plain-HTTP localhost. */
export function shouldUseSecureCookies(url?: string) {
  if (!url || !URL.canParse(url)) return true

  const { protocol, hostname } = new URL(url)
  if (protocol === "https:") return true

  return (
    hostname !== "localhost" &&
    hostname !== "127.0.0.1" &&
    hostname !== "[::1]" &&
    hostname !== "::1"
  )
}
