import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthOptions } from "../../src/core/auth-options"
import { createTestServer } from "../helpers/create-test-server"
import { refreshCookie, request } from "../helpers/request"
import { required } from "../helpers/required"

type TestContext = Awaited<ReturnType<typeof createTestServer>>

const DAY = 24 * 60 * 60 * 1000
const HINT = "auth-ts.hint"

afterEach(() => {
  vi.useRealTimers()
})

function browser(context: TestContext) {
  const jar = new Map<string, { value: string; expiresAt: number }>()
  const cookies = () =>
    Object.fromEntries(
      [...jar]
        .filter(([, cookie]) => cookie.expiresAt > Date.now())
        .map(([name, cookie]) => [name, cookie.value])
    )
  const apply = (response: Response) => {
    for (const setCookie of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = setCookie.split(";")
      const name = pair.slice(0, pair.indexOf("=")).trim()
      const maxAge = Number(
        attributes.join(";").match(/Max-Age=(\d+)/)?.[1] ?? Number.NaN
      )
      if (maxAge === 0) jar.delete(name)
      else
        jar.set(name, {
          value: decodeURIComponent(pair.slice(pair.indexOf("=") + 1).trim()),
          expiresAt: Number.isNaN(maxAge)
            ? Number.POSITIVE_INFINITY
            : Date.now() + maxAge * 1000
        })
    }
    return response
  }
  const send = (path: string, body?: unknown, token?: string) =>
    context.auth.handler(
      request("POST", `/api/auth${path}`, {
        cookies: cookies(),
        ...(body === undefined ? {} : { body }),
        ...(token ? { token } : {})
      })
    )
  const activeUser = async () => {
    const answer = (await apply(await send("/token")).json()) as {
      user: { id: string }
      token: string
    } | null
    return answer
  }

  return {
    cookies,
    apply,
    send,
    activeUser,
    async signIn(emailAddress: string) {
      await send("/sign-in/send-code", { emailAddress })
      const response = apply(
        await send("/sign-in/code", {
          code: required(context.sentCodes.at(-1), "code").code
        })
      )
      return (await response.json()) as { user: { id: string }; token: string }
    }
  }
}

describe("a token refresh and the active account", () => {
  it("leaves the switched-to account active when a refresh answers late", async () => {
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    const ada = await tab.signIn("ada@example.com")
    const grace = await tab.signIn("grace@example.com")

    const lateRefresh = await tab.send("/token")
    expect(
      ((await lateRefresh.clone().json()) as { user: { id: string } }).user.id
    ).toBe(grace.user.id)

    const switched = tab.apply(
      await tab.send("/users/switch", { userId: ada.user.id }, grace.token)
    )
    expect(switched.status).toBe(200)
    tab.apply(lateRefresh)

    expect(tab.cookies()[HINT]).toBe(ada.user.id)
    expect((await tab.activeUser())?.user.id).toBe(ada.user.id)
  })

  it("leaves the newly signed in account active when a refresh answers late", async () => {
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    await tab.signIn("ada@example.com")
    const lateRefresh = await tab.send("/token")
    const grace = await tab.signIn("grace@example.com")
    tab.apply(lateRefresh)

    expect((await tab.activeUser())?.user.id).toBe(grace.user.id)
  })

  it("keeps the replacing account signed in when a refresh answers late", async () => {
    const context = await createTestServer()
    const tab = browser(context)
    await tab.signIn("ada@example.com")
    const lateRefresh = await tab.send("/token")
    const grace = await tab.signIn("grace@example.com")
    tab.apply(lateRefresh)

    expect((await tab.activeUser())?.user.id).toBe(grace.user.id)
  })

  it("renews only the refreshed user's own cookie", async () => {
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    await tab.signIn("ada@example.com")
    const grace = await tab.signIn("grace@example.com")

    const refreshed = await tab.send("/token")

    expect(
      refreshed.headers.getSetCookie().map((cookie) => cookie.split("=")[0])
    ).toEqual([refreshCookie(grace.user.id)])
  })

  const deployments: Array<[string, Partial<AuthOptions>]> = [
    ["without multiUser", {}],
    ["with multiUser", { multiUser: true }],
    ["with cookie.hintDomain", { cookie: { hintDomain: "example.com" } }],
    [
      "with multiUser and cookie.hintDomain",
      { multiUser: true, cookie: { hintDomain: "example.com" } }
    ]
  ]
  it.each(deployments)(
    "keeps a single-account browser signed in across reloads %s",
    async (_, options) => {
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
      const context = await createTestServer(options)
      const tab = browser(context)
      const ada = await tab.signIn("ada@example.com")
      const start = Date.now()

      for (let day = 6; day <= 120; day += 6) {
        vi.setSystemTime(start + day * DAY)
        expect(tab.cookies()[HINT], `hint on day ${day}`).toBe(ada.user.id)
        expect((await tab.activeUser())?.user.id, `day ${day}`).toBe(
          ada.user.id
        )
      }
      expect(context.db.sessions()).toHaveLength(1)
    }
  )

  it("keeps the hint as long as a session that outlasts 400 days", async () => {
    const context = await createTestServer({ session: { ttl: "2y" } })
    const signedIn = await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    expect(signedIn.status).toBe(200)
    const response = await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: { code: required(context.sentCodes.at(-1), "code").code }
      })
    )

    const maxAges = response.headers
      .getSetCookie()
      .filter((cookie) =>
        /^(__Host-auth-ts\.refresh|auth-ts\.hint)/.test(cookie)
      )
      .map((cookie) => cookie.match(/Max-Age=(\d+)/)?.[1])
    expect(maxAges).toEqual(["63115200", "63115200"])
  })

  it("answers a hint that outlived its session with null and clears it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
    const context = await createTestServer()
    const tab = browser(context)
    const ada = await tab.signIn("ada@example.com")

    vi.setSystemTime(Date.now() + 11 * DAY)
    expect(tab.cookies()).toEqual({ [HINT]: ada.user.id })
    expect(await tab.activeUser()).toBeNull()
    expect(tab.cookies()).toEqual({})
  })
})
