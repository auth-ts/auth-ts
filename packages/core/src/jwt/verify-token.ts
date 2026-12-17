import type { JWK, JWTVerifyGetKey } from "jose"
import { createLocalJWKSet, errors, jwtVerify } from "jose"
import type { UserType } from "../core/auth-database"
import type { JwtAlgorithm } from "./import-signing-key"

/**
 * Claims as a token states them, before anything has been checked.
 *
 * Every field is optional because a well-formed JWT may omit any of them.
 */
export interface UnverifiedClaims {
  /** The user id, absent on service tokens minted without one. */
  sub?: string
  /** The session the token was minted from, absent on tokens minted by hand. */
  sid?: string
  type?: UserType
  role?: string
  iss?: string
  aud?: string | string[]
  iat?: number
  exp?: number
  [claim: string]: unknown
}

/** A verified token's claims. Verification requires `iat` and `exp`. */
export interface TokenClaims extends UnverifiedClaims {
  iat: number
  exp: number
}

/** Picks the key by `kid` and `alg`. */
export type VerificationKeySet = JWTVerifyGetKey

/** Builds a key set from one JWK. */
export function createVerificationKeySet(publicJwk: JWK): VerificationKeySet {
  return createLocalJWKSet({ keys: [publicJwk] })
}

/** Resolved inputs for {@link verifyToken}. */
export interface VerifyTokenContext {
  /** The published public key, selected by `kid`. */
  keys: VerificationKeySet
  algorithm: JwtAlgorithm
  issuer?: string
  audience?: string
}

/** Verifies locally; `null` on any failure. */
export async function verifyToken(
  context: VerifyTokenContext,
  token: string
): Promise<TokenClaims | null> {
  const verdict = await inspectToken(context, token)

  return verdict.status === "valid" ? verdict.claims : null
}

/** Why a token was not accepted. */
export type TokenVerdict =
  | { status: "valid"; claims: TokenClaims }
  | { status: "expired" }
  | { status: "invalid" }

/** Verifies and reports how a token failed. */
export async function inspectToken(
  context: VerifyTokenContext,
  token: string
): Promise<TokenVerdict> {
  try {
    const { payload } = await jwtVerify(token, context.keys, {
      algorithms: [context.algorithm],
      clockTolerance: "60s",
      requiredClaims: ["iat", "exp"],
      ...(context.issuer ? { issuer: context.issuer } : {}),
      ...(context.audience ? { audience: context.audience } : {})
    })

    return { status: "valid", claims: payload as TokenClaims }
  } catch (error) {
    return {
      status: error instanceof errors.JWTExpired ? "expired" : "invalid"
    }
  }
}
