import { SignJWT } from "jose"
import type { UserType } from "../core/auth-database"
import type { Duration } from "../lib/parse-duration"
import { parseDurationSeconds } from "../lib/parse-duration"
import type { JwtAlgorithm } from "./import-signing-key"

/** Claims for `signToken`. Other keys pass through; `iat` and `exp` are refused. */
export type SignTokenClaims = {
  /** Becomes `sub`, the only way to set it. */
  userId?: string
  /** What row-level security policies read, e.g. `auth.session()->>'type'`. */
  type?: UserType
  /**
   * The Postgres role PostgREST assumes. It must exist, with grants.
   * @default "authenticated"
   */
  role?: string
  /** Set `userId` instead. */
  sub?: never
  /** Always the signing time. */
  iat?: never
  /** At most `iat` plus `jwt.ttl`. */
  exp?: never
} & Record<string, unknown>

/** Resolved inputs for {@link signToken}. */
export interface SignTokenContext {
  signingKey: CryptoKey
  algorithm: JwtAlgorithm
  kid: string
  ttl: Duration
  /** Signing time in milliseconds; defaults to now. */
  now?: number
  /** Claims merged under the caller's — caller wins. */
  claims: Record<string, unknown>
  /** Default `iss`; a caller-supplied `iss` wins. */
  issuer?: string
  /** Default `aud`; a caller-supplied `aud` wins. */
  audience?: string
}

/** Mints anything given; never expose via route. */
export async function signToken(
  context: SignTokenContext,
  claims: SignTokenClaims = {}
) {
  // Strip `sub` so none bypasses `userId`.
  const { userId, sub: _sub, ...rest } = claims
  // Configured `sub` too; contexts can be hand-built.
  const { sub: _configuredSub, ...configuredClaims } = context.claims
  // Setters below override any `iat` or `exp`.
  const payload = {
    ...configuredClaims,
    ...(context.issuer ? { iss: context.issuer } : {}),
    ...(context.audience ? { aud: context.audience } : {}),
    ...rest
  }

  const issuedAt = Math.floor((context.now ?? Date.now()) / 1000)
  const signer = new SignJWT(payload)
    .setProtectedHeader({ alg: context.algorithm, kid: context.kid })
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + parseDurationSeconds(context.ttl))

  if (userId !== undefined) signer.setSubject(userId)

  return signer.sign(context.signingKey)
}
