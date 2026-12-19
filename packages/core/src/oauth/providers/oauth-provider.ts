import type { ProviderCredentials } from "../../core/auth-options"

/**
 * What a provider handed over with the grant, in plaintext.
 *
 * Stored encrypted on `identities`. Every field is optional because providers
 * differ in what they issue.
 */
export interface ProviderTokens {
  accessToken?: string
  accessTokenExpiresAt?: Date
  refreshToken?: string
  refreshTokenExpiresAt?: Date
  /** Space-delimited, as granted, which may differ from what was requested. */
  scope?: string
}

/** The identity a provider vouches for, after its verification rules are applied. */
export interface ProviderIdentity {
  /**
   * The provider's stable id for this account, such as GitHub's numeric id or
   * Google's `sub`. Accounts match on this, never on email.
   */
  providerUserId: string
  /**
   * What this provider calls the account, such as a GitHub handle or a Google
   * address. For display only; nothing matches on it.
   */
  label?: string
  /**
   * A **verified** email address, or `undefined` if the provider has none.
   * Accepting an unverified one would allow account takeover.
   */
  emailAddress?: string
  name?: string
  image?: string
  /**
   * The grant, kept so the application can call the provider's API on the
   * user's behalf through `getProviderToken`.
   */
  tokens?: ProviderTokens
}

/** What building an authorize URL needs. */
export interface AuthorizeURLInput {
  credentials: ProviderCredentials
  redirectURI: string
  state: string
  /** The PKCE S256 challenge, sent as `code_challenge`. */
  codeChallenge: string
  /** The OIDC nonce. Providers without an ID token ignore it. */
  nonce: string
}

/** What refreshing a stored provider grant needs. */
export interface RefreshAccessTokenInput {
  credentials: ProviderCredentials
  /** The stored refresh token, already decrypted. */
  refreshToken: string
  /** Deadline for the call. Pass it to `fetch`. */
  signal: AbortSignal
}

/** What exchanging an authorization code needs. */
export interface ExchangeCodeInput {
  credentials: ProviderCredentials
  redirectURI: string
  code: string
  /** The PKCE verifier, sent as `code_verifier` to the token endpoint. */
  codeVerifier: string
  /** The nonce the authorize request carried, for providers that verify an ID token. */
  nonce: string
  /** Deadline for the whole exchange. Every `fetch` the provider makes must pass it. */
  signal: AbortSignal
}

/** One OAuth provider. */
export interface OAuthProvider {
  /** Provider id as it appears in the URL, e.g. `"github"`. */
  id: string
  /** Where to send the browser to begin the flow. */
  authorizeURL(input: AuthorizeURLInput): string
  /** Trades the authorization code for whatever the identity lookup needs. */
  exchangeCode(input: ExchangeCodeInput): Promise<ProviderIdentity>
  /**
   * Trades a stored refresh token for a fresh access token. Omit it when the
   * provider's access tokens do not expire.
   *
   * @throws {AuthApiError} `providerReconnectRequired` when the provider says
   * the grant is gone. The caller then clears the stored tokens.
   */
  refreshAccessToken?(input: RefreshAccessTokenInput): Promise<ProviderTokens>
}
