import { createRemoteJWKSet, errors, jwtVerify } from "jose"
import { AuthApiError } from "../../http/auth-api-error"
import { verifyAccountIdentifierEmailAddressPattern } from "../../lib/normalize-identifiers"
import type { TokenResponse } from "./grant"
import {
  readRefreshResponse,
  readTokenResponse,
  readTokens,
  requestedScopes
} from "./grant"
import type {
  AuthorizeURLInput,
  ExchangeCodeInput,
  OAuthProvider,
  ProviderIdentity,
  ProviderTokens,
  RefreshAccessTokenInput
} from "./oauth-provider"

interface GoogleIdTokenClaims {
  sub?: string
  email?: string
  email_verified?: boolean
  name?: string
  picture?: string
  nonce?: string
}

// Google has issued both `iss` forms.
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"]

// Module-level so jose's key cache outlives requests.
const googleKeys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
  { timeoutDuration: 5_000 }
)

/** Google OIDC sign-in with PKCE and nonce. */
export const google: OAuthProvider = {
  id: "google",

  authorizeURL({
    credentials,
    redirectURI,
    state,
    codeChallenge,
    nonce
  }: AuthorizeURLInput) {
    const parameters = new URLSearchParams({
      client_id: credentials.clientId,
      redirect_uri: redirectURI,
      response_type: "code",
      scope: requestedScopes(credentials, ["openid", "email", "profile"]),
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      nonce
    })

    // Refresh tokens come only from consent screens.
    if (credentials.offlineAccess) {
      parameters.set("access_type", "offline")
      parameters.set("prompt", "consent")
    }

    return `https://accounts.google.com/o/oauth2/v2/auth?${parameters.toString()}`
  },

  async exchangeCode({
    credentials,
    redirectURI,
    code,
    codeVerifier,
    nonce,
    signal
  }: ExchangeCodeInput): Promise<ProviderIdentity> {
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        redirect_uri: redirectURI,
        grant_type: "authorization_code",
        code,
        code_verifier: codeVerifier
      }),
      signal
    })

    const token = await readTokenResponse<GoogleTokens>(tokenResponse)
    if (!token.id_token) throw new AuthApiError("providerRejected")

    // Require claims; jose accepts tokens missing `exp`.
    let claims: GoogleIdTokenClaims
    try {
      const verified = await jwtVerify(token.id_token, googleKeys, {
        algorithms: ["RS256"],
        issuer: GOOGLE_ISSUERS,
        audience: credentials.clientId,
        requiredClaims: ["exp", "iat", "sub"],
        clockTolerance: "60s"
      })
      claims = verified.payload as GoogleIdTokenClaims
    } catch (error) {
      throw classifyVerifyFailure(error)
    }
    if (!claims.sub) throw new AuthApiError("providerRejected")

    // A mismatched nonce means a replayed token.
    if (claims.nonce !== nonce) throw new AuthApiError("providerRejected")

    // Unverified addresses would allow account takeover.
    const email =
      claims.email_verified === true ? claims.email?.toLowerCase() : undefined
    const usable = email && verifyAccountIdentifierEmailAddressPattern(email)

    return {
      providerUserId: claims.sub,
      ...(email ? { label: email } : {}),
      ...(usable ? { emailAddress: email } : {}),
      ...(claims.name ? { name: claims.name } : {}),
      ...(claims.picture ? { image: claims.picture } : {}),
      tokens: readTokens(token)
    }
  },

  async refreshAccessToken({
    credentials,
    refreshToken,
    signal
  }: RefreshAccessTokenInput): Promise<ProviderTokens> {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken
      }),
      signal
    })

    return readRefreshResponse(response, "invalid_grant")
  }
}

interface GoogleTokens extends TokenResponse {
  id_token?: string
}

// Outage is unavailable; bad tokens are rejected.
function classifyVerifyFailure(error: unknown) {
  const unreachable =
    !(error instanceof errors.JOSEError) ||
    error instanceof errors.JWKSTimeout ||
    error.code === "ERR_JOSE_GENERIC"

  return unreachable
    ? new AuthApiError("providerUnavailable")
    : new AuthApiError("providerRejected")
}
