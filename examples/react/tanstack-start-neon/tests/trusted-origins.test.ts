import { generateKeyPairSync } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { TRUSTED_ORIGINS } from "../src/lib/trusted-origins"

vi.stubEnv(
  "JWT_PRIVATE_KEY",
  generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  }).privateKey
)
vi.stubEnv("VITE_NEON_DATA_API_URL", "https://data-api.example.test")
const { auth } = await import("../src/lib/auth")
const { startInstance } = await import("../src/start")
const { requestMiddleware } = await startInstance.getOptions()
const cors = requestMiddleware?.[0]?.options.server

const UNLISTED = "https://unlisted.example.test"

function preflight(origin: string) {
  const next = vi.fn(async () => ({ response: new Response("next") }))

  return Promise.resolve(
    cors?.({
      next,
      request: new Request("https://example.test/api/auth/sign-in/send-code", {
        method: "OPTIONS",
        headers: { origin, "access-control-request-method": "POST" }
      })
    } as never)
  ).then((result) => ({ result: result as unknown, next }))
}

function sendCode(origin: string) {
  return auth.handler(
    new Request("https://example.test/api/auth/sign-in/send-code", {
      method: "POST",
      headers: {
        origin,
        "sec-fetch-site": "cross-site",
        "content-type": "application/json"
      },
      body: "{}"
    })
  )
}

describe("trusted origins", () => {
  it("lists at least one origin", () => {
    expect(TRUSTED_ORIGINS.length).toBeGreaterThan(0)
  })

  it.each(TRUSTED_ORIGINS)(
    "%s passes preflight and the origin check",
    async (origin) => {
      const { result, next } = await preflight(origin)
      expect(next).not.toHaveBeenCalled()
      expect(result).toBeInstanceOf(Response)
      const response = result as Response
      expect(response.status).toBe(204)
      expect(response.headers.get("access-control-allow-origin")).toBe(origin)
      expect(response.headers.get("access-control-allow-credentials")).toBe(
        "true"
      )

      const answer = await sendCode(origin)
      expect(answer.status).toBe(400)
      expect(await answer.json()).toMatchObject({ code: "invalidField" })
    }
  )

  it("refuses an unlisted origin in both places", async () => {
    const { result, next } = await preflight(UNLISTED)
    expect(next).toHaveBeenCalledOnce()
    expect(result).not.toBeInstanceOf(Response)

    const answer = await sendCode(UNLISTED)
    expect(answer.status).toBe(403)
    expect(await answer.json()).toMatchObject({ code: "forbiddenOrigin" })
  })
})

describe("cors middleware", () => {
  it.each([TRUSTED_ORIGINS[0], UNLISTED, null])(
    "varies a GET by origin for %s",
    async (origin) => {
      const result = (await cors?.({
        next: async () => ({ response: new Response("ok") }),
        request: new Request("https://example.test/api/auth/jwks", {
          headers: origin ? { origin } : {}
        })
      } as never)) as { response: Response }
      expect(result.response.headers.get("vary")).toBe("origin")
    }
  )
})
