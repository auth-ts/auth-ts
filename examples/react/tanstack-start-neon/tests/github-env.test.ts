import { generateKeyPairSync } from "node:crypto"
import { expect, it, vi } from "vitest"

// Runs the handler in this process
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  createServerFn: () => ({ handler: (handler: () => unknown) => handler })
}))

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

it("tells the pages whether GitHub is on", async () => {
  const off = await import("../src/lib/github-enabled")
  expect(await off.getGitHubEnabled()).toBe(false)

  vi.resetModules()
  vi.stubEnv("GITHUB_CLIENT_SECRET", "client-secret")
  const on = await import("../src/lib/github-enabled")
  expect(await on.getGitHubEnabled()).toBe(true)
})
