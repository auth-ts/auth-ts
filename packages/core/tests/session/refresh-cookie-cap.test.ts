import { describe, expect, it, vi } from "vitest"
import { MAX_REFRESH_COOKIES } from "../../src/shared/session-transport"
import { createTestServer } from "../helpers/create-test-server"
import {
  action,
  REFRESH_COOKIE,
  readSetCookies,
  refreshCookie,
  valuesOf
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
    action("start_email_code_signin", { email: "ada@example.com" })
  )
  const response = await context.auth.handler(
    action("verify_email_code_signin_email_code", {
      code: required(context.sentCodes.at(-1), "code").code
    })
  )
  const { user } = await valuesOf<{ user: { id: string } }>(response.clone())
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
      action("get_access_token", {}, { cookies: forged })
    )

    expect(await valuesOf(response)).toBeNull()
    expect(count()).toBeLessThanOrEqual(MAX_REFRESH_COOKIES)
  })

  it.each([["get_access_token"], ["get_users"], ["sign_out"]])(
    "keeps the active user's cookie on %s",
    async (name) => {
      const context = await createTestServer({ multiUser: true })
      const ada = await signIn(context)
      const cookies = { ...forged, ...ada.cookies }
      const token = await context.auth
        .handler(action("get_access_token", {}, { cookies }))
        .then((response) => valuesOf<{ token: string }>(response))
      const count = sessionSelects(context)

      const response = await context.auth.handler(
        action(name, {}, { cookies, token: token.token })
      )

      expect(response.ok).toBe(true)
      expect(count()).toBeLessThanOrEqual(MAX_REFRESH_COOKIES + 1)
      if (name === "get_users") {
        const users = await valuesOf<{ id: string }[]>(response)
        expect(users.map(({ id }) => id)).toEqual([ada.user.id])
      }
      if (name === "sign_out") {
        expect(
          [...readSetCookies(response)].some(
            ([name, { attributes }]) =>
              name.startsWith(`${REFRESH_COOKIE}.`) &&
              attributes.includes("Max-Age=0")
          )
        ).toBe(true)
      }
    }
  )
})
