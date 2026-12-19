import { generateKeyPairSync } from "node:crypto"
import { expect, it, vi } from "vitest"

vi.stubEnv(
  "JWT_PRIVATE_KEY",
  generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  }).privateKey
)
vi.stubEnv("GITHUB_CLIENT_ID", "client-id")
vi.stubEnv("GITHUB_CLIENT_SECRET", "")
vi.stubEnv("AUTH_SECRET", "an-auth-secret-of-thirty-two-chars")

it("starts with GitHub off when its client secret is empty", async () => {
  const { auth } = await import("../src/lib/auth")

  expect(auth.config.providers).toEqual({})
})
