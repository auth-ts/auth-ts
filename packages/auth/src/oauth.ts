import { encodeBase64, encodeBase64urlNoPadding, encodeHexLowerCase } from "@oslojs/encoding"
import { sha256 } from "./crypto"
import { getOAuthEncryptionKeys } from "./oauth_token_encryption"
import { checkOAuthSettingsAreSet } from "./option_checks"
import type { Server, SharedServer } from "./server"

export interface OAuthUser {
  id: string
  label: string
  emailAddress: string | null
  emailAddressVerified: boolean
  name?: string | null
  picture?: string | null
}

export interface OAuthProvider {
  enabled?: boolean
  /** Connect a new provider account to the user with the same verified email address. True by default. */
  automaticLinking?: boolean
  clientId: string
  clientSecret: string
  /** Key(s) used to encrypt stored OAuth tokens, falling back to `clientSecret`. Put the newest key first when rotating. */
  tokenEncryptionKey?: string | string[]
  authorizationURL: string
  tokenURL: string
  scopes: string[]
  authorizationParams?: Record<string, string>
  tokenEndpointAuthMethod?: "client_secret_post" | "client_secret_basic"
  callbackURL?: string
  getUser: (accessToken: string) => Promise<OAuthUser>
}

export interface OAuthTokens {
  accessToken: string
  refreshToken: string | null
  accessTokenExpiresAt: Date | null
}

export class OAuthErrorResponseError extends Error {
  constructor(readonly errorCode: string) {
    super(`the provider returned the error '${errorCode}'`)
  }
}

export function getConfiguredOAuthProvider(
  server: SharedServer,
  providerName: string
): OAuthProvider | null {
  return Object.hasOwn(server.oauthProviders, providerName)
    ? server.oauthProviders[providerName]!
    : null
}

export function getOAuthProvider(server: SharedServer, providerName: string): OAuthProvider | null {
  const provider = getConfiguredOAuthProvider(server, providerName)
  return provider === null || provider.enabled === false ? null : provider
}

/**
 * For starting a sign-in or connection. Throws if a setting is missing. Use it before anything is saved,
 * because a new session or state would replace a pending one.
 */
export function getOAuthProviderForSignin(
  server: SharedServer,
  providerName: string
): OAuthProvider | null {
  const provider = getOAuthProvider(server, providerName)

  if (provider === null) {
    return null
  }

  checkOAuthSettingsAreSet(providerName, provider, [
    "clientId",
    "clientSecret",
    "authorizationURL",
    "tokenURL",
    "scopes"
  ])

  getOAuthEncryptionKeys(providerName, provider)

  for (const [name, value] of Object.entries(provider.authorizationParams ?? {})) {
    if (value === undefined) {
      throw new Error(`oauth.${providerName}.authorizationParams.${name} is not set`)
    }
  }

  return provider
}

/** Whether people can sign in with it. One without its settings is only there for connected accounts. */
export function canSignInWithProvider(server: SharedServer, providerName: string): boolean {
  try {
    return getOAuthProviderForSignin(server, providerName) !== null
  } catch {
    return false
  }
}

// 64 characters, for both the state and the PKCE code verifier.
export function generateOAuthSecret(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return encodeHexLowerCase(bytes)
}

function getCallbackURL(server: Server, providerName: string, provider: OAuthProvider): string {
  return (
    provider.callbackURL ??
    `${server.requestOrigin}${server.basePath}/callback/${encodeURIComponent(providerName)}`
  )
}

export function createAuthorizationURL(
  server: Server,
  providerName: string,
  provider: OAuthProvider,
  state: string,
  codeVerifier: string
): string {
  const codeChallenge = encodeBase64urlNoPadding(sha256(new TextEncoder().encode(codeVerifier)))
  const authorizationURL = new URL(provider.authorizationURL)

  for (const [name, value] of Object.entries(provider.authorizationParams ?? {})) {
    authorizationURL.searchParams.set(name, value)
  }

  authorizationURL.searchParams.set("response_type", "code")
  authorizationURL.searchParams.set("client_id", provider.clientId)
  authorizationURL.searchParams.set("redirect_uri", getCallbackURL(server, providerName, provider))
  authorizationURL.searchParams.set("state", state)
  authorizationURL.searchParams.set("code_challenge", codeChallenge)
  authorizationURL.searchParams.set("code_challenge_method", "S256")

  if (provider.scopes.length > 0) {
    authorizationURL.searchParams.set("scope", provider.scopes.join(" "))
  }

  return authorizationURL.href
}

export async function exchangeAuthorizationCode(
  server: Server,
  providerName: string,
  provider: OAuthProvider,
  authorizationCode: string,
  codeVerifier: string
): Promise<OAuthTokens> {
  const body = new URLSearchParams()
  body.set("grant_type", "authorization_code")
  body.set("code", authorizationCode)
  body.set("redirect_uri", getCallbackURL(server, providerName, provider))
  body.set("code_verifier", codeVerifier)
  return await requestTokens(providerName, provider, body)
}

export async function refreshOAuthTokens(
  providerName: string,
  provider: OAuthProvider,
  refreshToken: string
): Promise<OAuthTokens> {
  const body = new URLSearchParams()
  body.set("grant_type", "refresh_token")
  body.set("refresh_token", refreshToken)
  return await requestTokens(providerName, provider, body)
}

function formEncode(value: string): string {
  return new URLSearchParams([["", value]]).toString().slice(1)
}

const maxExpiresInSeconds = 60 * 60 * 24 * 365 * 100

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)

    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }

  return false
}

async function requestTokens(
  providerName: string,
  provider: OAuthProvider,
  body: URLSearchParams
): Promise<OAuthTokens> {
  // Someone can have an account or a sign-in from before the settings were lost.
  checkOAuthSettingsAreSet(providerName, provider, ["clientId", "clientSecret", "tokenURL"])
  // A code only works once, so it isn't used if the tokens can't be saved.
  getOAuthEncryptionKeys(providerName, provider)
  const headers = new Headers({ Accept: "application/json", "User-Agent": "auth-ts" })

  if (provider.tokenEndpointAuthMethod === "client_secret_basic") {
    const credentials = `${formEncode(provider.clientId)}:${formEncode(provider.clientSecret)}`
    headers.set("Authorization", `Basic ${encodeBase64(new TextEncoder().encode(credentials))}`)
  } else {
    body.set("client_id", provider.clientId)
    body.set("client_secret", provider.clientSecret)
  }

  // Has to end before the refresh lock expires.
  const response = await fetch(provider.tokenURL, {
    method: "POST",
    headers,
    body,
    // By default, Cloudflare Workers refuse "error".
    redirect: "manual",
    signal: AbortSignal.timeout(20 * 1000)
  })

  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel()
    throw new Error(`the token endpoint returned status code ${response.status}`)
  }

  let result: unknown

  try {
    result = await response.json()
  } catch {
    throw new Error(`the token endpoint returned status code ${response.status} without JSON`)
  }

  if (typeof result !== "object" || result === null) {
    throw new Error("the token endpoint returned an invalid response")
  }

  // GitHub always returns status code 200, so the error field is checked first.
  if ("error" in result) {
    throw new OAuthErrorResponseError(String(result.error))
  }

  if (response.status !== 200) {
    throw new Error(`the token endpoint returned status code ${response.status}`)
  }

  const {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: expiresIn
  } = result as Record<string, unknown>

  if (typeof accessToken !== "string" || accessToken === "") {
    throw new Error("the token endpoint returned no access token")
  }

  const expiresInSeconds =
    typeof expiresIn === "number" || (typeof expiresIn === "string" && expiresIn.trim() !== "")
      ? Number(expiresIn)
      : NaN

  return {
    accessToken,
    refreshToken: typeof refreshToken === "string" && refreshToken !== "" ? refreshToken : null,
    accessTokenExpiresAt:
      Number.isFinite(expiresInSeconds) && expiresInSeconds <= maxExpiresInSeconds
        ? new Date(Date.now() + Math.max(expiresInSeconds, 0) * 1000)
        : null
  }
}

export async function getProviderUser(
  provider: OAuthProvider,
  accessToken: string
): Promise<OAuthUser> {
  const user = await provider.getUser(accessToken)

  const {
    id,
    label,
    emailAddress,
    emailAddressVerified,
    name = null,
    picture = null
  }: { [K in keyof OAuthUser]?: unknown } = user ?? {}

  if (typeof id !== "string" || id === "") {
    throw new Error("getUser must return an id")
  }

  if (typeof label !== "string" || label === "") {
    throw new Error("getUser must return a label")
  }

  if (hasControlCharacter(label)) {
    throw new Error("getUser returned an invalid label")
  }

  if (typeof emailAddress !== "string" && emailAddress !== null) {
    throw new Error("getUser must return an email address or null")
  }

  if (typeof emailAddressVerified !== "boolean") {
    throw new Error("getUser must return whether the email address is verified")
  }

  if (typeof name !== "string" && name !== null) {
    throw new Error("getUser must return a name as a string or null")
  }

  if (typeof picture !== "string" && picture !== null) {
    throw new Error("getUser must return a picture as a string or null")
  }

  if (
    picture !== null &&
    picture !== "" &&
    (hasControlCharacter(picture) || !/^https?:\/\/[^/\\]/i.test(picture) || !URL.canParse(picture))
  ) {
    throw new Error("getUser returned an invalid picture URL")
  }

  return user
}

// Returns null for a URL on any site that isn't ours.
export function resolveRedirectURL(server: Server, redirectURL: string): string | null {
  let url: URL

  try {
    url = new URL(redirectURL, server.origin)
  } catch {
    return null
  }

  const allowedOrigins = [server.origin, server.requestOrigin, ...server.trustedOrigins]
  return allowedOrigins.includes(`${url.protocol}//${url.host}`) ? url.href : null
}
