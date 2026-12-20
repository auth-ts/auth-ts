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

// Server's own derivation, so the kid matches.
export async function keySetFor(
  privateKeyPem: string,
  algorithm: JwtAlgorithm
): Promise<Jwks> {
  const { publicJwk } = await importSigningKey(
    privateKeyPem.replaceAll("\\n", "\n").trim(),
    algorithm
  )
  return { keys: [publicJwk] }
}

export async function keygen({
  algorithm
}: KeygenOptions): Promise<KeygenResult> {
  const { privateKey } = await generateKeyPair(algorithm, { extractable: true })
  const privateKeyPem = await exportPKCS8(privateKey)

  return {
    privateKeyPem,
    secret: randomBytes(32).toString("base64url"),
    jwks: await keySetFor(privateKeyPem, algorithm)
  }
}
