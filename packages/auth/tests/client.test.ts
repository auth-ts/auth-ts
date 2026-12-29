import { afterEach, expect, expectTypeOf, test, vi } from "vitest"
import { type AuthClientOptions, AuthRequestError, createAuthClient } from "../src/client"
import { advanceTime, createTestApp, signUp } from "./helpers/app"

afterEach(() => {
  vi.unstubAllGlobals()
})

const respond = (body: unknown, status = 200) =>
  vi.fn(async (_url: string, _init: RequestInit) => Response.json(body, { status }))

test("sends an action to /api/auth/action", async () => {
  const fetch = respond({ ok: true, requestId: "a", values: {} })
  vi.stubGlobal("fetch", fetch)
  const values = { emailAddress: "user@example.com" }
  expect(await createAuthClient().sendAction("start_signup", values)).toMatchObject({ ok: true })

  expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/auth/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ action: "start_signup", values })
  })
})

test("takes baseURL, basePath and fetch", async () => {
  const fetch = respond({ ok: true, requestId: "a", values: {} })
  const baseURL = "https://auth.example.com/"
  await createAuthClient({ baseURL, basePath: "/custom", fetch }).sendAction("sign_out")
  const [url, init] = fetch.mock.calls[0]!
  expect(url).toBe("https://auth.example.com/custom/action")
  expect(init.body).toBe('{"action":"sign_out","values":{}}')
})

test("sends the ID of the session the page was loaded with", async () => {
  const fetch = respond({ ok: true, requestId: "a", values: {} })
  let sessionId: string | undefined = "a"
  const client = createAuthClient({ fetch, getSessionId: () => sessionId })
  await client.sendAction("sign_out")
  sessionId = undefined
  await client.sendAction("sign_out")

  expect(fetch.mock.calls.map(([, { body }]) => body)).toEqual([
    '{"action":"sign_out","sessionId":"a","values":{}}',
    '{"action":"sign_out","values":{}}'
  ])
})

const catchError = async (fetch: AuthClientOptions["fetch"]): Promise<unknown> => {
  try {
    await createAuthClient({ fetch }).sendAction("sign_out")
  } catch (error) {
    return error
  }

  throw new Error("sendAction didn't throw")
}

test.each(["user_not_found", "rate_limited"])("returns the error code %s", async (errorCode) => {
  const failed = respond({ ok: false, requestId: "a", errorCode })
  const values = { emailAddress: "user@example.com", password: "" }

  expect(await createAuthClient({ fetch: failed }).sendAction("sign_in", values)).toEqual({
    ok: false,
    requestId: "a",
    errorCode
  })
})

test.each([304, 400, 403, 429, 500, 502])("throws an AuthRequestError for a %i", async (status) => {
  const error = await catchError(async () => new Response(null, { status }))
  expect(error).toBeInstanceOf(AuthRequestError)
  expect(error).toBeInstanceOf(Error)

  expect(error).toMatchObject({
    name: "AuthRequestError",
    message: `Unexpected response status code ${status}`,
    status
  })
})

test.each([429, 502])("cancels the unused body of a %i", async (status) => {
  const cancel = vi.fn()
  const body = new ReadableStream({ cancel })
  const error = await catchError(async () => new Response(body, { status }))
  expect(error).toMatchObject({ name: "AuthRequestError", status })
  expect(cancel).toHaveBeenCalledOnce()
})

test("a body that can't be cancelled doesn't hide the status", async () => {
  const locked = new ReadableStream()
  locked.getReader()

  const bodies = {
    empty: null,
    locked,
    failing: new ReadableStream({ cancel: () => Promise.reject(new Error("can't cancel")) }),
    throwing: new ReadableStream({
      cancel() {
        throw new Error("can't cancel")
      }
    }),
    broken: new ReadableStream({ start: (controller) => controller.error(new Error("broken")) }),
    neverFinishing: new ReadableStream({ cancel: () => new Promise(() => {}) })
  }

  for (const [name, body] of Object.entries(bodies)) {
    const response = new Response(null, { status: 502 })
    // A response can't be created with a locked body.
    Object.defineProperty(response, "body", { value: body })
    const error = await catchError(async () => response)
    expect(error, name).toBeInstanceOf(AuthRequestError)

    expect(error, name).toMatchObject({
      name: "AuthRequestError",
      message: "Unexpected response status code 502",
      status: 502
    })
  }
})

test("only cancels the body of a response that isn't 2xx", async () => {
  const response = Response.json({ ok: true, requestId: "a", values: {} })
  const cancel = vi.spyOn(response.body!, "cancel")
  const client = createAuthClient({ fetch: async () => response })
  expect(await client.sendAction("sign_out")).toEqual({ ok: true, requestId: "a", values: {} })
  expect(cancel).not.toHaveBeenCalled()
})

test("doesn't take a result from a response that isn't 2xx", async () => {
  const fetch = respond({ ok: true, requestId: "a", values: {} }, 502)
  expect(await catchError(fetch)).toBeInstanceOf(AuthRequestError)
})

test("sends a failed request only once, and throws the error from fetch", async () => {
  const failures = [
    new TypeError("Failed to fetch"),
    new DOMException("This operation was aborted", "AbortError"),
    "not an error"
  ]

  for (const failure of failures) {
    const custom = vi.fn(() => Promise.reject(failure))
    expect(await catchError(custom)).toBe(failure)
    expect(custom).toHaveBeenCalledOnce()

    const global = vi.fn(() => Promise.reject(failure))
    vi.stubGlobal("fetch", global)
    expect(await catchError(undefined)).toBe(failure)
    expect(global).toHaveBeenCalledOnce()
  }
})

test("throws the error from reading a body that isn't JSON", async () => {
  for (const body of ["<!doctype html>", ""]) {
    const error = await catchError(async () => new Response(body))
    expect(error).toBeInstanceOf(SyntaxError)
    expect(error).not.toBeInstanceOf(AuthRequestError)
  }
})

test.each([
  ["no values", { ok: true, requestId: "a", values: {} }],
  ["values", { ok: true, requestId: "a", values: { signupSessionId: "b" }, extra: [1] }],
  ["an error", { ok: false, requestId: "a", errorCode: "rate_limited", extra: null }],
  ["an error this version doesn't know", { ok: false, requestId: "a", errorCode: "new" }],
  [
    "a second step",
    {
      ok: false,
      requestId: "a",
      errorCode: "two_factor_required",
      twoFactorVerificationSessionId: "b"
    }
  ]
])("returns a result with %s unchanged", async (_name, result) => {
  expect(await createAuthClient({ fetch: respond(result) }).sendAction("sign_out")).toEqual(result)
})

test.each([
  null,
  true,
  1,
  "secret",
  [],
  {},
  { message: "secret" },
  { requestId: "a", values: {} },
  { ok: "true", requestId: "a", values: {} },
  { ok: 1, requestId: "a", values: {} },
  { ok: null, requestId: "a", errorCode: "secret" },
  { ok: true, values: {} },
  { ok: true, requestId: 1, values: {} },
  { ok: true, requestId: "a" },
  { ok: true, requestId: "a", values: null },
  { ok: true, requestId: "a", values: [] },
  { ok: true, requestId: "a", values: "secret" },
  { ok: true, requestId: "a", errorCode: "secret" },
  { ok: false, errorCode: "secret" },
  { ok: false, requestId: null, errorCode: "secret" },
  { ok: false, requestId: "a" },
  { ok: false, requestId: "a", errorCode: null },
  { ok: false, requestId: "a", errorCode: 1 },
  { ok: false, requestId: "a", values: {} }
])("throws a TypeError for JSON that isn't an action result: %j", async (body) => {
  const fetch = respond(body)
  const error = await catchError(fetch)
  expect(error).toBeInstanceOf(TypeError)
  // Always the same, so nothing from the response ends up in logs.
  expect(error).toMatchObject({ message: "The response isn't an action result" })
  expect((error as Error).cause).toBeUndefined()
  expect(fetch).toHaveBeenCalledOnce()
})

test("throws the error from reading a body that breaks off", async () => {
  const failure = new DOMException("This operation was aborted", "AbortError")
  const body = new ReadableStream({ start: (controller) => controller.error(failure) })
  expect(await catchError(async () => new Response(body))).toBe(failure)
})

test("tells the limit of an action from the limit for all requests", async () => {
  const app = await createTestApp({ methods: ["password"] })
  await signUp(app, app.openBrowser())
  const ip = "203.0.113.7"

  // Each IP address gets 100 requests and one more every second, so the clock is stopped.
  advanceTime(0)

  const client = createAuthClient({
    baseURL: "https://example.com",
    fetch(url, init) {
      const request = new Request(url, init)
      request.headers.set("Sec-Fetch-Site", "same-origin")
      request.headers.set("X-Real-IP", ip)
      return app.auth.handleRequest({ request })
    }
  })

  const errorCodes = new Set<string>()
  let error: unknown

  for (let i = 0; i <= 100 && error === undefined; i++) {
    try {
      const result = await client.sendAction("sign_in", {
        emailAddress: "user@example.com",
        password: "wrong password"
      })

      expect(result.requestId).toMatch(/^[a-z0-9]{32}$/)
      if (!result.ok) errorCodes.add(result.errorCode)
    } catch (thrown) {
      error = thrown
    }
  }

  expect([...errorCodes]).toEqual(["incorrect_password", "rate_limited"])
  expect(error).toBeInstanceOf(AuthRequestError)
  expect(error).toMatchObject({ status: 429 })
})

test("returns the request ID that the server logged", async () => {
  const app = await createTestApp({ logs: { actionResult: true } })
  const browser = app.openBrowser()

  const results = [
    await browser.sendAction("start_passkey_signin"),
    await browser.sendAction("start_signup", { emailAddress: "a" })
  ]

  expect(results.map(({ ok }) => ok)).toEqual([true, false])
  expect(results[0]!.requestId).toMatch(/^[a-z0-9]{32}$/)

  expect(results.map(({ requestId }) => requestId)).toEqual(
    app.logs.map(({ requestId }) => requestId)
  )
})

test("types each action", () => {
  const client = createAuthClient()

  expectTypeOf<AuthRequestError["status"]>().toEqualTypeOf<number>()

  const checkTypes = async () => {
    const error = new AuthRequestError(429)
    // @ts-expect-error the status can't be changed
    error.status = 200

    // @ts-expect-error the values are required
    await client.sendAction("sign_in")

    // @ts-expect-error the name has a typo
    await client.sendAction("signout")

    const result = await client.sendAction("start_passkey_signin")
    expectTypeOf(result.requestId).toEqualTypeOf<string>()

    if (result.ok) {
      expectTypeOf(result.values.webauthnChallenge).toEqualTypeOf<string>()
    } else {
      expectTypeOf(result.errorCode).toEqualTypeOf<"rate_limited" | "unexpected_error">()
    }
  }

  expect(checkTypes).toBeTypeOf("function")
})
