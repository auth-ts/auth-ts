import type { JWK } from "jose"
import { calculateJwkThumbprint, exportJWK, importPKCS8 } from "jose"

/**
 * The signing algorithm. ES256 is the default.
 *
 * Symmetric algorithms are not offered: a JWKS endpoint cannot publish an HMAC
 * secret without publishing the ability to forge tokens.
 */
export type JwtAlgorithm = "ES256" | "RS256" | "EdDSA"

/** An imported signing key: what signs, and what gets published. */
export interface SigningKeyMaterial {
  /** Private key — signs tokens, never leaves the server. */
  signingKey: CryptoKey
  /** Key id: the key's RFC 7638 thumbprint, carried in every token header. */
  kid: string
  /** The public JWK, already carrying `kid`, `alg`, and `use`. */
  publicJwk: JWK
}

async function toPublicJwk(jwk: JWK, algorithm: JwtAlgorithm): Promise<JWK> {
  const published: JWK =
    jwk.kty === "RSA"
      ? { kty: jwk.kty, n: jwk.n, e: jwk.e }
      : jwk.kty === "OKP"
        ? { kty: jwk.kty, crv: jwk.crv, x: jwk.x }
        : { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }
  const kid = await calculateJwkThumbprint(published)

  return { ...published, alg: algorithm, use: "sig", kid }
}

/**
 * Imports a PKCS#8 private key and derives the public JWK to serve from JWKS.
 *
 * @throws {Error} If the PEM cannot be parsed as a key for this algorithm.
 */
export async function importSigningKey(
  privateKeyPem: string,
  algorithm: JwtAlgorithm
): Promise<SigningKeyMaterial> {
  const signingKey = await importPKCS8(privateKeyPem, algorithm, {
    extractable: true
  })
  const publicJwk = await toPublicJwk(await exportJWK(signingKey), algorithm)

  // Always set; jose types `kid` as optional.
  return { signingKey, kid: publicJwk.kid ?? "", publicJwk }
}
