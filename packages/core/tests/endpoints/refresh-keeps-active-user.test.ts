import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthOptions } from "../../src/core/auth-options"
import { createTestServer } from "../helpers/create-test-server"
import {
  action,
  REFRESH_COOKIE,
  readSetCookies,
  refreshCookieUser,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"

type TestContext = Awaited<ReturnType<typeof createTestServer>>

const DAY = 24 * 60 * 60 * 1000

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
  const send = (name: string, values: object = {}, token?: string) =>
    context.auth.handler(
      action(name, values, { cookies: cookies(), ...(token ? { token } : {}) })
    )
  const activeUser = async () => {
    return valuesOf<{
      user: { id: string }
      token: string
    } | null>(apply(await send("get_access_token")))
  }

  return {
    cookies,
    apply,
    send,
    activeUser,
    async signIn(email: string) {
      await send("start_email_code_signin", { email })
      const response = apply(
        await send("verify_email_code_signin_email_code", {
          code: required(context.sentCodes.at(-1), "code").code
        })
      )
      return await valuesOf<{ user: { id: string }; token: string }>(response)
    }
  }
}

const isActive = (name: string) => name.split("=")[0] === REFRESH_COOKIE

function activeUserOf(cookies: Record<string, string>) {
  const active = cookies[REFRESH_COOKIE]
  const [copy] = Object.entries(cookies).find(
    ([name, value]) => !isActive(name) && value === active
  ) ?? [""]
  return active === undefined ? undefined : refreshCookieUser(copy)
}

function sessionCookies(cookies: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(cookies).filter(([name]) => !isActive(name))
  )
}

describe("a token refresh and the active account", () => {
  it("leaves the switched-to account active when a refresh answers late", async () => {
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    const ada = await tab.signIn("ada@example.com")
    const grace = await tab.signIn("grace@example.com")

    const lateRefresh = await tab.send("get_access_token")
    expect(
      (await valuesOf<{ user: { id: string } }>(lateRefresh.clone())).user.id
    ).toBe(grace.user.id)

    const switched = tab.apply(
      await tab.send("switch_user", { userId: ada.user.id }, grace.token)
    )
    expect(switched.status).toBe(200)
    tab.apply(lateRefresh)

    expect(activeUserOf(tab.cookies())).toBe(ada.user.id)
    expect((await tab.activeUser())?.user.id).toBe(ada.user.id)
  })

  it("leaves the newly signed in account active when a refresh answers late", async () => {
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    await tab.signIn("ada@example.com")
    const lateRefresh = await tab.send("get_access_token")
    const grace = await tab.signIn("grace@example.com")
    tab.apply(lateRefresh)

    expect((await tab.activeUser())?.user.id).toBe(grace.user.id)
  })

  it("keeps the replacing account signed in when a refresh answers late", async () => {
    const context = await createTestServer()
    const tab = browser(context)
    await tab.signIn("ada@example.com")
    const lateRefresh = await tab.send("get_access_token")
    const grace = await tab.signIn("grace@example.com")
    tab.apply(lateRefresh)

    expect((await tab.activeUser())?.user.id).toBe(grace.user.id)
  })

  it("keeps the session of a user who signed in again when a switch to them answers late", async () => {
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    const ada = await tab.signIn("ada@example.com")
    const grace = await tab.signIn("grace@example.com")
    const lateSwitch = await tab.send(
      "switch_user",
      { userId: ada.user.id },
      grace.token
    )
    expect(lateSwitch.status).toBe(200)

    await tab.signIn("ada@example.com")
    tab.apply(lateSwitch)

    expect((await tab.activeUser())?.user.id).toBe(ada.user.id)
  })

  it("re-sends only the answered session's cookie when a refresh succeeds", async () => {
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    await tab.signIn("ada@example.com")
    const grace = await tab.signIn("grace@example.com")
    const [name, value] = required(
      Object.entries(tab.cookies()).find(
        ([cookie]) => refreshCookieUser(cookie) === grace.user.id
      ),
      "grace's cookie"
    )

    const refreshed = await tab.send("get_access_token")

    expect(await valuesOf(refreshed.clone())).not.toBeNull()
    expect(refreshed.headers.getSetCookie()).toEqual([
      `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=34560000`
    ])
  })

  it("re-sends the active cookie too when the refresh records a use", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    await tab.signIn("ada@example.com")
    await tab.signIn("grace@example.com")
    const cookies = tab.cookies()
    const active = required(cookies[REFRESH_COOKIE], "active cookie")
    const [name] = required(
      Object.entries(cookies).find(
        ([cookie, value]) => !isActive(cookie) && value === active
      ),
      "its copy"
    )

    vi.setSystemTime(Date.now() + 61 * 60 * 1000)
    const refreshed = await tab.send("get_access_token")

    const value = encodeURIComponent(active)
    expect(refreshed.headers.getSetCookie()).toEqual([
      `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=34560000`,
      `${REFRESH_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=34560000`
    ])
  })

  it.each([
    ["in the order they signed in", false],
    ["in the opposite order", true]
  ])(
    "answers the most recently used session when no active cookie arrives %s",
    async (_, reversed) => {
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
      const context = await createTestServer({ multiUser: true })
      const tab = browser(context)
      const ask = async () => {
        const cookies = Object.entries(sessionCookies(tab.cookies()))
        const response = await context.auth.handler(
          action(
            "get_access_token",
            {},
            {
              cookies: Object.fromEntries(
                reversed ? cookies.reverse() : cookies
              )
            }
          )
        )
        return (await valuesOf<{ user: { id: string } }>(response)).user.id
      }
      const ada = await tab.signIn("ada@example.com")
      vi.setSystemTime(Date.now() + 1000)
      const grace = await tab.signIn("grace@example.com")
      vi.setSystemTime(Date.now() + 1000)
      const carol = await tab.signIn("carol@example.com")
      expect(await ask()).toBe(carol.user.id)

      vi.setSystemTime(Date.now() + 1000)
      await tab.signIn("ada@example.com")
      expect(await ask()).toBe(ada.user.id)

      await context.db.delete({
        table: "sessions",
        where: { userId: { eq: ada.user.id } }
      })
      expect(await ask()).toBe(carol.user.id)
      expect(grace.user.id).not.toBe(carol.user.id)
    }
  )

  it("goes by last use, not sign-in order, when no active cookie arrives", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    const ada = await tab.signIn("ada@example.com")
    vi.setSystemTime(Date.now() + 1000)
    await tab.signIn("grace@example.com")
    vi.setSystemTime(Date.now() + 1000)
    await context.db.update({
      table: "sessions",
      where: { userId: { eq: ada.user.id } },
      values: { updatedAt: new Date() }
    })

    const response = await context.auth.handler(
      action("get_access_token", {}, { cookies: sessionCookies(tab.cookies()) })
    )

    expect((await valuesOf<{ user: { id: string } }>(response)).user.id).toBe(
      ada.user.id
    )
  })

  it("breaks a tie between sessions of one instant by session id", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    await tab.signIn("ada@example.com")
    await tab.signIn("grace@example.com")
    const [last] = context.db
      .sessions()
      .sort((first, second) => (first.id < second.id ? 1 : -1))
    const cookies = Object.entries(sessionCookies(tab.cookies()))

    for (const order of [cookies, [...cookies].reverse()]) {
      const response = await context.auth.handler(
        action("get_access_token", {}, { cookies: Object.fromEntries(order) })
      )
      expect((await valuesOf<{ user: { id: string } }>(response)).user.id).toBe(
        last?.userId
      )
    }
  })

  it("answers a user's most recent live session when two of their cookies arrive", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
    const context = await createTestServer()
    const first = browser(context)
    const second = browser(context)
    const ada = await first.signIn("ada@example.com")
    vi.setSystemTime(Date.now() + 1000)
    const again = await second.signIn("ada@example.com")
    expect(context.db.sessions()).toHaveLength(2)
    const both = sessionCookies({ ...first.cookies(), ...second.cookies() })
    const newest = required(
      Object.keys(sessionCookies(second.cookies()))[0],
      "newest cookie"
    )

    const response = await context.auth.handler(
      action("get_access_token", {}, { cookies: both })
    )

    const body = await valuesOf<{ token: string }>(response)
    expect(body.token.split(".")[1]).toBe(again.token.split(".")[1])
    const written = readSetCookies(response)
    expect(written.get(newest)?.value).toBe(both[newest])
    expect(written.get(REFRESH_COOKIE)?.value).toBe(both[newest])
    expect(written.size).toBe(2)
    expect(ada.user.id).toBe(again.user.id)
  })

  it("renews only the active session's cookie when a dead one lies beside it", async () => {
    const context = await createTestServer()
    const tab = browser(context)
    await tab.signIn("ada@example.com")
    const lateRefresh = await tab.send("get_access_token")
    await tab.signIn("ada@example.com")
    tab.apply(lateRefresh)
    const active = required(tab.cookies()[REFRESH_COOKIE], "active cookie")
    expect(Object.keys(tab.cookies())).toHaveLength(3)

    const response = await tab.send("get_access_token")

    expect(await valuesOf(response.clone())).not.toBeNull()
    expect([...readSetCookies(response).values()]).toEqual([
      expect.objectContaining({ value: active })
    ])
    tab.apply(response)
    await tab.signIn("ada@example.com")
    expect(Object.keys(tab.cookies())).toHaveLength(2)
  })

  it("ignores a plain-named active cookie beside the __Host- one", async () => {
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    await tab.signIn("ada@example.com")
    const ada = required(tab.cookies()[REFRESH_COOKIE], "ada's token")
    const grace = await tab.signIn("grace@example.com")

    const response = await context.auth.handler(
      action(
        "get_access_token",
        {},
        { cookies: { "auth-ts.refresh": ada, ...tab.cookies() } }
      )
    )

    expect((await valuesOf<{ user: { id: string } }>(response)).user.id).toBe(
      grace.user.id
    )
  })

  it("keeps a user whose id is all separators active", async () => {
    const hostile = "out; auth-ts.refresh=out, a.b%2E=c d"
    const context = await createTestServer({
      multiUser: true,
      generateId: (table) =>
        table === "users" && context.db.rows("users").length === 1
          ? hostile
          : crypto.randomUUID()
    })
    const tab = browser(context)
    const ada = await tab.signIn("ada@example.com")
    const odd = await tab.signIn("odd@example.com")
    expect(odd.user.id).toBe(hostile)
    expect(activeUserOf(tab.cookies())).toBe(hostile)
    expect((await tab.activeUser())?.user.id).toBe(hostile)

    tab.apply(await tab.send("switch_user", { userId: ada.user.id }, odd.token))
    expect((await tab.activeUser())?.user.id).toBe(ada.user.id)
    const switched = required((await tab.activeUser())?.token, "token")
    tab.apply(await tab.send("switch_user", { userId: hostile }, switched))

    expect(activeUserOf(tab.cookies())).toBe(hostile)
    expect((await tab.activeUser())?.user.id).toBe(hostile)
  })

  it("clears nothing when the store fails", async () => {
    const context = await createTestServer()
    const tab = browser(context)
    await tab.signIn("ada@example.com")
    vi.spyOn(context.db, "select").mockRejectedValue(new Error("unreachable"))

    const response = await tab.send("get_access_token")

    expect(response.status).toBe(500)
    expect(response.headers.getSetCookie()).toEqual([])
  })

  const deployments: Array<[string, Partial<AuthOptions>]> = [
    ["without multiUser", {}],
    ["with multiUser", { multiUser: true }]
  ]
  it.each(deployments)(
    "keeps the session of a user who signed in again when their earlier refresh answers late %s",
    async (_, options) => {
      const context = await createTestServer(options)
      const tab = browser(context)
      const ada = await tab.signIn("ada@example.com")
      const lateRefresh = await tab.send("get_access_token")
      expect(await valuesOf(lateRefresh.clone())).toMatchObject({
        user: { id: ada.user.id }
      })

      await tab.signIn("ada@example.com")
      tab.apply(lateRefresh)

      expect(context.db.sessions()).toHaveLength(1)
      expect((await tab.activeUser())?.user.id).toBe(ada.user.id)
    }
  )

  it.each(deployments)(
    "keeps a newer sign-in when a refresh of a revoked session answers late %s",
    async (_, options) => {
      const context = await createTestServer(options)
      const tab = browser(context)
      await tab.signIn("ada@example.com")
      await context.db.delete({ table: "sessions", where: {} })
      const lateRefresh = await tab.send("get_access_token")
      expect(await valuesOf(lateRefresh.clone())).toBeNull()

      const grace = await tab.signIn("grace@example.com")
      tab.apply(lateRefresh)

      expect((await tab.activeUser())?.user.id).toBe(grace.user.id)
      expect(activeUserOf(tab.cookies())).toBe(grace.user.id)
    }
  )

  it.each(deployments)(
    "keeps the new cookie of a user who signed in again when a refresh of their revoked session answers late %s",
    async (_, options) => {
      const context = await createTestServer(options)
      const tab = browser(context)
      await tab.signIn("ada@example.com")
      await context.db.delete({ table: "sessions", where: {} })
      const lateRefresh = await tab.send("get_access_token")
      expect(await valuesOf(lateRefresh.clone())).toBeNull()

      const again = await tab.signIn("ada@example.com")
      const signedIn = tab.cookies()
      tab.apply(lateRefresh)

      expect(sessionCookies(tab.cookies())).toEqual(sessionCookies(signedIn))
      const reloaded = (await tab.activeUser())?.token ?? ""
      expect(reloaded.split(".")[1]).toBe(again.token.split(".")[1])
      expect(tab.cookies()).toEqual(signedIn)
    }
  )

  it.each(deployments)(
    "keeps a single-account browser signed in across reloads %s",
    async (_, options) => {
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
      const context = await createTestServer(options)
      const tab = browser(context)
      const ada = await tab.signIn("ada@example.com")
      const start = Date.now()

      for (let day = 6; day <= 3 * 366; day += 6) {
        vi.setSystemTime(start + day * DAY)
        expect((await tab.activeUser())?.user.id, `day ${day}`).toBe(
          ada.user.id
        )
      }
      expect(context.db.sessions()).toHaveLength(1)
    }
  )

  it("keeps both cookies as long as a session that outlasts 400 days", async () => {
    const context = await createTestServer({ session: { ttl: "2y" } })
    const signedIn = await context.auth.handler(
      action("start_email_code_signin", { email: "ada@example.com" })
    )
    expect(signedIn.status).toBe(200)
    const response = await context.auth.handler(
      action("verify_email_code_signin_email_code", {
        code: required(context.sentCodes.at(-1), "code").code
      })
    )

    const maxAges = response.headers
      .getSetCookie()
      .filter((cookie) => cookie.startsWith(REFRESH_COOKIE))
      .map((cookie) => cookie.match(/Max-Age=(\d+)/)?.[1])
    expect(maxAges).toEqual(["63115200", "63115200"])
  })

  it("answers a session that lapsed with null and clears its cookies", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
    const context = await createTestServer()
    const tab = browser(context)
    const ada = await tab.signIn("ada@example.com")
    expect(activeUserOf(tab.cookies())).toBe(ada.user.id)

    vi.setSystemTime(Date.now() + 11 * DAY)
    const lapsed = await tab.send("get_access_token")

    expect(await valuesOf(lapsed.clone())).toBeNull()
    tab.apply(lapsed)
    expect(tab.cookies()).toEqual({})

    const again = await tab.send("get_access_token")
    expect(await valuesOf(again)).toBeNull()
    expect(again.headers.getSetCookie()).toEqual([])
  })
})
