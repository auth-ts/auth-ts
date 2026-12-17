import { randomBytes } from "node:crypto"
import type { JwtAlgorithm } from "@auth-ts/core"
import { importSigningKey } from "@auth-ts/core"
import type { JWK } from "jose"
import { exportPKCS8, generateKeyPair } from "jose"

export interface KeygenOptions {
  algorithm: JwtAlgorithm
}

export interface Jwks {
  keys: JWK[]
}

export interface KeygenResult {
  privateKeyPem: string
  secret: string
  jwks: Jwks
}

export async function keygen({
  algorithm
}: KeygenOptions): Promise<KeygenResult> {
  const { privateKey } = await generateKeyPair(algorithm, { extractable: true })
  const privateKeyPem = await exportPKCS8(privateKey)
  // Server's own derivation, so the kid matches.
  const { publicJwk } = await importSigningKey(privateKeyPem, algorithm)
  const jwks: Jwks = { keys: [publicJwk] }

  return {
    privateKeyPem,
    secret: randomBytes(32).toString("base64url"),
    jwks
  }
}
