import { AuthApiError } from "../../http/auth-api-error"
import { verifyAccountIdentifierEmailAddressPattern } from "../../lib/normalize-identifiers"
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
import { isProviderUnavailable, providerRejected } from "./provider-response"

interface GitHubUser {
  id: unknown
  name?: string | null
  login: string
  avatar_url?: string | null
}

interface GitHubEmail {
  email: string
  primary: boolean
  verified: boolean
}

/** GitHub sign-in. No ID token, no nonce. */
export const github: OAuthProvider = {
  id: "github",

  authorizeURL({
    credentials,
    redirectURI,
    state,
    codeChallenge
  }: AuthorizeURLInput) {
    const parameters = new URLSearchParams({
      client_id: credentials.clientId,
      redirect_uri: redirectURI,
      scope: requestedScopes(credentials, ["read:user", "user:email"]),
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256"
    })

    return `https://github.com/login/oauth/authorize?${parameters.toString()}`
  },

  async exchangeCode({
    credentials,
    redirectURI,
    code,
    codeVerifier,
    signal
  }: ExchangeCodeInput): Promise<ProviderIdentity> {
    const tokenResponse = await fetch(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json"
        },
        body: JSON.stringify({
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
          redirect_uri: redirectURI,
          code,
          code_verifier: codeVerifier
        }),
        signal
      }
    )

    const token = await readTokenResponse(tokenResponse)
    if (!token.access_token) throw new AuthApiError("providerRejected")

    const authorization = {
      authorization: `Bearer ${token.access_token}`,
      "user-agent": "auth-ts"
    }

    const profileResponse = await fetch("https://api.github.com/user", {
      headers: authorization,
      signal
    })
    if (!profileResponse.ok) throw providerRejected(profileResponse)
    const profile = (await profileResponse.json()) as GitHubUser
    if (
      !Number.isFinite(profile.id) &&
      (typeof profile.id !== "string" || profile.id === "")
    )
      throw new AuthApiError("providerRejected")

    const emailResponse = await fetch("https://api.github.com/user/emails", {
      headers: authorization,
      signal
    })
    // Outage must not read as no address.
    if (isProviderUnavailable(emailResponse))
      throw providerRejected(emailResponse)
    const emails = emailResponse.ok
      ? ((await emailResponse.json()) as GitHubEmail[])
      : []

    // Unverified addresses would allow account takeover.
    const verified = emails.find((entry) => entry.primary && entry.verified)
    const email = verified?.email.toLowerCase()
    const usable = email && verifyAccountIdentifierEmailAddressPattern(email)

    return {
      providerUserId: String(profile.id),
      // `login` always exists; email often does not.
      label: profile.login,
      ...(usable ? { emailAddress: email } : {}),
      ...(profile.name ? { name: profile.name } : { name: profile.login }),
      ...(profile.avatar_url ? { image: profile.avatar_url } : {}),
      tokens: readTokens(token)
    }
  },

  async refreshAccessToken({
    credentials,
    refreshToken,
    signal
  }: RefreshAccessTokenInput): Promise<ProviderTokens> {
    const response = await fetch(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json"
        },
        body: JSON.stringify({
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
          grant_type: "refresh_token",
          refresh_token: refreshToken
        }),
        signal
      }
    )

    return readRefreshResponse(response, "bad_refresh_token")
  }
}
