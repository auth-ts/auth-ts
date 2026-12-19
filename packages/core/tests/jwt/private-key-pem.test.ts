import { generateKeyPairSync } from "node:crypto"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createAuth } from "../../src/core/create-auth"
import { AuthConfigError } from "../../src/http/auth-config-error"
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

  it("checks the algorithm of a key written with \\n", () => {
    const rsa = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" }
    }).privateKey

    expect(() =>
      createAuth(options(rsa.trimEnd().replace(/\n/g, "\\n")))
    ).toThrow(
      "jwt.privateKey is an RSA key, but jwt.alg is ES256, which needs an EC P-256 key."
    )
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
    ["text that is not base64", "not a key"],
    [
      "a PEM with a broken body",
      "-----BEGIN PRIVATE KEY-----\n%%%\n-----END PRIVATE KEY-----"
    ],
    [
      "a SEC1 PEM",
      generateKeyPairSync("ec", {
        namedCurve: "P-256",
        privateKeyEncoding: { type: "sec1", format: "pem" },
        publicKeyEncoding: { type: "spki", format: "pem" }
      }).privateKey
    ]
  ])("refuses %s at construction", (_name, privateKey) => {
    const create = () => createAuth(options(privateKey))

    expect(create).toThrow(AuthConfigError)
    expect(create).toThrow(
      "jwt.privateKey is not a PKCS#8 private key PEM. `npx @auth-ts/cli keygen` prints one."
    )
  })

  it.each(
    (
      [
        [
          "ES256",
          generateKeyPairSync("ec", { namedCurve: "P-256", ...pkcs8 })
            .privateKey
        ],
        [
          "RS256",
          generateKeyPairSync("rsa", { modulusLength: 2048, ...pkcs8 })
            .privateKey
        ],
        ["EdDSA", generateKeyPairSync("ed25519", pkcs8).privateKey]
      ] as const
    ).flatMap(([alg, pem]) => {
      const body = pem.replace(/-----[^-]+-----|\s/g, "")
      return [
        ["without delimiters", alg, body],
        ["with the wrong label", alg, pem.replaceAll("PRIVATE", "PUBLIC")],
        [
          "with text after the end line",
          alg,
          `${pem}-----BEGIN PRIVATE KEY-----`
        ],
        [
          "cut short",
          alg,
          `-----BEGIN PRIVATE KEY-----\n${body.slice(0, -8)}\n-----END PRIVATE KEY-----`
        ]
      ] as const
    })
  )("refuses a key %s for %s at construction", (_name, alg, privateKey) => {
    expect(() => createAuth(options(privateKey, alg))).toThrow(
      "jwt.privateKey is not a PKCS#8 private key PEM. `npx @auth-ts/cli keygen` prints one."
    )
  })

  it("refuses a key of a kind it does not know", () => {
    const dsa = generateKeyPairSync("dsa", {
      modulusLength: 1024,
      divisorLength: 160,
      ...pkcs8
    }).privateKey

    expect(() => createAuth(options(dsa))).toThrow(
      "jwt.privateKey is a key of another kind, but jwt.alg is ES256, which needs an EC P-256 key."
    )
  })

  it("signs with a key that has blank lines around it", async () => {
    const auth = createAuth(options(`\n  ${keys.privateKeyPem}\n\n`))

    const response = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )

    expect(response.status).toBe(200)
  })

  it("names JWT_PRIVATE_KEY when its value does not decode", () => {
    vi.stubEnv("JWT_PRIVATE_KEY", "not a key")

    expect(() => createAuth(options())).toThrow(
      "JWT_PRIVATE_KEY is not a PKCS#8 private key PEM. `npx @auth-ts/cli keygen` prints one."
    )
  })
})
