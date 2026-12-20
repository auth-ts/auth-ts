import { describe, expect, it } from "vitest"
import { openBrowser } from "./browser"

describe("a malformed id", () => {
  it("in a refresh cookie signs out and clears it", async () => {
    await openBrowser()
    const { auth } = await import("../src/lib/auth")
    const planted = `__Host-auth-ts.refresh.${crypto.randomUUID()}.not-an-id`

    const response = await auth.handler(
      new Request("https://example.test/api/auth/action", {
        method: "POST",
        headers: {
          origin: "https://example.test",
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
          cookie: `${planted}=not-an-id.AAAA`
        },
        body: JSON.stringify({ action: "get_access_token", values: {} })
      })
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ values: null })
    expect(
      response.headers
        .getSetCookie()
        .some((cookie) => cookie.startsWith(`${planted}=;`))
    ).toBe(true)
  })

  it("names no passkey sign-in attempt", async () => {
    const { visit } = await openBrowser()

    const response = await visit("/api/auth/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "verify_passkey_signin_webauthn_signature",
        values: {
          passkeySigninAttemptId: "not-an-id",
          webauthnCredentialId: "AAAA",
          webauthnAuthenticatorData: "AAAA",
          webauthnClientDataJSON: "AAAA",
          webauthnSignature: "AAAA"
        }
      })
    })

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({
      errorCode: "passkey_signin_attempt_not_found"
    })
  })
})
