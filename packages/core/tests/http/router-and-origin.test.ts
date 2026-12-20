import { describe, expect, it } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import { action, errorCodeOf, request } from "../helpers/request"

const send = (body: string, headers: Record<string, string> = {}) =>
  new Request("https://app.example.com/api/auth/action", {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin", ...headers },
    body: new TextEncoder().encode(body)
  })

describe("routing", () => {
  it("dispatches every action and route it serves", async () => {
    const { auth } = await createTestServer({
      guest: true,
      multiUser: true,
      openapi: true,
      jwks: { json: { keys: [] } }
    })

    for (const name of [
      "start_email_code_signin",
      "get_access_token",
      "verify_email_code_signin_email_code",
      "sign_out",
      "sign_out_all_devices",
      "update_user",
      "confirm_account_deletion",
      "issue_identity_verification_email_code",
      "verify_identity_verification_email_code",
      "confirm_session_revocation",
      "get_users",
      "switch_user",
      "sign_in_as_guest",
      "get_provider_access_token",
      "get_passkeys",
      "get_webauthn_credential_ids"
    ]) {
      const response = await auth.handler(action(name))
      expect([name, response.status]).not.toEqual([name, 404])
    }
    for (const path of ["/jwks", "/openapi.json", "/reference"]) {
      const response = await auth.handler(request("GET", `/api/auth${path}`))
      expect([path, response.status]).toEqual([path, 200])
    }
  })

  it("answers 404 for an unknown or unconfigured action", async () => {
    const { auth } = await createTestServer()

    for (const name of ["nope", "sign_in_as_guest", "get_users"]) {
      const response = await auth.handler(action(name))
      expect(response.status, name).toBe(404)
      expect(await response.json()).toEqual({
        requestId: expect.any(String),
        errorCode: "not_found"
      })
    }
  })

  it("answers a success with its values and the request id", async () => {
    const { auth } = await createTestServer({ guest: true })

    const response = await auth.handler(action("sign_in_as_guest"))

    expect(response.status).toBe(200)
    expect(Object.keys(await response.json())).toEqual(["requestId", "values"])
  })

  it.each([
    ["no body", ""],
    ["a body that is not JSON", "{"],
    ["no action", JSON.stringify({ values: {} })],
    [
      "an action that is not a string",
      JSON.stringify({ action: 1, values: {} })
    ],
    ["no values", JSON.stringify({ action: "sign_in_as_guest" })],
    [
      "values that are not an object",
      JSON.stringify({ action: "sign_in_as_guest", values: [] })
    ],
    [
      "a key beside action and values",
      JSON.stringify({ action: "sign_in_as_guest", values: {}, extra: 1 })
    ]
  ])("refuses %s as invalid_field", async (_, body) => {
    const { auth } = await createTestServer({ guest: true })

    const response = await auth.handler(
      send(body, { "content-type": "application/json" })
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
  })

  it("refuses unknown values keys as invalid_field", async () => {
    const { auth } = await createTestServer({ guest: true })

    const response = await auth.handler(
      action("start_email_code_signin", { email: "ada@example.com", extra: 1 })
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
  })

  it("tolerates a trailing slash", async () => {
    const { auth } = await createTestServer({
      jwks: { json: { keys: [] } }
    })
    expect((await auth.handler(request("GET", "/api/auth/jwks/"))).status).toBe(
      200
    )
  })

  it.each(["GET", "HEAD", "PUT", "DELETE"])(
    "answers 405 for %s on the action endpoint",
    async (method) => {
      const { auth } = await createTestServer()
      const response = await auth.handler(request(method, "/api/auth/action"))

      expect(response.status).toBe(405)
      expect(response.headers.get("allow")).toBe("POST")
      if (method !== "HEAD")
        expect(await errorCodeOf(response)).toBe("method_not_allowed")
    }
  )

  it("answers 405 for a route with the wrong method, not 404", async () => {
    const { auth } = await createTestServer({ jwks: { json: { keys: [] } } })
    const response = await auth.handler(request("POST", "/api/auth/jwks"))

    expect(response.status).toBe(405)
    expect(response.headers.get("allow")).toBe("GET, HEAD")
    expect(await errorCodeOf(response)).toBe("method_not_allowed")
  })

  it.each([
    ["the public key set", "/api/auth/jwks"],
    ["a route configuration turns off", "/api/auth/openapi.json"]
  ])("answers HEAD on %s as GET does, without a body", async (_, path) => {
    const { auth } = await createTestServer({
      jwks: { json: { keys: [] } }
    })

    const get = await auth.handler(request("GET", path))
    const head = await auth.handler(request("HEAD", path))

    expect(head.status).toBe(get.status)
    expect([...head.headers]).toEqual([...get.headers])
    expect(await head.text()).toBe("")
  })

  it("refuses HEAD on the provider callback, which writes", async () => {
    const { auth } = await createTestServer({
      baseURL: "https://app.example.com",
      providers: { github: { clientId: "id", clientSecret: "secret" } }
    })

    const response = await auth.handler(
      request("HEAD", "/api/auth/callback/github")
    )

    expect(response.status).toBe(405)
    expect(response.headers.get("allow")).toBe("GET")
  })

  it("refuses OPTIONS and answers no preflight, which is the app's CORS to do", async () => {
    const { auth } = await createTestServer()
    for (const path of ["/api/auth/action", "/api/auth/jwks"]) {
      const response = await auth.handler(
        request("OPTIONS", path, {
          headers: { "sec-fetch-site": "cross-site" }
        })
      )
      expect(response.ok).toBe(false)
      expect([...response.headers.keys()]).not.toContainEqual(
        expect.stringMatching(/^access-control-/)
      )
    }
  })

  it("keeps the router's 404 for an unknown path, whatever the method", async () => {
    const { auth } = await createTestServer()
    for (const method of ["GET", "POST", "DELETE"]) {
      const response = await auth.handler(request(method, "/api/auth/nope"))
      expect(response.status, method).toBe(404)
    }
  })

  it("answers a routing error before the origin and body checks", async () => {
    const { auth } = await createTestServer()
    const form = await auth.handler(
      new Request("https://app.example.com/api/auth/nope", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "sec-fetch-site": "same-origin"
        },
        body: "a=b"
      })
    )
    const foreign = await auth.handler(
      request("PUT", "/api/auth/jwks", {
        headers: {
          origin: "https://evil.example",
          "sec-fetch-site": "cross-site"
        }
      })
    )

    expect(form.status).toBe(404)
    expect(await form.json()).toEqual({
      errorCode: "not_found",
      requestId: expect.any(String)
    })
    expect(foreign.status).toBe(405)
    expect(foreign.headers.get("allow")).toBe("GET, HEAD")
    expect(foreign.headers.get("cache-control")).toBe(
      "no-cache, no-store, must-revalidate"
    )
    expect(await foreign.json()).toEqual({
      errorCode: "method_not_allowed",
      requestId: expect.any(String)
    })
  })

  it("404s anything outside the mount", async () => {
    const { auth } = await createTestServer()

    expect((await auth.handler(request("GET", "/somewhere-else"))).status).toBe(
      404
    )
  })

  it("keeps a percent-encoded slash inside one segment", async () => {
    const { auth } = await createTestServer({
      baseURL: "https://app.example.com"
    })

    expect(
      (
        await auth.handler(
          request("GET", "/api/auth/.well-known/openid-configuration")
        )
      ).status
    ).toBe(200)
    expect(
      (
        await auth.handler(
          request("GET", "/api/auth/.well-known%2Fopenid-configuration")
        )
      ).status
    ).toBe(404)
  })

  it("answers 404 for malformed percent-encoding instead of throwing or 500ing", async () => {
    const { auth } = await createTestServer()

    for (const path of [
      "/api/auth/%zz",
      "/api/auth/callback/%",
      "/api/auth/%E0%A4%A"
    ]) {
      const response = await auth.handler(request("GET", path))
      expect(response.status, path).toBe(404)
    }
  })

  it("honours a custom basePath, including one written with a trailing slash", async () => {
    const { auth } = await createTestServer({
      basePath: "/auth/",
      guest: true,
      jwks: { json: { keys: [] } }
    })

    expect(auth.config.basePath).toBe("/auth")
    expect((await auth.handler(request("GET", "/auth/jwks"))).status).toBe(200)
    expect(
      (
        await auth.handler(
          action("sign_in_as_guest", {}, { basePath: "/auth" })
        )
      ).status
    ).toBe(200)
    expect((await auth.handler(request("GET", "/api/auth/jwks"))).status).toBe(
      404
    )
    expect((await auth.handler(action("sign_in_as_guest"))).status).toBe(404)
  })
})

describe("origin check", () => {
  const guest = (headers: Record<string, string>, origin?: string) =>
    action("sign_in_as_guest", {}, { headers, origin })

  it("refuses a cross-site request, whatever its Origin claims", async () => {
    const { auth } = await createTestServer({
      guest: true,
      jwks: { json: { keys: [] } }
    })

    const refused = await auth.handler(
      guest({
        "sec-fetch-site": "cross-site",
        origin: "https://evil.example.com"
      })
    )
    expect(refused.status).toBe(403)
    expect(await errorCodeOf(refused)).toBe("forbidden_origin")

    expect(
      (
        await auth.handler(
          guest({ "sec-fetch-site": "cross-site", origin: "null" })
        )
      ).status
    ).toBe(403)

    expect(
      (
        await auth.handler(
          request("GET", "/api/auth/jwks", {
            headers: {
              "sec-fetch-site": "cross-site",
              origin: "https://evil.example.com"
            }
          })
        )
      ).status
    ).toBe(200)
  })

  it("refuses a request with no Sec-Fetch-Site and no Origin", async () => {
    const { auth } = await createTestServer({ guest: true })
    const bare = (headers: Record<string, string>) =>
      new Request("https://app.example.com/api/auth/action", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ action: "sign_in_as_guest", values: {} })
      })

    expect((await auth.handler(bare({}))).status).toBe(403)
    expect(
      (await auth.handler(bare({ "sec-fetch-site": "same-origin" }))).status
    ).toBe(200)
  })

  it("trusts same-origin over any Origin header, which a browser never contradicts", async () => {
    const { auth } = await createTestServer({ guest: true })
    expect(
      (
        await auth.handler(
          guest({
            "sec-fetch-site": "same-origin",
            origin: "https://evil.example.com"
          })
        )
      ).status
    ).toBe(200)
  })

  it("falls back to an allowlisted Origin for an older browser or a sibling origin", async () => {
    const sameOrigin = await createTestServer({ guest: true })
    expect(
      (
        await sameOrigin.auth.handler(
          guest({ "sec-fetch-site": "", origin: "https://app.example.com" })
        )
      ).status
    ).toBe(200)

    const proxied = await createTestServer({
      guest: true,
      baseURL: "https://auth.example.com"
    })
    expect(
      (
        await proxied.auth.handler(
          guest(
            {
              "sec-fetch-site": "same-site",
              origin: "https://auth.example.com"
            },
            "http://10.0.0.5:3000"
          )
        )
      ).status
    ).toBe(200)

    const crossOrigin = await createTestServer({
      guest: true,
      trustedOrigins: ["https://spa.example.com"]
    })
    expect(
      (
        await crossOrigin.auth.handler(
          guest({
            "sec-fetch-site": "same-site",
            origin: "https://spa.example.com"
          })
        )
      ).status
    ).toBe(200)
    expect(
      (
        await crossOrigin.auth.handler(
          guest({
            "sec-fetch-site": "same-site",
            origin: "https://other.example.com"
          })
        )
      ).status
    ).toBe(403)
  })

  it("never lets an app origin in trustedOrigins stand in for a browser's", async () => {
    const android = `android:apk-key-hash:${"A".repeat(43)}`
    const { auth } = await createTestServer({
      guest: true,
      trustedOrigins: [android, "myapp://callback", "https://spa.example.com"]
    })
    const from = async (origin: string, headers: Record<string, string> = {}) =>
      (
        await auth.handler(
          guest({ "sec-fetch-site": "cross-site", origin, ...headers })
        )
      ).status

    expect(await from("https://spa.example.com")).toBe(200)
    expect(await from("null")).toBe(403)
    expect(await from(android)).toBe(403)
    expect(await from(android, { "x-auth-transport": "bearer" })).toBe(403)
    expect(await from("https://other.example.com")).toBe(403)
  })

  it("ignores a forwarded origin unless the proxy headers are trusted", async () => {
    const { auth } = await createTestServer({ guest: true })

    expect(
      (
        await auth.handler(
          guest(
            {
              "sec-fetch-site": "cross-site",
              origin: "https://attacker.example.com",
              "x-forwarded-host": "attacker.example.com",
              "x-forwarded-proto": "https"
            },
            "http://10.0.0.5:3000"
          )
        )
      ).status
    ).toBe(403)
  })

  it("allows the forwarded origin once the proxy headers are trusted", async () => {
    const { auth } = await createTestServer({
      guest: true,
      trustedProxyHeaders: true
    })

    expect(
      (
        await auth.handler(
          guest(
            {
              "sec-fetch-site": "cross-site",
              origin: "https://app.example.com",
              "x-forwarded-host": "app.example.com",
              "x-forwarded-proto": "https"
            },
            "http://10.0.0.5:3000"
          )
        )
      ).status
    ).toBe(200)

    expect(
      (
        await auth.handler(
          guest(
            {
              "sec-fetch-site": "cross-site",
              origin: "https://attacker.example.com",
              "x-forwarded-host": "app.example.com",
              "x-forwarded-proto": "https"
            },
            "http://10.0.0.5:3000"
          )
        )
      ).status
    ).toBe(403)
  })

  it("requires a JSON utf-8 content type when one is sent", async () => {
    const { auth } = await createTestServer({ guest: true })
    const post = (headers: Record<string, string>, body: string) =>
      auth.handler(send(body, headers))
    const payload = JSON.stringify({
      action: "verify_email_code_signin_email_code",
      values: { code: "123456" }
    })

    const textPlain = await post({ "content-type": "text/plain" }, payload)
    expect(textPlain.status).toBe(415)
    expect(await errorCodeOf(textPlain)).toBe("unsupported_media_type")
    expect(
      (
        await post(
          { "content-type": "application/x-www-form-urlencoded" },
          "action=verify_email_code_signin_email_code&code=123456"
        )
      ).status
    ).toBe(415)
    expect(
      (
        await post(
          { "content-type": "application/json; charset=latin1" },
          payload
        )
      ).status
    ).toBe(415)

    expect(
      (await post({ "content-type": "application/json" }, payload)).status
    ).toBe(401)
    expect(
      (
        await post(
          { "content-type": "Application/JSON; charset=UTF-8" },
          payload
        )
      ).status
    ).toBe(401)
    expect(
      (await post({ "content-length": String(payload.length) }, payload)).status
    ).toBe(401)
    expect(
      (
        await post(
          {},
          JSON.stringify({ action: "sign_in_as_guest", values: {} })
        )
      ).status
    ).toBe(200)
  })
})

describe("caching", () => {
  it("marks every response uncacheable, except the public key set", async () => {
    const { auth } = await createTestServer({
      jwks: { json: { keys: [] } }
    })

    for (const refused of [
      await auth.handler(request("GET", "/api/auth/action")),
      await auth.handler(action("get_access_token"))
    ]) {
      expect(refused.headers.get("cache-control")).toBe(
        "no-cache, no-store, must-revalidate"
      )
    }

    const served = await auth.handler(request("GET", "/api/auth/jwks"))
    expect(served.headers.get("cache-control")).toBe("public, max-age=3600")
  })
})
