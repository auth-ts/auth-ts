import { generateKeyPairSync } from "node:crypto"
import { decodeProtectedHeader } from "jose"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createAuth } from "../../src/core/create-auth"
import { AuthConfigError } from "../../src/http/auth-config-error"
import type { JwtAlgorithm } from "../../src/jwt/import-signing-key"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { request } from "../helpers/request"

afterEach(() => {
  vi.unstubAllEnvs()
})

const pem = {
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" }
} as const

const keys = {
  "an EC P-256 key": generateKeyPairSync("ec", { namedCurve: "P-256", ...pem })
    .privateKey,
  "an EC P-384 key": generateKeyPairSync("ec", { namedCurve: "P-384", ...pem })
    .privateKey,
  "an RSA key": generateKeyPairSync("rsa", { modulusLength: 2048, ...pem })
    .privateKey,
  "an RSA-PSS key": generateKeyPairSync("rsa-pss", {
    modulusLength: 2048,
    ...pem
  }).privateKey,
  "an Ed25519 key": generateKeyPairSync("ed25519", pem).privateKey,
  "an Ed448 key": generateKeyPairSync("ed448", pem).privateKey,
  "an X25519 key": generateKeyPairSync("x25519", pem).privateKey
}

const fits: Record<JwtAlgorithm, keyof typeof keys> = {
  ES256: "an EC P-256 key",
  RS256: "an RSA key",
  EdDSA: "an Ed25519 key"
}

const options = (privateKey: string | undefined, alg?: JwtAlgorithm) => ({
  database: createMemoryDatabase(),
  guest: true,
  jwt: { ...(privateKey ? { privateKey } : {}), ...(alg ? { alg } : {}) }
})

const mismatches = Object.entries(fits).flatMap(([alg, fit]) =>
  Object.keys(keys)
    .filter((kind) => kind !== fit)
    .map((kind) => ({ alg: alg as JwtAlgorithm, kind, fit }))
)

describe("a signing key that does not fit jwt.alg", () => {
  it.each(mismatches)(
    "refuses $kind for $alg at construction",
    ({ alg, kind, fit }) => {
      const create = () =>
        createAuth(options(keys[kind as keyof typeof keys], alg))

      expect(create).toThrow(AuthConfigError)
      expect(create).toThrow(
        `jwt.privateKey is ${kind}, but jwt.alg is ${alg}, which needs ${fit}.`
      )
    }
  )

  it("names the environment variable the key came from", () => {
    vi.stubEnv("JWT_PRIVATE_KEY", keys["an RSA key"])

    expect(() => createAuth(options(undefined))).toThrow(
      "JWT_PRIVATE_KEY is an RSA key, but jwt.alg is ES256, which needs an EC P-256 key."
    )
  })

  it.each(Object.entries(fits))(
    "signs with %s and its own key",
    async (alg, kind) => {
      const auth = createAuth(options(keys[kind], alg as JwtAlgorithm))

      const response = await auth.handler(
        request("POST", "/api/auth/sign-in/guest")
      )
      const { token } = (await response.json()) as { token: string }

      expect(response.status).toBe(200)
      expect(decodeProtectedHeader(token).alg).toBe(alg)
    }
  )
})
