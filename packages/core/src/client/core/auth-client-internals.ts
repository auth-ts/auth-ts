import type { PasskeySignInAttempt } from "../../endpoints/sign-in/passkey"
import type { TokenResult } from "../../endpoints/token"
import type { FlowTokens } from "../../verification-code/flow"
import { AuthError } from "../lib/auth-error"
import { decodeToken } from "../lib/decode-token"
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

/** Shared state behind every client method. */
export interface AuthClientInternals {
  config: AuthClientConfig
  tokenStore: TokenStore
  fetchJson: FetchJson
  // Late-bound: the refresh itself needs `fetchJson`.
  requireToken: () => Promise<string>
  sessionStore: SessionStore | undefined
  exchangeSession: (token: string) => Promise<TokenResult | null>
  revokeReplaced: () => Promise<Array<{ userId: string; error: unknown }>>
  superseded: Array<{ userId: string; token: string }>
  revokeSuperseded: () => Promise<void>
  flowTokens: FlowTokens
  // Sign-out, switch and deletion replace it
  accountChange: Promise<unknown>
  passkeySignIn?: PasskeySignInAttempt & { createdAt: number }
  passkeySignInStart?: Promise<PasskeySignInAttempt>
  passkeySignInCall?: AbortController
  passkeyVerificationChallenge?: string
  webauthnRequest?: AbortController
  log: LeveledLogger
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
    superseded: [],
    revokeSuperseded: async () => {
      if (!internals.superseded.length) return
      for (const signIn of internals.superseded) {
        try {
          await fetchJson({
            method: "POST",
            path: "/sign-out",
            body: { userId: signIn.userId },
            bearer: signIn.token
          })
        } catch (error) {
          if (!(error instanceof AuthError && error.code === "unauthenticated"))
            throw error
        }
        internals.superseded = internals.superseded.filter(
          (held) => held !== signIn
        )
      }
      // The sign-out may have hinted another user
      const held = tokenStore.get()
      const userId = held && decodeToken(held.token)?.claims.sub
      if (userId)
        await fetchJson({
          method: "POST",
          path: "/users/switch",
          body: { userId },
          bearer: held.token
        }).catch(() => {
          log.warn("The active user could not be restored")
        })
    },
    flowTokens: {},
    accountChange: Promise.resolve(),
    log,
    locale: config.locale
  }

  return internals
}
