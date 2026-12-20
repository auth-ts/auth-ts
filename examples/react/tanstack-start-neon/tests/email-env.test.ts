import { generateKeyPairSync } from "node:crypto"
import { beforeEach, expect, it, vi } from "vitest"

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

beforeEach(() => vi.resetModules())

const post = (action: string, values: object) =>
  new Request("https://example.test/api/auth/action", {
    method: "POST",
    headers: {
      origin: "https://example.test",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json"
    },
    body: JSON.stringify({ action, values })
  })

it("starts without email or passwords outside development", async () => {
  vi.stubEnv("NODE_ENV", "production")
  const { auth } = await import("../src/lib/auth")
  const { getEmailEnabled } = await import("../src/lib/email-enabled")

  const code = await auth.handler(
    post("start_email_code_signin", { email: "ada@example.com" })
  )
  const password = await auth.handler(
    post("sign_in", {
      email: "ada@example.com",
      password: "a long enough password"
    })
  )

  expect(code.status).toBe(400)
  expect(await code.json()).toMatchObject({
    errorCode: "channel_not_configured"
  })
  expect(password.status).toBe(404)
  expect(await getEmailEnabled()).toBe(false)
})

it("logs emails and allows passwords in development", async () => {
  vi.stubEnv("NODE_ENV", "development")
  const { auth } = await import("../src/lib/auth")
  const { getEmailEnabled } = await import("../src/lib/email-enabled")

  expect(auth.config.password.enabled).toBe(true)
  expect(await getEmailEnabled()).toBe(true)
})
