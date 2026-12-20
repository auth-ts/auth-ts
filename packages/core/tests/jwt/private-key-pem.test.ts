import { generateKeyPairSync } from "node:crypto"
import { decodeProtectedHeader } from "jose"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createAuth } from "../../src/core/create-auth"
import type { JwtAlgorithm } from "../../src/jwt/import-signing-key"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { generateTestKeys } from "../helpers/generate-test-keys"
import { request } from "../helpers/request"

afterEach(() => {
  vi.unstubAllEnvs()
})

const keys = await generateTestKeys()
const escaped = keys.privateKeyPem.trimEnd().replace(/\n/g, "\\n")

const pkcs8 = {
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" }
} as const

const options = (privateKey?: string, alg?: JwtAlgorithm) => ({
  database: createMemoryDatabase(),
  guest: true,
  jwt: { ...(privateKey ? { privateKey } : {}), ...(alg ? { alg } : {}) }
})

describe("a private key PEM", () => {
  it("signs with JWT_PRIVATE_KEY written on one line with \\n", async () => {
    vi.stubEnv("JWT_PRIVATE_KEY", escaped)
    const auth = createAuth(options())

    const response = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )

    expect(response.status).toBe(200)
  })

  it("signs with jwt.privateKey written on one line with \\n", async () => {
    const auth = createAuth(options(escaped))

    const response = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )

    expect(response.status).toBe(200)
  })

  it("signs with a PKCS#8 key that carries its public key", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519")
    const v1 = privateKey.export({ type: "pkcs8", format: "der" })
    const body = Buffer.concat([
      Buffer.from([0x02, 0x01, 0x01]),
      v1.subarray(5),
      Buffer.from([0x81, 0x21, 0x00]),
      publicKey.export({ type: "spki", format: "der" }).subarray(-32)
    ])
    const der = Buffer.concat([Buffer.from([0x30, body.length]), body])
    const auth = createAuth(
      options(
        `-----BEGIN PRIVATE KEY-----\n${der.toString("base64")}\n-----END PRIVATE KEY-----`,
        "EdDSA"
      )
    )

    const response = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )

    expect(response.status).toBe(200)
  })

  it.each([
    ["text that is not a key", "not a key"],
    [
      "a SEC1 PEM",
      generateKeyPairSync("ec", {
        namedCurve: "P-256",
        ...pkcs8,
        privateKeyEncoding: { type: "sec1", format: "pem" }
      }).privateKey
    ],
    [
      "an RSA key for ES256",
      generateKeyPairSync("rsa", { modulusLength: 2048, ...pkcs8 }).privateKey
    ]
  ])("fails on first use with %s", async (_name, privateKey) => {
    const auth = createAuth(options(privateKey))

    const response = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )

    expect(response.status).toBe(500)
  })

  it.each([
    ["ES256", generateKeyPairSync("ec", { namedCurve: "P-256", ...pkcs8 })],
    ["RS256", generateKeyPairSync("rsa", { modulusLength: 2048, ...pkcs8 })],
    ["EdDSA", generateKeyPairSync("ed25519", pkcs8)]
  ] as const)("signs with %s and its own key", async (alg, { privateKey }) => {
    const auth = createAuth(options(privateKey, alg))

    const response = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const { token } = (await response.json()) as { token: string }

    expect(response.status).toBe(200)
    expect(decodeProtectedHeader(token).alg).toBe(alg)
  })

  it("signs with a key that has blank lines around it", async () => {
    const auth = createAuth(options(`\n  ${keys.privateKeyPem}\n\n`))

    const response = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )

    expect(response.status).toBe(200)
  })
})
