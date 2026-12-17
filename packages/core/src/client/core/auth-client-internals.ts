import type { PasskeySignInAttempt } from "../../endpoints/sign-in/passkey"
import type { TokenResult } from "../../endpoints/token"
import type { FlowTokens } from "../../verification-code/flow"
import { AuthError } from "../lib/auth-error"
import type { FetchJson } from "../lib/fetch-json"
import { createFetchJson } from "../lib/fetch-json"
import type { LeveledLogger } from "../lib/logger"
import { createLogger } from "../lib/logger"
import type { SessionStore } from "../lib/session-storage"
import { createSessionStore } from "../lib/session-storage"
import type { AuthClientConfig } from "./auth-client-config"
import { resolveAuthClientConfig } from "./auth-client-config"
import type { AuthClientOptions } from "./auth-client-options"
import type { TokenStore } from "./token-store"
import { createTokenStore } from "./token-store"

/** The shared state every client method is built on. */
export interface AuthClientInternals {
  /** The resolved configuration — options after defaults. */
  config: AuthClientConfig
  tokenStore: TokenStore
  fetchJson: FetchJson
  /**
   * A live access token, or the server's `unauthenticated` error.
   *
   * Assigned by `createAuthClient`, which is where the refresh is built. It has
   * to be late-bound because the refresh issues a request and so needs
   * `fetchJson`, which needs this — one of the two has to be filled in after.
   */
  requireToken: () => Promise<string>
  sessionStore: SessionStore | undefined
  exchangeSession: (token: string) => Promise<TokenResult | null>
  /** Revokes overwritten sessions; returns the failures. */
  revokeReplaced: () => Promise<Array<{ userId: string; error: unknown }>>
  /** Flow tokens held under bearer transport. */
  flowTokens: FlowTokens
  /** The passkey sign-in attempt in progress. */
  passkeySignIn?: PasskeySignInAttempt & { createdAt: number }
  /** What a passkey signs to verify identity. */
  passkeyVerificationChallenge?: string
  /** The pending passkey ceremony. */
  webauthnRequest?: AbortController
  log: LeveledLogger
  /** The current locale, which `setLocale` replaces at runtime. */
  locale: string | undefined
}

/** Builds the internals. */
export function createAuthClientInternals(
  options: AuthClientOptions = {}
): AuthClientInternals {
  const config = resolveAuthClientConfig(options)
  const log = createLogger(config.logLevel, config.logger)
  const tokenStore = createTokenStore(log)
  const sessionStore = config.sessionStorage
    ? createSessionStore(config.sessionStorage, config.baseURL, config.basePath)
    : undefined

  const fetchJson = createFetchJson(
    config,
    () => internals.locale,
    () => tokenStore.get()?.token,
    () => internals.requireToken(),
    () => tokenStore.clear(),
    () => tokenStore.generation()
  )

  const internals: AuthClientInternals = {
    config,
    tokenStore,
    fetchJson,
    requireToken: () => {
      throw new Error("requireToken not wired: use createAuthClient")
    },
    sessionStore,
    exchangeSession: async (bearer) => {
      try {
        return await fetchJson({
          method: "POST",
          path: "/token",
          body: {},
          bearer
        })
      } catch (error) {
        if (error instanceof AuthError && error.code === "unauthenticated")
          return null
        throw error
      }
    },
    revokeReplaced: async () => {
      const failures: Array<{ userId: string; error: unknown }> = []
      if (!sessionStore) return failures
      for (const { userId, token } of (await sessionStore.read()).replaced) {
        try {
          const old = await internals.exchangeSession(token)
          if (old)
            await fetchJson({
              method: "POST",
              path: "/sign-out",
              body: {},
              bearer: old.token
            })
          await sessionStore.forget(token)
        } catch (error) {
          log.warn("Replaced session revocation could not complete")
          failures.push({ userId, error })
        }
      }
      return failures
    },
    flowTokens: {},
    log,
    locale: config.locale
  }

  return internals
}
