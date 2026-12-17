/**
 * Refresh this many milliseconds before the token actually expires.
 *
 * Fixed rather than configurable: longer just refreshes more often for no
 * benefit, and shorter reintroduces the bug the buffer exists to prevent — a
 * token that passes the check, then expires while the request carrying it is
 * still in flight.
 */
export const REFRESH_AHEAD_MS = 60_000
