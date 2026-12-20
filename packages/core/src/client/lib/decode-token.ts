import type { DecodedToken } from "../../jwt/decode-token"
import type { UnverifiedClaims } from "../../jwt/verify-token"
import { decodeBase64url } from "../../shared/base64url"

/**
 * Decodes a token **without verifying its signature**.
 *
 * Use the claims for display only. **Never authorize with this.**
 *
 * @returns The claims and whether they have expired, or `null` if the input is
 * not a well-formed JWT.
 */
export function decodeToken(token: string): DecodedToken | null {
  const payload = decodeBase64url(token.split(".")[1] ?? "")
  if (payload === null) return null

  try {
    const claims = JSON.parse(payload) as UnverifiedClaims
    const expired =
      typeof claims.exp === "number" && claims.exp * 1000 <= Date.now()

    return { claims, expired }
  } catch {
    return null
  }
}
