import type { AuthIdentity } from "../../../core/auth-database"
import type { AuthInternals } from "../../../core/auth-internals"
import {
  AuthApiError,
  notFound,
  unauthenticated
} from "../../../http/auth-api-error"
import { defineEndpoint } from "../../../http/define-endpoint"
import { readValues } from "../../../http/read-body"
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

// Tokens this close to expiry are refreshed.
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

/** OpenAPI metadata for `get_provider_access_token`. */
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
    404: "NotFound",
    502: {
      description: "providerUnavailable: the provider failed; try again.",
      schema: "AuthError"
    }
  }
}

/** Get an access token for a provider. */
export const getProviderToken = defineEndpoint({
  action: "get_provider_access_token",
  parse: ({ request, values }): GetProviderTokenInput => {
    const body = readValues<Partial<GetProviderTokenInput>>(values, ["id"])

    return { id: String(body.id ?? ""), headers: request.headers }
  },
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

// A missing expiry means it never expires.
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
    throw new AuthApiError("provider_reconnect_required")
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
    if (!(error instanceof AuthApiError)) {
      throw new AuthApiError("provider_unavailable")
    }
    if (error.errorCode === "provider_reconnect_required") {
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
    throw new AuthApiError("provider_unavailable")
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
