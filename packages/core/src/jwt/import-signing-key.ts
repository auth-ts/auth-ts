import type { JWK } from "jose"
import { calculateJwkThumbprint, exportJWK, importPKCS8 } from "jose"
import { AuthConfigError } from "../http/auth-config-error"
import { toHex } from "../lib/hash"
import { base64ToBytes } from "../shared/base64url"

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

const KEY_KINDS = [
  ["06072a8648ce3d020106082a8648ce3d030107", "an EC P-256 key"],
  ["06072a8648ce3d020106052b81040022", "an EC P-384 key"],
  ["06072a8648ce3d020106052b81040023", "an EC P-521 key"],
  ["06072a8648ce3d020106052b8104000a", "an EC secp256k1 key"],
  ["06092a864886f70d010101", "an RSA key"],
  ["06092a864886f70d01010a", "an RSA-PSS key"],
  ["06032b6570", "an Ed25519 key"],
  ["06032b6571", "an Ed448 key"],
  ["06032b656e", "an X25519 key"],
  ["06032b656f", "an X448 key"]
] as const

const FITTING_KEY: Record<JwtAlgorithm, string> = {
  ES256: "an EC P-256 key",
  RS256: "an RSA key",
  EdDSA: "an Ed25519 key"
}

/** Throws when the key cannot sign with the algorithm. */
export function requireKeyFitsAlgorithm(
  privateKeyPem: string,
  algorithm: JwtAlgorithm,
  source: string
) {
  const body =
    /^\s*-----BEGIN PRIVATE KEY-----([^-]*)-----END PRIVATE KEY-----\s*$/.exec(
      privateKeyPem
    )?.[1]
  const der = body === undefined ? null : base64ToBytes(body.replace(/\s/g, ""))
  // PKCS#8: length, version 0 or 1, algorithm
  const [, length = "", algorithmId] =
    /^30([0-7].|81..|82....|83......)02010[01]30(?:[0-7].|81..|82....)(06.+)/.exec(
      der ? toHex(der) : ""
    ) ?? []
  const declared = Number.parseInt(
    length.length > 2 ? length.slice(2) : length,
    16
  )
  if (!der || !algorithmId || der.length !== 1 + length.length / 2 + declared) {
    throw new AuthConfigError(
      `${source} is not a PKCS#8 private key PEM. \`npx @auth-ts/cli keygen\` prints one.`
    )
  }
  const kind =
    KEY_KINDS.find(([prefix]) => algorithmId.startsWith(prefix))?.[1] ??
    "a key of another kind"
  if (kind !== FITTING_KEY[algorithm]) {
    throw new AuthConfigError(
      `${source} is ${kind}, but jwt.alg is ${algorithm}, which needs ${FITTING_KEY[algorithm]}.`
    )
  }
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
