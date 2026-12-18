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

/** Longest `SESSIONS_HEADER` value, in characters. */
export const MAX_SESSIONS_LENGTH = 8192

/** Longest session id `generateId` may return. */
export const MAX_SESSION_ID_LENGTH = 256
