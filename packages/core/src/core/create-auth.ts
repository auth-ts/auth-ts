import { notFound } from "../http/auth-api-error"
import { AuthConfigError } from "../http/auth-config-error"
import { fullBuckets } from "../http/check-rate-limit"
import type { AuthHandler } from "../http/create-handler"
import { createHandler } from "../http/create-handler"
import type { AnyEndpoint, EndpointDefinition } from "../http/define-endpoint"
import { requirementMet } from "../http/endpoint-requirement"
import { decodeToken } from "../jwt/decode-token"
import type { SignTokenClaims } from "../jwt/sign-token"
import { signToken } from "../jwt/sign-token"
import type { TokenClaims } from "../jwt/verify-token"
import { verifyToken } from "../jwt/verify-token"
import { decrypt } from "../lib/encrypt"
import { selectOne } from "../lib/select-one"
import type { CallerInput } from "../session/authenticate"
import type { ResolvedSession } from "../session/resolve-session"
import { resolveTokenSession } from "../session/resolve-session"
import {
  readActiveCookie,
  readRefreshCookies
} from "../session/session-cookies"
import { sessionAge } from "../session/session-token"
import { isBearerTransport } from "../shared/session-transport"
import { expiredFlows } from "../verification-code/flow"
import type { AuthConfig } from "./auth-config"
import { resolveAuthConfig } from "./auth-config"
import type { AdditionalFieldsSchema, AuthUser } from "./auth-database"
import type { AuthInternals } from "./auth-internals"
import { createAuthInternals, scopeToRequest } from "./auth-internals"
import type { AuthOptions } from "./auth-options"
import type { EndpointRegistry } from "./endpoint-registry"
import { endpointRegistry } from "./endpoint-registry"

/** Puts declared user fields back on `T`. */
export type WithUserFields<
  T,
  S extends AdditionalFieldsSchema
> = T extends AuthUser
  ? AuthUser<S>
  : T extends ReadonlyArray<infer Item>
    ? WithUserFields<Item, S>[]
    : T extends Date | ((...args: never[]) => unknown)
      ? T
      : T extends object
        ? { [K in keyof T]: WithUserFields<T[K], S> }
        : T

type EndpointCallable<Endpoint, S extends AdditionalFieldsSchema> =
  Endpoint extends EndpointDefinition<infer Input, infer Data>
    ? (input: Input) => Promise<WithUserFields<Data, S>>
    : never

/** Every endpoint as a directly callable function. */
export type AuthCallables<
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
> = {
  [Name in keyof EndpointRegistry]: EndpointCallable<EndpointRegistry[Name], S>
}

/** The configured server. `S` is the declared additional fields; see {@link AuthOptions}. */
export interface Auth<S extends AdditionalFieldsSchema = AdditionalFieldsSchema>
  extends AuthCallables<S> {
  /** The options after defaults and validation. */
  config: AuthConfig
  /** The catch-all handler to mount at `<basePath>/*`. */
  handler: AuthHandler
  /** Verifies a token locally, with no database or network call. */
  verifyToken: (token: string) => Promise<TokenClaims | null>
  /**
   * Verifies a token and checks its session still exists. Two database reads.
   * @remarks `({ headers?, token? }) => Promise<{ session, user } | null>`
   */
  verifySession: (
    input: CallerInput
  ) => Promise<WithUserFields<ResolvedSession, S> | null>
  /** Signs any claims with your key. Never expose it through a route. */
  signToken: (claims?: SignTokenClaims) => Promise<string>
  /** Reads a token's claims without verifying it. Never authorize with it. */
  decodeToken: typeof decodeToken
  /** One connected account's provider refresh token, for background jobs. */
  getProviderRefreshToken: (identityId: string) => Promise<string | null>
  /** Deletes expired rows and full memory rate limit buckets. */
  cleanup: () => Promise<void>
}

/**
 * Creates the auth server. Synchronous and does no I/O, so it is cheap to create one per tenant.
 * Each action is a callable and an action of `handler`.
 *
 * @throws {AuthConfigError} When the configuration is incomplete or contradictory.
 */
export function createAuth<
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
>(options: AuthOptions<S>): Auth<S> {
  const resolved = resolveAuthConfig(options)
  const internals = createAuthInternals(resolved)
  const callables = {} as Record<string, (input: unknown) => Promise<unknown>>

  for (const [name, endpoint] of Object.entries(endpointRegistry) as Array<
    [string, AnyEndpoint]
  >) {
    callables[name] = async (input: unknown) => {
      if (endpoint.requires && !requirementMet(resolved, endpoint.requires)) {
        throw notFound()
      }
      const caller = input as
        | (CallerInput & { requestURL?: string })
        | undefined
      const scoped = scopeToRequest(
        internals,
        caller?.headers,
        caller?.requestURL
      )
      // Throws instead of a silent SSR `null`.
      if (name === "getToken" && !isBearerTransport(caller?.headers)) {
        await assertCookieReachable(resolved, caller?.headers, scoped)
      }

      const result = await endpoint.run(scoped, input as never)
      return result.data
    }
  }

  return {
    ...(callables as unknown as AuthCallables<S>),
    config: resolved,
    handler: createHandler(
      internals,
      endpointRegistry as Record<string, AnyEndpoint>
    ),
    verifyToken: async (token) => {
      const { verificationKeys } = await internals.keys()

      return verifyToken(
        {
          keys: verificationKeys,
          algorithm: resolved.jwt.alg,
          ...(resolved.issuer ? { issuer: resolved.issuer } : {}),
          ...(resolved.jwt.audience ? { audience: resolved.jwt.audience } : {})
        },
        token
      )
    },
    verifySession: async (input) =>
      (await resolveTokenSession(internals, input)) as WithUserFields<
        ResolvedSession,
        S
      > | null,
    signToken: async (claims = {}) => {
      const { signingKey, kid } = await internals.keys()

      return signToken(
        {
          signingKey,
          algorithm: resolved.jwt.alg,
          kid,
          ttl: resolved.jwt.ttl,
          // Claim functions need user and session.
          claims:
            typeof resolved.jwt.claims === "function"
              ? {}
              : resolved.jwt.claims,
          ...(resolved.issuer ? { issuer: resolved.issuer } : {}),
          ...(resolved.jwt.audience ? { audience: resolved.jwt.audience } : {})
        },
        claims
      )
    },
    decodeToken,
    getProviderRefreshToken: async (identityId) => {
      const identity = await selectOne(internals, "identities", {
        id: { eq: identityId }
      })

      return identity?.refreshToken
        ? decrypt(await internals.encryptionKey(), identity.refreshToken)
        : null
    },
    cleanup: async () => {
      try {
        await internals.db.delete({
          table: "sessions",
          where: sessionAge(internals).stale
        })
        await internals.db.delete({
          table: "verifications",
          where: expiredFlows()
        })
        if (
          resolved.rateLimit.storage === "database" &&
          !resolved.rateLimit.customStorage
        ) {
          await internals.db.delete({
            table: "rateLimits",
            where: fullBuckets(internals)
          })
        }
      } finally {
        internals.rateLimits.prune()
      }
    }
  }
}

async function assertCookieReachable(
  resolved: AuthConfig,
  headers: Headers | undefined,
  internals: AuthInternals
) {
  if (resolved.cookie.path === "/") return
  if (
    headers &&
    (readActiveCookie(internals, headers) ||
      (await readRefreshCookies(internals, headers)).length > 0)
  )
    return
  throw new AuthConfigError(
    `No auth cookie on this request, and cookie.path is "${resolved.cookie.path}" rather than "/". ` +
      'Server-side rendering only receives the refresh cookie when cookie.path is "/".'
  )
}
