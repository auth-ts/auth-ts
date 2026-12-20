import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import { configuredOrigins } from "../http/check-origin"
import { randomBytesBase64url } from "../lib/generate-random"
import { readCookie } from "../lib/parse-cookies"
import { parseDuration } from "../lib/parse-duration"
import {
  clearCookie,
  hostPrefixed,
  serializeCookie
} from "../lib/serialize-cookie"
import { validateRedirect } from "../lib/validate-redirect"
import { decodeBase64url, encodeBase64url } from "../shared/base64url"
import { codeChallengeS256, createCodeVerifier } from "./pkce"

// Checked against `issuedAt`, not only `Max-Age`.
const OAUTH_STATE_TTL = "10m"

// Clock skew allowed between hosts.
const ISSUED_AT_TOLERANCE_MS = 60_000

/** What the state cookie remembers across the redirect to the provider and back. */
export interface OAuthStatePayload {
  /** The random value echoed back as `?state=` — the CSRF guard. */
  state: string
  /**
   * The provider the flow started against, so the cookie completes only that
   * provider's callback.
   */
  provider: string
  /**
   * Whether the callback should sign someone in, link to the current user, or
   * pass the current user's identity check.
   */
  intent: "signIn" | "connect" | "verifyIdentity"
  /** Validated path, or URL on a trusted origin, to return to. */
  redirect: string
  /**
   * When the flow started, epoch milliseconds. The callback refuses a payload
   * older than 10 minutes, even if the browser kept the cookie.
   */
  issuedAt: number
  /** The PKCE code verifier. Only its S256 challenge reaches the browser. */
  codeVerifier: string
  /** The OIDC nonce, for providers that return an ID token. The token must echo it. */
  nonce: string
  /** Where a failed flow returns to; defaults to `/`. */
  errorRedirect?: string
  /** Sign-up fields, applied only if the callback creates a user. */
  additionalFields?: Record<string, string | number | boolean>
  /** For `connect` and `verifyIdentity`: the user who started the flow, so the callback can require the same one. */
  userId?: string
  /** For `connect` and `verifyIdentity`: the one verifications row the flow may complete. */
  verificationId?: string
}

/** Unsigned; production requires a protected cookie. */
export function encodeStatePayload(payload: OAuthStatePayload) {
  return encodeBase64url(JSON.stringify(payload))
}

function decodeStatePayload(value: string): OAuthStatePayload | null {
  const json = decodeBase64url(value)
  if (json === null) return null
  try {
    const parsed: unknown = JSON.parse(json)
    return parsed !== null && typeof parsed === "object"
      ? (parsed as OAuthStatePayload)
      : null
  } catch {
    return null
  }
}

/** What starting a flow produced: the cookie, and the values the authorize URL carries. */
export interface StateCookie {
  /** The `?state=` value. */
  state: string
  /** The S256 challenge of the verifier in the cookie. */
  codeChallenge: string
  /** The OIDC nonce in the cookie. */
  nonce: string
  /** The `Set-Cookie` header value. */
  setCookie: string
}

/** Builds the state cookie for new flows. */
export async function createStateCookie(
  internals: AuthInternals,
  provider: string,
  payload: Omit<
    OAuthStatePayload,
    "state" | "provider" | "issuedAt" | "codeVerifier" | "nonce"
  >,
  secure: boolean
): Promise<StateCookie> {
  const state = randomBytesBase64url(32)
  const codeVerifier = createCodeVerifier()
  const nonce = randomBytesBase64url(32)
  const setCookie = serializeCookie({
    name: internals.config.cookie.stateName,
    value: encodeStatePayload({
      ...payload,
      state,
      provider,
      issuedAt: Date.now(),
      codeVerifier,
      nonce
    } satisfies OAuthStatePayload),
    // Path=/ is what earns the __Host- prefix
    path: "/",
    maxAge: OAUTH_STATE_TTL,
    secure
  })

  return {
    state,
    codeChallenge: await codeChallengeS256(codeVerifier),
    nonce,
    setCookie
  }
}

/** OAuth CSRF guard; cookie redirects are revalidated. */
export async function readStateCookie(
  internals: AuthInternals,
  headers: Headers,
  stateParameter: string | null,
  provider: string,
  secure: boolean
) {
  const raw = readCookie(
    headers,
    hostPrefixed(internals.config.cookie.stateName, secure, "/")
  )
  if (!raw || !stateParameter) throw new AuthApiError("invalid_state")

  const payload = decodeStatePayload(raw)
  if (!payload) {
    internals.log.warn("oauth state cookie is unreadable")
    throw new AuthApiError("invalid_state")
  }

  if (typeof payload.state !== "string" || payload.state !== stateParameter) {
    internals.log.warn("oauth state mismatch")
    throw new AuthApiError("invalid_state")
  }

  if (payload.provider !== provider) {
    internals.log.warn("oauth state presented at another provider's callback")
    throw new AuthApiError("invalid_state")
  }

  const age =
    typeof payload.issuedAt === "number" ? Date.now() - payload.issuedAt : NaN
  if (
    !(age <= parseDuration(OAUTH_STATE_TTL)) ||
    age < -ISSUED_AT_TOLERANCE_MS
  ) {
    internals.log.warn("oauth state expired")
    throw new AuthApiError("invalid_state")
  }

  if (
    typeof payload.codeVerifier !== "string" ||
    payload.codeVerifier.length === 0 ||
    typeof payload.nonce !== "string" ||
    payload.nonce.length === 0
  ) {
    internals.log.warn("oauth state is missing its verifier or nonce")
    throw new AuthApiError("invalid_state")
  }

  if (!["signIn", "connect", "verifyIdentity"].includes(payload.intent)) {
    internals.log.warn("oauth state carries an unknown intent")
    throw new AuthApiError("invalid_state")
  }

  const origins = configuredOrigins(internals.config)
  return {
    ...payload,
    redirect: validateRedirect(payload.redirect, origins),
    ...(payload.errorRedirect
      ? { errorRedirect: validateRedirect(payload.errorRedirect, origins) }
      : {})
  }
}

/** Expires the state cookie after any outcome. */
export function clearStateCookie(internals: AuthInternals, secure: boolean) {
  return clearCookie(internals.config.cookie.stateName, "/", secure)
}
