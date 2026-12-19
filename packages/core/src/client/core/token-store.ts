import { REFRESH_AHEAD_MS } from "../../shared/refresh-ahead"
import { decodeToken } from "../lib/decode-token"
import type { LeveledLogger } from "../lib/logger"

/** The in-memory access token and lifetime. */
export interface TokenState {
  token: string
  issuedAt: number
  expiresAt: number
  receivedAt: number
}

// Inside this window, callers await the refresh.
const REFRESH_BLOCKING_MS = 10_000

/** Holds the access token in memory. */
export interface TokenStore {
  get(): TokenState | null
  set(token: string): void
  clear(): void
  invalidate(): number
  generation(): number
  version(): number
  isExpiringSoon(): boolean
  mustRefresh(): boolean
  singleFlight<Result>(refresh: () => Promise<Result>): Promise<Result>
}

/** Keeps the access token in memory. */
export function createTokenStore(log?: LeveledLogger): TokenStore {
  let state: TokenState | null = null
  let inFlight: Promise<unknown> | null = null
  let version = 0
  let generation = 0

  return {
    get: () => state,

    version: () => version,
    generation: () => generation,

    invalidate() {
      inFlight = null
      version += 1
      return ++generation
    },

    set(token) {
      const decoded = decodeToken(token)
      if (!decoded) log?.warn("stored a token that could not be decoded")
      const claims = decoded?.claims ?? {}
      const now = Date.now()
      const issuedAt = typeof claims.iat === "number" ? claims.iat * 1000 : now
      const expiresAt = typeof claims.exp === "number" ? claims.exp * 1000 : now

      state = { token, issuedAt, expiresAt, receivedAt: now }
      version += 1
      inFlight = null
    },

    clear() {
      state = null
      version += 1
      inFlight = null
    },

    isExpiringSoon() {
      if (!state) return true

      // Elapsed, as clocks drift; less iat's rounding
      const lifetime = state.expiresAt - state.issuedAt - 1000
      const elapsed = Date.now() - state.receivedAt
      const ahead = Math.min(REFRESH_AHEAD_MS, lifetime / 2)

      return elapsed >= lifetime - ahead
    },

    mustRefresh() {
      if (!state) return true

      const lifetime = state.expiresAt - state.issuedAt - 1000
      const blocking = Math.min(REFRESH_BLOCKING_MS, lifetime / 4)

      return Date.now() - state.receivedAt >= lifetime - blocking
    },

    async singleFlight<Result>(refresh: () => Promise<Result>) {
      if (!inFlight) {
        const started = generation
        const pending: Promise<unknown> = refresh()
          .then((result) =>
            inFlight && inFlight !== pending && generation === started
              ? inFlight
              : result
          )
          .finally(() => {
            if (inFlight === pending) inFlight = null
          })
        inFlight = pending
      }

      return inFlight as Promise<Result>
    }
  }
}
