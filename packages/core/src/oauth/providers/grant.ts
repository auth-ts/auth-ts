import type { ProviderCredentials } from "../../core/auth-options"
import { AuthApiError } from "../../http/auth-api-error"
import type { ProviderTokens } from "./oauth-provider"
import { providerRejected } from "./provider-response"

/** Baseline plus configured scopes, deduplicated. */
export function requestedScopes(
  credentials: ProviderCredentials,
  baseline: string[]
) {
  return [...new Set([...baseline, ...(credentials.scopes ?? [])])].join(" ")
}

/** Converts `expires_in` seconds to a date. */
export function expiresAt(seconds: number) {
  return new Date(Date.now() + seconds * 1000)
}

/** Token endpoint body; only GitHub sends `refresh_token_expires_in`. */
export interface TokenResponse {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  refresh_token_expires_in?: number
  scope?: string
  error?: string
}

/** Throws on non-2xx; unparseable 2xx reads empty. */
export async function readTokenResponse<
  T extends TokenResponse = TokenResponse
>(response: Response): Promise<T> {
  if (!response.ok) throw providerRejected(response)
  return (await response.json().catch(() => ({}))) as T
}

/** Only the dead-grant code clears a grant. */
export async function readRefreshResponse(
  response: Response,
  deadGrant: string
) {
  const token = (await response.json().catch(() => ({}))) as TokenResponse
  if (token.error === deadGrant) {
    throw new AuthApiError("provider_reconnect_required")
  }
  if (!response.ok || !token.access_token) {
    throw new AuthApiError("provider_unavailable")
  }

  return readTokens(token)
}

/** Parses only metadata the provider supplied. */
export function readTokens(token: TokenResponse): ProviderTokens {
  return {
    ...(token.access_token ? { accessToken: token.access_token } : {}),
    ...(token.refresh_token ? { refreshToken: token.refresh_token } : {}),
    ...(typeof token.expires_in === "number"
      ? { accessTokenExpiresAt: expiresAt(token.expires_in) }
      : {}),
    ...(typeof token.refresh_token_expires_in === "number"
      ? { refreshTokenExpiresAt: expiresAt(token.refresh_token_expires_in) }
      : {}),
    ...(token.scope ? { scope: token.scope } : {})
  }
}
