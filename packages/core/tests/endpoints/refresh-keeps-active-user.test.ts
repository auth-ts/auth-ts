import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthOptions } from "../../src/core/auth-options"
import { createTestServer } from "../helpers/create-test-server"
import {
  hintOf,
  isHint,
  readSetCookies,
  refreshCookieUser,
  request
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

function cookiesIn(response: Response) {
  return Object.fromEntries(
    [...readSetCookies(response)].map(([name, { value }]) => [name, value])
  )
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

    expect(hintOf(tab.cookies())?.userId).toBe(ada.user.id)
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

  it("keeps the session of a user who signed in again when a switch to them answers late", async () => {
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    const ada = await tab.signIn("ada@example.com")
    const grace = await tab.signIn("grace@example.com")
    const lateSwitch = await tab.send(
      "/users/switch",
      { userId: ada.user.id },
      grace.token
    )
    expect(lateSwitch.status).toBe(200)

    await tab.signIn("ada@example.com")
    tab.apply(lateSwitch)

    expect((await tab.activeUser())?.user.id).toBe(ada.user.id)
  })

  it("re-sends only the answered user's cookie and hint when a refresh succeeds", async () => {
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

    const refreshed = await tab.send("/token")

    expect(await refreshed.clone().json()).not.toBeNull()
    const hint = required(hintOf(tab.cookies()), "hint")
    expect(hint.userId).toBe(grace.user.id)
    expect(refreshed.headers.getSetCookie()).toEqual([
      `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=34560000`,
      `${hint.name}=${hint.value}; Path=/; SameSite=Lax; Secure; Max-Age=34560000`
    ])
  })

  it.each([
    ["in the order they signed in", false],
    ["in the opposite order", true]
  ])(
    "answers the newest session when no hint arrives with the cookies %s",
    async (_, reversed) => {
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
      const context = await createTestServer({ multiUser: true })
      const tab = browser(context)
      const ask = async () => {
        const cookies = Object.entries(tab.cookies()).filter(
          ([name]) => !isHint(name)
        )
        const response = await context.auth.handler(
          request("POST", "/api/auth/token", {
            cookies: Object.fromEntries(reversed ? cookies.reverse() : cookies)
          })
        )
        return ((await response.json()) as { user: { id: string } }).user.id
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
    const cookies = Object.entries(tab.cookies()).filter(
      ([name]) => !isHint(name)
    )

    for (const order of [cookies, [...cookies].reverse()]) {
      const response = await context.auth.handler(
        request("POST", "/api/auth/token", {
          cookies: Object.fromEntries(order)
        })
      )
      expect(
        ((await response.json()) as { user: { id: string } }).user.id
      ).toBe(last?.userId)
    }
  })

  it("answers a user's newest live session when two of their cookies arrive", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
    const context = await createTestServer()
    const first = browser(context)
    const second = browser(context)
    const ada = await first.signIn("ada@example.com")
    vi.setSystemTime(Date.now() + 1000)
    const again = await second.signIn("ada@example.com")
    expect(context.db.sessions()).toHaveLength(2)
    const both = { ...first.cookies(), ...second.cookies() }
    const newest = required(
      Object.keys(second.cookies()).find((name) => !isHint(name)),
      "newest cookie"
    )

    const response = await context.auth.handler(
      request("POST", "/api/auth/token", { cookies: both })
    )

    const body = (await response.json()) as { token: string }
    expect(body.token.split(".")[1]).toBe(again.token.split(".")[1])
    expect(readSetCookies(response).get(newest)?.value).toBe(both[newest])
    const [older, newer] = [first, second].map(
      (tab) => required(hintOf(tab.cookies()), "hint").name
    )
    expect(
      response.headers.getSetCookie().filter((cookie) => isHint(cookie))
    ).toEqual([
      `${older}=; Path=/; SameSite=Lax; Secure; Max-Age=0`,
      `${newer}=${both[newer ?? ""]}; Path=/; SameSite=Lax; Secure; Max-Age=34560000`
    ])
    expect(response.headers.getSetCookie()).toHaveLength(3)
    expect(ada.user.id).toBe(again.user.id)
  })

  it("clears a dead cookie beside a user's live one, and only that", async () => {
    const context = await createTestServer()
    const tab = browser(context)
    await tab.signIn("ada@example.com")
    const lateRefresh = await tab.send("/token")
    await tab.signIn("ada@example.com")
    tab.apply(lateRefresh)
    const resurrected = Object.keys(tab.cookies())
    expect(resurrected.filter(isHint)).toHaveLength(2)
    expect(resurrected).toHaveLength(4)

    const response = await tab.send("/token")

    expect(await response.clone().json()).not.toBeNull()
    const written = readSetCookies(response)
    expect([...written.keys()].sort()).toEqual(resurrected.sort())
    expect(
      [...written.values()].filter(({ value }) => value === "")
    ).toHaveLength(2)
    tab.apply(response)
    expect((await tab.activeUser())?.user.id).toBeDefined()
    expect(Object.keys(tab.cookies())).toHaveLength(2)
  })

  it("supersedes a presented stamp far ahead of the clock at the next sign-in", async () => {
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    const ada = await tab.signIn("ada@example.com")
    const planted = "auth-ts.hint.4000000000000000"
    const sent = { ...tab.cookies(), [planted]: "out" }
    const sendCode = await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "grace@example.com" },
        cookies: sent
      })
    )
    const response = await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: { code: required(context.sentCodes.at(-1), "code").code },
        cookies: { ...sent, ...cookiesIn(sendCode) }
      })
    )
    const grace = ((await response.json()) as { user: { id: string } }).user

    const hints = [...readSetCookies(response)].filter(([name]) => isHint(name))
    expect(hints.map(([name, { value }]) => [name, value])).toEqual([
      [planted, ""],
      [required(hintOf(tab.cookies()), "hint").name, ""],
      ["auth-ts.hint.4000000000000001", `user.${grace.id}`]
    ])
    expect(ada.user.id).not.toBe(grace.id)
  })

  it("goes by the newest session when one stamp carries two values", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    const ada = await tab.signIn("ada@example.com")
    vi.setSystemTime(Date.now() + 1000)
    const grace = await tab.signIn("grace@example.com")
    const refresh = Object.entries(tab.cookies())
      .filter(([name]) => !isHint(name))
      .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    const ask = async (hints: string) => {
      const response = await context.auth.handler(
        request("POST", "/api/auth/token", {
          headers: { cookie: [...refresh, hints].join("; ") }
        })
      )
      return {
        user: ((await response.json()) as { user: { id: string } }).user.id,
        hints: response.headers.getSetCookie().filter(isHint)
      }
    }

    expect(await ask(`auth-ts.hint.5=user.${ada.user.id}`)).toEqual({
      user: ada.user.id,
      hints: [
        `auth-ts.hint.5=user.${ada.user.id}; Path=/; SameSite=Lax; Secure; Max-Age=34560000`
      ]
    })
    expect(
      await ask(`auth-ts.hint.5=user.${ada.user.id}; auth-ts.hint.5=out`)
    ).toEqual({ user: grace.user.id, hints: [] })
  })

  it.each([
    ["a leading zero", "auth-ts.hint.07"],
    ["no stamp", "auth-ts.hint"],
    ["seventeen digits", "auth-ts.hint.10000000000000000"],
    ["thousands of digits", `auth-ts.hint.${"9".repeat(3000)}`]
  ])("ignores a hint whose name has %s", async (_, name) => {
    const context = await createTestServer({ multiUser: true })
    const tab = browser(context)
    const ada = await tab.signIn("ada@example.com")
    const grace = await tab.signIn("grace@example.com")

    const response = await context.auth.handler(
      request("POST", "/api/auth/token", {
        cookies: { ...tab.cookies(), [name]: `user.${ada.user.id}` }
      })
    )

    expect(((await response.json()) as { user: { id: string } }).user.id).toBe(
      grace.user.id
    )
    expect(readSetCookies(response).has(name)).toBe(false)
  })

  it("keeps a user whose id is all separators active", async () => {
    const hostile = "out; auth-ts.hint.9=out, a.b%2E=c d"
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
    expect(hintOf(tab.cookies())?.userId).toBe(hostile)
    expect((await tab.activeUser())?.user.id).toBe(hostile)

    tab.apply(
      await tab.send("/users/switch", { userId: ada.user.id }, odd.token)
    )
    expect((await tab.activeUser())?.user.id).toBe(ada.user.id)
    const switched = required((await tab.activeUser())?.token, "token")
    tab.apply(await tab.send("/users/switch", { userId: hostile }, switched))

    expect(Object.keys(tab.cookies()).filter(isHint)).toHaveLength(1)
    expect((await tab.activeUser())?.user.id).toBe(hostile)
  })

  it("clears nothing when the store fails", async () => {
    const context = await createTestServer()
    const tab = browser(context)
    await tab.signIn("ada@example.com")
    vi.spyOn(context.db, "select").mockRejectedValue(new Error("unreachable"))

    const response = await tab.send("/token")

    expect(response.status).toBe(500)
    expect(response.headers.getSetCookie()).toEqual([])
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
    "keeps the session of a user who signed in again when their earlier refresh answers late %s",
    async (_, options) => {
      const context = await createTestServer(options)
      const tab = browser(context)
      const ada = await tab.signIn("ada@example.com")
      const lateRefresh = await tab.send("/token")
      expect(await lateRefresh.clone().json()).toMatchObject({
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
      const lateRefresh = await tab.send("/token")
      expect(await lateRefresh.clone().json()).toBeNull()

      const grace = await tab.signIn("grace@example.com")
      tab.apply(lateRefresh)

      expect(hintOf(tab.cookies())?.userId).toBe(grace.user.id)
      expect((await tab.activeUser())?.user.id).toBe(grace.user.id)
    }
  )

  it.each(deployments)(
    "keeps the new cookie of a user who signed in again when a refresh of their revoked session answers late %s",
    async (_, options) => {
      const context = await createTestServer(options)
      const tab = browser(context)
      await tab.signIn("ada@example.com")
      await context.db.delete({ table: "sessions", where: {} })
      const lateRefresh = await tab.send("/token")
      expect(await lateRefresh.clone().json()).toBeNull()

      await tab.signIn("ada@example.com")
      const signedIn = tab.cookies()
      tab.apply(lateRefresh)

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

  it("answers a session that lapsed with null and clears only its cookie", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
    const context = await createTestServer()
    const tab = browser(context)
    const ada = await tab.signIn("ada@example.com")
    const signedIn = tab.cookies()

    vi.setSystemTime(Date.now() + 11 * DAY)
    const lapsed = await tab.send("/token")

    expect(await lapsed.clone().json()).toBeNull()
    tab.apply(lapsed)
    expect(tab.cookies()).toEqual({})
    expect(hintOf(signedIn)?.userId).toBe(ada.user.id)
  })
})
