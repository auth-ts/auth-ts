import type { AuthIdentity } from "../../../core/auth-database"
import type { AuthInternals } from "../../../core/auth-internals"
import {
  AuthApiError,
  notFound,
  unauthenticated
} from "../../../http/auth-api-error"
import { defineEndpoint } from "../../../http/define-endpoint"
import { decrypt } from "../../../lib/encrypt"
import { stampAfter, unchangedSince } from "../../../lib/row-stamp"
import { selectOne } from "../../../lib/select-one"
import { encryptTokens } from "../../../oauth/link-identity"
import { getProvider } from "../../../oauth/providers/get-provider"
import type { ProviderTokens } from "../../../oauth/providers/oauth-provider"
import { PROVIDER_DEADLINE_MS } from "../../../oauth/providers/provider-response"
import type { EndpointDocs } from "../../../openapi/endpoint-docs"
import type { CallerInput } from "../../../session/authenticate"
import { authenticate } from "../../../session/authenticate"
import { sessionAge } from "../../../session/session-token"

/**
 * How much of an access token's remaining life is treated as already spent.
 *
 * A token that expires in ten seconds is no use to a caller who still has to
 * make a request with it, so it is refreshed early rather than handed over to
 * fail somewhere the failure is harder to read.
 */
const EXPIRY_SKEW_MS = 60_000

/** Input for reading a live provider access token. */
export interface GetProviderTokenInput extends CallerInput {
  /** The identity's own id, from your `identities` table. */
  id: string
}

/** A live provider access token, and what is known about it. */
export interface ProviderTokenResult {
  token: string
  /** When it expires, or `null` for a provider whose tokens do not. */
  expiresAt: Date | null
  /** The scopes actually granted, space-delimited. */
  scope: string | null
}

/** How `GET /identities/$id/token` appears in the OpenAPI document. */
export const getProviderTokenDocs: EndpointDocs<GetProviderTokenInput, "id"> = {
  description:
    "Refreshes the token if needed. Reconnect the provider if it answers providerReconnectRequired.",
  tag: "Identities",
  auth: "bearer",
  params: { id: "The identity's id, from your `identities` table." },
  responses: {
    200: { description: "A live access token.", schema: "ProviderToken" },
    401: "Unauthenticated",
    403: {
      description: "providerReconnectRequired: the grant is gone; reconnect.",
      schema: "AuthError"
    },
    404: "NotFound"
  }
}

/**
 * Get an access token for a provider.
 *
 * This is what makes a connection worth keeping: the application calls Google
 * or GitHub as the user, for as long as the grant lives, without sending them
 * back through a consent screen. The durable half of the grant never leaves the
 * server — only the access token does, which is the same posture as the
 * library's own.
 *
 * Where a provider issues tokens that never expire — a GitHub OAuth App does —
 * what this returns is durable rather than short-lived, and nothing the library
 * revokes can reach it afterwards. So this is the one endpoint that confirms
 * the session is still live instead of trusting the access token alone: signing
 * out has to cut off the credential that outlasts signing out.
 *
 * @throws {AuthApiError} `unauthenticated` when the session the token names is
 * gone, `notFound` when the caller has no such identity, and
 * `providerReconnectRequired` when the grant cannot produce a token any more.
 */
export const getProviderToken = defineEndpoint({
  method: "GET",
  path: "/identities/$id/token",
  parse: ({ request, params }): GetProviderTokenInput => ({
    id: params.id ?? "",
    headers: request.headers
  }),
  run: async (internals, input: GetProviderTokenInput) => {
    const caller = await authenticate(internals, input)

    // Provider tokens can outlive this session
    const [session, identity] = await Promise.all([
      selectOne(internals, "sessions", {
        id: { eq: caller.sessionId },
        ...sessionAge(internals).live
      }),
      selectOne(internals, "identities", {
        id: { eq: input.id },
        userId: { eq: caller.userId }
      })
    ])
    if (!session) throw unauthenticated()
    if (!identity || identity.provider === "password") throw notFound()

    return {
      data:
        (await storedToken(internals, identity)) ??
        (await refreshProviderToken(internals, identity))
    }
  }
})

/**
 * The stored access token, when it is still worth using.
 *
 * A missing expiry means the provider issues tokens that do not expire — a
 * GitHub OAuth App does — so the absence is "good indefinitely", not "unknown".
 */
async function storedToken(
  internals: AuthInternals,
  identity: AuthIdentity
): Promise<ProviderTokenResult | null> {
  if (!identity.accessToken) return null

  const expiry = identity.accessTokenExpiresAt
  if (expiry && expiry.getTime() <= Date.now() + EXPIRY_SKEW_MS) return null

  return {
    token: await decrypt(await internals.encryptionKey(), identity.accessToken),
    expiresAt: expiry ?? null,
    scope: identity.scope ?? null
  }
}

/** Trades the stored refresh token for a fresh grant, and records what comes back. */
async function refreshProviderToken(
  internals: AuthInternals,
  identity: AuthIdentity
): Promise<ProviderTokenResult> {
  const configured = getProvider(internals.config.providers, identity.provider)

  if (
    !configured?.provider.refreshAccessToken ||
    !identity.refreshToken ||
    (identity.refreshTokenExpiresAt &&
      identity.refreshTokenExpiresAt.getTime() <= Date.now())
  ) {
    throw new AuthApiError("providerReconnectRequired")
  }

  const refreshToken = await decrypt(
    await internals.encryptionKey(),
    identity.refreshToken
  )
  const id = { eq: identity.id }
  const grant = {
    id,
    updatedAt: unchangedSince(identity.updatedAt),
    refreshToken: { eq: identity.refreshToken }
  }

  let tokens: ProviderTokens
  try {
    tokens = await configured.provider.refreshAccessToken({
      credentials: configured.credentials,
      refreshToken,
      signal: AbortSignal.timeout(PROVIDER_DEADLINE_MS)
    })
  } catch (error) {
    if (
      error instanceof AuthApiError &&
      error.code === "providerReconnectRequired"
    ) {
      const cleared = await internals.db.update({
        table: "identities",
        where: grant,
        values: {
          scope: null,
          accessToken: null,
          accessTokenExpiresAt: null,
          refreshToken: null,
          refreshTokenExpiresAt: null,
          updatedAt: stampAfter(identity.updatedAt)
        }
      })
      if (cleared.length > 0) {
        internals.log.warn("provider grant is gone, cleared its tokens", {
          provider: identity.provider
        })
      } else {
        const current = await selectOne(internals, "identities", { id })
        const winner = current && (await storedToken(internals, current))
        if (winner) return winner
      }
    }
    throw error
  }

  if (!tokens.accessToken) {
    throw new AuthApiError("providerReconnectRequired")
  }

  const values = {
    ...(await encryptTokens(internals, tokens)),
    updatedAt: stampAfter(identity.updatedAt)
  }
  const written = await internals.db.update({
    table: "identities",
    where: grant,
    values
  })
  if (written.length === 0) {
    const current = await selectOne(internals, "identities", { id })
    if (!current) throw notFound()

    const winner = await storedToken(internals, current)
    if (winner) return winner

    if (!current.refreshToken) {
      // where cannot match a null token
      await internals.db.update({
        table: "identities",
        where: { id, updatedAt: unchangedSince(current.updatedAt) },
        values: {
          scope: identity.scope ?? null,
          ...values,
          updatedAt: stampAfter(current.updatedAt)
        }
      })
    }
  }

  return {
    token: tokens.accessToken,
    expiresAt: tokens.accessTokenExpiresAt ?? null,
    scope: tokens.scope ?? identity.scope ?? null
  }
}
