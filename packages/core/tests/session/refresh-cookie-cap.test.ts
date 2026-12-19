import { describe, expect, it, vi } from "vitest"
import { MAX_REFRESH_COOKIES } from "../../src/shared/session-transport"
import { createTestServer } from "../helpers/create-test-server"
import {
  REFRESH_COOKIE,
  readSetCookies,
  refreshCookie,
  request
} from "../helpers/request"
import { required } from "../helpers/required"

type TestContext = Awaited<ReturnType<typeof createTestServer>>

const forged = Object.fromEntries(
  Array.from({ length: 200 }, (_, index) => {
    const token = `forged-${index}.c2VjcmV0`
    return [refreshCookie(`user-${index}`, token), token]
  })
)

async function signIn(context: TestContext) {
  await context.auth.handler(
    request("POST", "/api/auth/sign-in/send-code", {
      body: { emailAddress: "ada@example.com" }
    })
  )
  const response = await context.auth.handler(
    request("POST", "/api/auth/sign-in/code", {
      body: { code: required(context.sentCodes.at(-1), "code").code }
    })
  )
  const { user } = (await response.clone().json()) as { user: { id: string } }
  const cookies = Object.fromEntries(
    [...readSetCookies(response)].map(([name, { value }]) => [name, value])
  )

  return { user, cookies }
}

function sessionSelects(context: TestContext) {
  const selects = vi.spyOn(context.db, "select")
  return () =>
    selects.mock.calls.filter(([input]) => input.table === "sessions").length
}

describe("refresh cookies per request", () => {
  it(`reads at most ${MAX_REFRESH_COOKIES} of 200 forged cookies`, async () => {
    const context = await createTestServer({ multiUser: true })
    const count = sessionSelects(context)

    const response = await context.auth.handler(
      request("POST", "/api/auth/token", { cookies: forged })
    )

    expect(await response.json()).toBeNull()
    expect(count()).toBeLessThanOrEqual(MAX_REFRESH_COOKIES)
  })

  it.each([
    ["POST", "/api/auth/token"],
    ["GET", "/api/auth/users"],
    ["POST", "/api/auth/sign-out"]
  ])("keeps the active user's cookie on %s %s", async (method, path) => {
    const context = await createTestServer({ multiUser: true })
    const ada = await signIn(context)
    const cookies = { ...forged, ...ada.cookies }
    const token = await context.auth
      .handler(request("POST", "/api/auth/token", { cookies }))
      .then((response) => response.json() as Promise<{ token: string }>)
    const count = sessionSelects(context)

    const response = await context.auth.handler(
      request(method, path, { cookies, token: token.token })
    )

    expect(response.ok).toBe(true)
    expect(count()).toBeLessThanOrEqual(MAX_REFRESH_COOKIES + 1)
    if (path.endsWith("/users")) {
      const users = (await response.json()) as { id: string }[]
      expect(users.map(({ id }) => id)).toEqual([ada.user.id])
    }
    if (path.endsWith("/sign-out")) {
      expect(
        [...readSetCookies(response)].some(
          ([name, { attributes }]) =>
            name.startsWith(`${REFRESH_COOKIE}.`) &&
            attributes.includes("Max-Age=0")
        )
      ).toBe(true)
    }
  })
})
