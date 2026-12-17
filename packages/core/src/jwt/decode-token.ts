import { decodeJwt } from "jose"
import type { UnverifiedClaims } from "./verify-token"

/** The result of an unverified decode. */
export interface DecodedToken {
  /** Exactly what the token says, with nothing guaranteed — `exp` may be absent. */
  claims: UnverifiedClaims
  /**
   * Whether `exp` has passed. Says nothing about whether the token is genuine,
   * and is `false` for a token with no `exp`.
   */
  expired: boolean
}

/** Decodes a token without verifying its signature. */
export function decodeToken(token: string): DecodedToken | null {
  try {
    const claims = decodeJwt(token) as UnverifiedClaims
    const expired =
      typeof claims.exp === "number" && claims.exp * 1000 <= Date.now()

    return { claims, expired }
  } catch {
    return null
  }
}
