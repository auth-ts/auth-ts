import { generateKeyPairSync } from "node:crypto"
import { expect, it, vi } from "vitest"

vi.stubEnv("NODE_ENV", "production")
vi.stubEnv(
  "JWT_PRIVATE_KEY",
  generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  }).privateKey
)
const { auth } = await import("../src/lib/auth")

it("fails a code request outside development", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {})

  const response = await auth.handler(
    new Request("https://example.test/api/auth/sign-in/send-code", {
      method: "POST",
      headers: {
        origin: "https://example.test",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json"
      },
      body: JSON.stringify({ emailAddress: "ada@example.com" })
    })
  )

  expect(response.status).toBe(500)
  expect(logged.mock.calls.join("\n")).toContain(
    "No email sender is configured."
  )
})
