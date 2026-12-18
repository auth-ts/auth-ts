import { describe, expect, it } from "vitest"
import { openBrowser } from "./browser"

describe("a malformed id", () => {
  it("in a refresh cookie signs out and clears it", async () => {
    await openBrowser()
    const { auth } = await import("../src/lib/auth")
    const planted = `__Host-auth-ts.refresh.${crypto.randomUUID()}.not-an-id`

    const response = await auth.handler(
      new Request("https://example.test/api/auth/token", {
        method: "POST",
        headers: {
          origin: "https://example.test",
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
          cookie: `${planted}=not-an-id.AAAA`
        },
        body: "{}"
      })
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toBeNull()
    expect(
      response.headers
        .getSetCookie()
        .some((cookie) => cookie.startsWith(`${planted}=;`))
    ).toBe(true)
  })

  it("names no passkey sign-in attempt", async () => {
    const { visit } = await openBrowser()

    const response = await visit("/api/auth/sign-in/passkey", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        passkeySigninAttemptId: "not-an-id",
        webauthnCredentialId: "AAAA",
        webauthnAuthenticatorData: "AAAA",
        webauthnClientDataJSON: "AAAA",
        webauthnSignature: "AAAA"
      })
    })

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({
      code: "passkeySigninAttemptNotFound"
    })
  })
})
