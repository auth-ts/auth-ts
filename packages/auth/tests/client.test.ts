import { afterEach, expect, expectTypeOf, test, vi } from "vitest"
import { createAuthClient } from "../src/client"
import { createTestApp } from "./helpers/app"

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

test("sends the ID of the auth session the page was loaded with", async () => {
  const fetch = respond({ ok: true, requestId: "a", values: {} })
  let authSessionId: string | undefined = "a"
  const client = createAuthClient({ fetch, getAuthSessionId: () => authSessionId })
  await client.sendAction("sign_out")
  authSessionId = undefined
  await client.sendAction("sign_out")

  expect(fetch.mock.calls.map(([, { body }]) => body)).toEqual([
    '{"action":"sign_out","authSessionId":"a","values":{}}',
    '{"action":"sign_out","values":{}}'
  ])
})

test("returns an error code, and throws when there is none", async () => {
  const failed = respond({ ok: false, requestId: "a", errorCode: "user_not_found" })
  const values = { emailAddress: "user@example.com", password: "" }

  expect(await createAuthClient({ fetch: failed }).sendAction("sign_in", values)).toEqual({
    ok: false,
    requestId: "a",
    errorCode: "user_not_found"
  })

  await expect(
    createAuthClient({ fetch: respond({}, 429) }).sendAction("sign_in", values)
  ).rejects.toThrow("Unexpected response status code 429")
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

  const checkTypes = async () => {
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
