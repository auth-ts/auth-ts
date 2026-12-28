import { expect, test, vi } from "vitest"
import {
  advanceTime,
  allMethodsWithOAuth,
  createTestApp,
  expectOk,
  password,
  signUp,
  startOAuthSignin,
  type TestApp,
  getPageSessionIds
} from "./helpers/app"

const validBody = JSON.stringify({
  action: "start_signup",
  values: { emailAddress: "user@example.com" }
})

interface RequestOptions {
  url?: string
  method?: string
  headers?: Record<string, string | null>
  body?: BodyInit | null
}

async function send(app: TestApp, options: RequestOptions = {}): Promise<Response> {
  const { url = "https://example.com/api/auth/action", method = "POST", body = validBody } = options

  const headers = Object.entries({
    "Sec-Fetch-Site": "same-origin",
    "Content-Type": "application/json",
    ...options.headers
  }).filter((header): header is [string, string] => header[1] !== null)

  const request = new Request(url, {
    method,
    headers,
    ...(method === "POST" && { body, duplex: "half" })
  } as RequestInit)

  return await app.auth.handleRequest({ request })
}

test("only answers POST /api/auth/action", async () => {
  const app = await createTestApp()
  expect((await send(app)).status).toBe(200)
  expect((await send(app, { url: "https://example.com/api/auth/action/" })).status).toBe(200)
  expect((await send(app, { url: "https://example.com/api/auth/other" })).status).toBe(404)
  expect((await send(app, { url: "https://example.com/action" })).status).toBe(404)
  expect((await send(app, { method: "GET" })).status).toBe(404)
})

test("answers with JSON and a new request ID", async () => {
  const app = await createTestApp()
  const response = await send(app)
  expect(response.headers.get("Content-Type")).toContain("application/json")
  const first = (await response.json()) as { requestId: string }
  const second = (await (await send(app)).json()) as { requestId: string }

  expect(first).toEqual({
    ok: true,
    requestId: expect.stringMatching(/^[a-z2-9]{32}$/),
    values: { signupSessionId: expect.any(String) }
  })

  expect(second.requestId).not.toBe(first.requestId)
})

test("refuses requests from other sites", async () => {
  const app = await createTestApp({
    trustedOrigins: ["https://app.example.com", "tauri://localhost"]
  })

  const site = "Sec-Fetch-Site"
  expect((await send(app, { headers: { [site]: "cross-site" } })).status).toBe(403)
  expect((await send(app, { headers: { [site]: "same-site" } })).status).toBe(403)
  expect((await send(app, { headers: { [site]: "none" } })).status).toBe(403)
  expect((await send(app, { headers: { [site]: null } })).status).toBe(403)

  for (const origin of ["https://evil.com", "https://app.example.com.evil.com", "null"]) {
    const response = await send(app, { headers: { [site]: "cross-site", Origin: origin } })
    expect(response.status).toBe(403)
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull()
  }

  expect(app.emails).toEqual([])
})

test("accepts requests from trusted origins", async () => {
  const trustedOrigins = ["https://app.example.com/", "tauri://localhost"]
  const app = await createTestApp({ trustedOrigins })

  for (const origin of ["https://app.example.com", "tauri://localhost"]) {
    const headers = { "Sec-Fetch-Site": "same-site", Origin: origin }
    const preflight = await send(app, { method: "OPTIONS", headers })
    expect(preflight.status).toBe(204)
    const response = await send(app, { headers })
    expect(response.status).toBe(200)
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin)
    expect(response.headers.get("Access-Control-Allow-Credentials")).toBe("true")
    expect(response.headers.get("Vary")).toBe("Origin")
  }
})

test("only accepts JSON in UTF-8", async () => {
  const app = await createTestApp()
  const type = (value: string | null) => ({ headers: { "Content-Type": value } })
  expect((await send(app, type("application/json; charset=utf-8"))).status).toBe(200)
  expect((await send(app, type('Application/JSON; charset="UTF-8"'))).status).toBe(200)
  expect((await send(app, type("text/plain"))).status).toBe(415)
  expect((await send(app, type("application/json; charset=utf-16"))).status).toBe(415)
  const body = new TextEncoder().encode(validBody)
  expect((await send(app, { ...type(null), body })).status).toBe(415)
})

test.each([
  ["nothing", null],
  ["text that isn't JSON", "{"],
  ["an array", "[]"],
  ["null", "null"],
  ["no action", '{"values":{}}'],
  ["no values", '{"action":"sign_out"}'],
  ["an unknown action", '{"action":"nope","values":{}}'],
  ["the name of an object method", '{"action":"toString","values":{}}'],
  ["a missing value", '{"action":"start_signup","values":{}}'],
  ["a value of the wrong type", '{"action":"start_signup","values":{"emailAddress":1}}'],
  ["bytes that aren't UTF-8", new Uint8Array([0xff])]
])("refuses a body with %s", async (_, body) => {
  const app = await createTestApp()
  expect((await send(app, { body })).status).toBe(400)
})

test("reads at most 16 KiB", async () => {
  const app = await createTestApp()
  const encode = (size: number) => new TextEncoder().encode(validBody.padEnd(size))
  expect((await send(app, { body: encode(16 * 1024) })).status).toBe(200)
  expect((await send(app, { body: encode(16 * 1024 + 1) })).status).toBe(400)

  let chunkCount = 0

  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunkCount++
      controller.enqueue(new Uint8Array(4096).fill(32))
    }
  })

  expect((await send(app, { body: endless })).status).toBe(400)
  expect(chunkCount).toBeLessThan(10)
})

test("refuses a body that stops halfway", async () => {
  const app = await createTestApp()

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(validBody.slice(0, 10)))
    },
    pull(controller) {
      controller.error(new Error("connection closed"))
    }
  })

  expect((await send(app, { body })).status).toBe(400)
})

test("reads characters split between chunks", async () => {
  const app = await createTestApp()
  const bytes = new TextEncoder().encode(JSON.stringify({ ...JSON.parse(validBody), note: "é😀" }))

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      bytes.forEach((byte) => controller.enqueue(new Uint8Array([byte])))
      controller.close()
    }
  })

  expect((await send(app, { body })).status).toBe(200)
})

test("hides the reason for an unexpected error, and logs it", async () => {
  const app = await createTestApp({ rateLimit: false })
  await app.database.close()
  const response = await send(app)
  const { requestId, ...result } = (await response.json()) as Record<string, unknown>
  expect(result).toEqual({ ok: false, errorCode: "unexpected_error" })

  await expect(app.auth.getUser("user")).rejects.toThrow(
    /^unexpected error \(request ID: [a-z2-9]{32}\)$/
  )

  expect(app.logs).toMatchObject([
    { type: "action_internal_error", requestId, message: expect.stringContaining("not open") },
    { type: "request_error", action: "getUser", message: expect.stringContaining("not open") }
  ])
})

test("logs an unexpected error under the function that was called", async () => {
  const { auth, logs } = await createTestApp({
    methods: allMethodsWithOAuth,
    jwt: { key: "a session jwt secret with 32 characters" },
    setCookie: () => {}
  })

  // Every function that takes a request reads its URL first, and none of them expects this one.
  const request = { url: "not a URL", headers: new Headers() } as Request

  const names = Object.keys(auth).filter(
    (name) => name.startsWith("validateRequest") || name === "getDeviceSessions"
  ) as Extract<keyof typeof auth, `validateRequest${string}` | "getDeviceSessions">[]

  expect(names).toContain("validateRequestSessionJWT")

  for (const name of names) {
    await expect(auth[name](request), name).rejects.toThrow(/^unexpected error/)
    expect(logs.splice(0), name).toMatchObject([{ type: "request_error", action: name }])
  }
})

test("rejects TRACE requests with 404 and sets security headers", async () => {
  const app = await createTestApp({ methods: allMethodsWithOAuth })

  // Node's Fetch Request constructor forbids TRACE, so pass a Request-shaped object as a server runtime might.
  const traceRequest = {
    url: "https://example.com/api/auth/action",
    method: "TRACE",
    headers: new Headers({ "Sec-Fetch-Site": "same-origin" })
  } as Request

  const traceResponse = await app.auth.handleRequest({ request: traceRequest })
  expect(traceResponse.status).toBe(404)
  expect(traceResponse.headers.get("X-Content-Type-Options")).toBe("nosniff")
  expect(traceResponse.headers.get("Referrer-Policy")).toBe("no-referrer")

  expect(traceResponse.headers.get("Content-Security-Policy")).toBe(
    "default-src 'none'; frame-ancestors 'none'"
  )

  expect(traceResponse.headers.get("Cache-Control")).toBe("no-cache, no-store, must-revalidate")

  const actionResponse = await send(app)
  expect(actionResponse.status).toBe(200)
  expect(actionResponse.headers.get("Content-Type")).toBe("application/json; charset=utf-8")
  expect(actionResponse.headers.get("Cache-Control")).toBe("no-cache, no-store, must-revalidate")
  expect(actionResponse.headers.get("X-Content-Type-Options")).toBe("nosniff")
  expect(actionResponse.headers.get("Referrer-Policy")).toBe("no-referrer")

  expect(actionResponse.headers.get("Content-Security-Policy")).toBe(
    "default-src 'none'; frame-ancestors 'none'"
  )

  const preflight = await send(app, { method: "OPTIONS" })
  expect(preflight.status).toBe(204)
  expect(preflight.headers.get("X-Content-Type-Options")).toBe("nosniff")
  expect(preflight.headers.get("Referrer-Policy")).toBe("no-referrer")
  expect(preflight.headers.get("Content-Security-Policy")).toBeNull()
  expect(preflight.headers.get("Cache-Control")).toBeNull()

  const browser = app.openBrowser()
  const authUrl = await startOAuthSignin(browser)
  const callbackResponse = await browser.visit(app.provider.authorize(authUrl))
  expect(callbackResponse.status).toBe(302)
  expect(callbackResponse.headers.get("X-Content-Type-Options")).toBe("nosniff")
  expect(callbackResponse.headers.get("Referrer-Policy")).toBe("no-referrer")

  expect(callbackResponse.headers.get("Content-Security-Policy")).toBe(
    "default-src 'none'; frame-ancestors 'none'"
  )

  expect(callbackResponse.headers.get("Cache-Control")).toBe("no-cache, no-store, must-revalidate")
})

test("sets Clear-Site-Data cache header only on successful sign-out and account deletion", async () => {
  const app = await createTestApp({ session: { accountSwitching: true }, rateLimit: false })
  const browser = app.openBrowser()
  await signUp(app, browser, { emailAddress: "a@example.com" })
  await signUp(app, browser, { emailAddress: "b@example.com" })

  // Failed sign_out (no cookie) must NOT emit Clear-Site-Data.
  const failedSignOut = await send(app, {
    body: JSON.stringify({ action: "sign_out", values: {} })
  })

  expect(failedSignOut.headers.get("Clear-Site-Data")).toBeNull()

  // Regular action must NOT emit Clear-Site-Data.
  const regularResponse = await send(app)
  expect(regularResponse.headers.get("Clear-Site-Data")).toBeNull()

  const cookieHeader = () =>
    Array.from(browser.cookies, ([name, value]) => `${name}=${value}`).join("; ")

  // Successful sign_out sets Clear-Site-Data: "cache" (NOT "cookies", preserving sibling session).
  const signOutResponse = await send(app, {
    headers: { Cookie: cookieHeader() },
    body: JSON.stringify({ action: "sign_out", values: {} })
  })

  expect(signOutResponse.headers.get("Clear-Site-Data")).toBe('"cache"')
  browser.saveCookies(signOutResponse.headers)
  // Sibling account cookie is still present and valid.
  expect(await app.auth.getDeviceSessions(browser.openPage())).toHaveLength(1)

  // Sign back in and test sign_out_all_devices.
  await expectOk(browser.run("sign_in", { emailAddress: "a@example.com", password }))

  const signOutAllDevicesResponse = await send(app, {
    headers: { Cookie: cookieHeader() },
    body: JSON.stringify({ action: "sign_out_all_devices", values: {} })
  })

  expect(signOutAllDevicesResponse.headers.get("Clear-Site-Data")).toBe('"cache"')
  browser.saveCookies(signOutAllDevicesResponse.headers)

  // Sign back in and test sign_out_all_accounts.
  await expectOk(browser.run("sign_in", { emailAddress: "a@example.com", password }))

  const signOutAllAccountsResponse = await send(app, {
    headers: { Cookie: cookieHeader() },
    body: JSON.stringify({ action: "sign_out_all_accounts", values: {} })
  })

  expect(signOutAllAccountsResponse.headers.get("Clear-Site-Data")).toBe('"cache"')
  browser.saveCookies(signOutAllAccountsResponse.headers)

  // Sign in and test confirm_account_deletion.
  const deleteBrowser = app.openBrowser()
  await signUp(app, deleteBrowser, { emailAddress: "delete@example.com" })
  await expectOk(deleteBrowser.run("start_account_deletion"))
  await expectOk(deleteBrowser.run("verify_account_deletion_user_password", { password }))

  const deleteResponse = await send(app, {
    headers: {
      Cookie: Array.from(deleteBrowser.cookies, ([name, value]) => `${name}=${value}`).join("; ")
    },
    body: JSON.stringify({
      action: "confirm_account_deletion",
      values: getPageSessionIds(deleteBrowser)
    })
  })

  expect(deleteResponse.headers.get("Clear-Site-Data")).toBe('"cache"')
})

test("emits request_rejected logs when actionResult is enabled, and stays silent by default", async () => {
  const quietApp = await createTestApp({ methods: ["password"] })
  expect((await send(quietApp, { headers: { "Sec-Fetch-Site": "cross-site" } })).status).toBe(403)
  expect((await send(quietApp, { headers: { "Content-Type": "text/plain" } })).status).toBe(415)
  expect((await send(quietApp, { body: "{" })).status).toBe(400)
  expect(quietApp.logs).toEqual([])

  const app = await createTestApp({
    methods: ["password"],
    logs: { actionResult: true }
  })

  const ip = "203.0.113.10"

  expect(
    (await send(app, { headers: { "X-Real-IP": ip, "Sec-Fetch-Site": "cross-site" } })).status
  ).toBe(403)

  expect(
    (await send(app, { headers: { "X-Real-IP": ip, "Content-Type": "text/plain" } })).status
  ).toBe(415)

  expect((await send(app, { headers: { "X-Real-IP": ip }, body: "{" })).status).toBe(400)

  expect(
    (
      await send(app, {
        headers: { "X-Real-IP": ip },
        body: JSON.stringify({ action: "does_not_exist", values: {} })
      })
    ).status
  ).toBe(400)

  expect(
    (
      await send(app, {
        headers: { "X-Real-IP": ip },
        body: JSON.stringify({ action: "start_passkey_signin", values: {} })
      })
    ).status
  ).toBe(400)

  expect(
    (
      await send(app, {
        headers: { "X-Real-IP": ip },
        body: JSON.stringify({ action: "start_signup", values: { emailAddress: 123 } })
      })
    ).status
  ).toBe(400)

  // Each IP address gets 100 requests and one more every second, so the clock is stopped.
  advanceTime(0)

  for (let i = 0; i < 100; i++) {
    await send(app, { headers: { "X-Real-IP": "203.0.113.99" }, method: "OPTIONS" })
  }

  expect(
    (await send(app, { headers: { "X-Real-IP": "203.0.113.99" }, method: "OPTIONS" })).status
  ).toBe(429)

  const rejected = app.logs.filter(({ type }) => type === "request_rejected")

  expect(rejected).toEqual([
    {
      type: "request_rejected",
      timestamp: expect.any(Number),
      requestId: expect.any(String),
      clientIPAddress: ip,
      status: 403,
      reason: "untrusted_origin"
    },
    {
      type: "request_rejected",
      timestamp: expect.any(Number),
      requestId: expect.any(String),
      clientIPAddress: ip,
      status: 415,
      reason: "invalid_content_type"
    },
    {
      type: "request_rejected",
      timestamp: expect.any(Number),
      requestId: expect.any(String),
      clientIPAddress: ip,
      status: 400,
      reason: "invalid_request_body"
    },
    {
      type: "request_rejected",
      timestamp: expect.any(Number),
      requestId: expect.any(String),
      clientIPAddress: ip,
      status: 400,
      reason: "unknown_action"
    },
    {
      type: "request_rejected",
      timestamp: expect.any(Number),
      requestId: expect.any(String),
      clientIPAddress: ip,
      status: 400,
      reason: "disabled_action"
    },
    {
      type: "request_rejected",
      timestamp: expect.any(Number),
      requestId: expect.any(String),
      clientIPAddress: ip,
      status: 400,
      reason: "invalid_action_values"
    },
    {
      type: "request_rejected",
      timestamp: expect.any(Number),
      requestId: expect.any(String),
      clientIPAddress: "203.0.113.99",
      status: 429,
      reason: "rate_limited"
    }
  ])
})

test("rejects prototype-pollution payloads in body and action values", async () => {
  const app = await createTestApp({ logs: { actionResult: true } })

  expect(
    (
      await send(app, {
        body: '{"__proto__":{"action":"sign_out","values":{}}}'
      })
    ).status
  ).toBe(400)

  expect(
    (
      await send(app, {
        body: '{"action":"start_signup","values":{"__proto__":{"emailAddress":"user@example.com"},"constructor":"x","prototype":"y"}}'
      })
    ).status
  ).toBe(400)

  expect(({} as { action?: unknown }).action).toBeUndefined()
  expect(({} as { emailAddress?: unknown }).emailAddress).toBeUndefined()

  // Exercise inherited properties directly without mutating Object.prototype.
  const inheritedBody = Object.create({ action: "sign_out", values: {} }) as unknown
  const inheritedValues = Object.create({ emailAddress: "inherited@example.com" }) as unknown
  const parseSpy = vi.spyOn(JSON, "parse")

  try {
    parseSpy.mockReturnValueOnce(inheritedBody)
    expect((await send(app, { body: "{}" })).status).toBe(400)

    parseSpy.mockReturnValueOnce({ action: "start_signup", values: inheritedValues })
    expect((await send(app, { body: "{}" })).status).toBe(400)
  } finally {
    parseSpy.mockRestore()
  }
})
