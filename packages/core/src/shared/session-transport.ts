/** Selects credential delivery, never authentication authority. */
export const SESSION_TRANSPORT_HEADER = "X-Auth-Transport"

/** Native session credentials for `GET /users`. */
export const SESSIONS_HEADER = "X-Auth-Sessions"

/** Explicit bearer transport excludes ambient cookies. */
export function isBearerTransport(headers?: Headers) {
  return headers?.get(SESSION_TRANSPORT_HEADER) === "bearer"
}

/** Most credentials one `SESSIONS_HEADER` carries. */
export const MAX_SESSIONS = 50

/** Most refresh cookies one request reads. */
export const MAX_REFRESH_COOKIES = 64

/** Longest `SESSIONS_HEADER` value, in characters. */
export const MAX_SESSIONS_LENGTH = 8192

/** Longest session id, generated or stored. */
export const MAX_SESSION_ID_LENGTH = 128

/** Splits `id.secret`, decoding the id. */
export function splitSessionToken(token: string) {
  // Base64 has no dot; ids may.
  const separator = token.lastIndexOf(".")
  if (separator < 1) return null
  try {
    return {
      id: decodeURIComponent(token.slice(0, separator)),
      secret: token.slice(separator + 1)
    }
  } catch {
    return null
  }
}
