import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  DEPLOYMENTS,
  MULTI_USER,
  OTHER_ORIGIN,
  openBrowser,
  SAME_ORIGIN
} from "../helpers/browser"
import { isHint } from "../helpers/request"
import { required } from "../helpers/required"

const DAY = 24 * 60 * 60 * 1000
const START = new Date("2026-01-01T09:00:00.000Z").getTime()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(START)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("a browser used once a day", () => {
  it.each(DEPLOYMENTS)(
    "stays signed in for three years %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")

      for (let day = 1; day <= 3 * 365; day += 1) {
        vi.setSystemTime(START + day * DAY)
        expect((await browser.load())?.sub, `day ${day}`).toBe(ada.user.id)
      }

      expect(browser.refreshCookies()).toEqual([ada.user.id])
      expect(browser.hints().map(({ userId }) => userId)).toEqual([ada.user.id])
    },
    60_000
  )

  it.each([
    required(SAME_ORIGIN[0], "deployment"),
    required(OTHER_ORIGIN[1], "deployment")
  ])(
    "stays signed in where a script's cookie lasts seven days %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth, {
        capScriptCookies: true
      })
      const ada = await browser.signIn("ada@example.com")

      for (let day = 1; day <= 3 * 365; day += 1) {
        vi.setSystemTime(START + day * DAY)
        expect((await browser.load())?.sub, `day ${day}`).toBe(ada.user.id)
      }
      vi.setSystemTime(Date.now() + 9 * DAY)

      expect(browser.hint()?.userId).toBe(ada.user.id)
      expect((await browser.load())?.sub).toBe(ada.user.id)
      expect(browser.hint()?.userId).toBe(ada.user.id)
      expect(browser.scriptWritten.filter(isHint)).toEqual([])
    },
    60_000
  )

  it.each(MULTI_USER)(
    "keeps a parked account it switches to now and then %s",
    async (_, options, auth) => {
      const browser = await openBrowser(
        { ...options, session: { ttl: "500d" } },
        auth
      )
      const ada = await browser.signIn("ada@example.com")
      const grace = await browser.signIn("grace@example.com")

      for (let day = 1; day <= 3 * 365; day += 1) {
        vi.setSystemTime(START + day * DAY)
        const page = browser.tab()
        expect(
          page.decodeToken((await page.getToken()) ?? "")?.claims.sub,
          `day ${day}`
        ).toBe(grace.user.id)
        if (day % 100 !== 0) continue
        await page.switchUser({ userId: ada.user.id })
        await page.switchUser({ userId: grace.user.id })
      }

      const page = browser.tab()
      await page.getToken()
      expect((await page.listUsers()).map(({ id }) => id).sort()).toEqual(
        [ada.user.id, grace.user.id].sort()
      )
    },
    60_000
  )
})

describe("a browser left unused", () => {
  it.each(DEPLOYMENTS)(
    "is signed out once the session lifetime has passed %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      await browser.signIn("ada@example.com")

      vi.setSystemTime(START + 9 * DAY)
      expect(await browser.load()).not.toBeNull()
      vi.setSystemTime(START + 19 * DAY + 60_000)
      expect(await browser.load()).toBeNull()

      expect(browser.refreshCookies()).toEqual([])
      expect(browser.server.db.sessions()).toHaveLength(1)
    }
  )

  it.each(MULTI_USER)(
    "drops a parked account whose session lifetime has passed %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      const grace = await browser.signIn("grace@example.com")

      for (let day = 1; day <= 11; day += 1) {
        vi.setSystemTime(START + day * DAY)
        expect((await browser.load())?.sub).toBe(grace.user.id)
      }

      const page = browser.tab()
      await page.getToken()
      expect((await page.listUsers()).map(({ id }) => id)).toEqual([
        grace.user.id
      ])
      await expect(
        page.switchUser({ userId: ada.user.id })
      ).rejects.toMatchObject({ code: "notFound" })
      expect((await browser.load())?.sub).toBe(grace.user.id)
    }
  )
})

describe("an app that only refreshes on its server", () => {
  const tokenRequest = (page: Request) =>
    new Request(page.url, {
      method: "POST",
      headers: {
        cookie: page.headers.get("cookie") ?? "",
        origin: new URL(page.url).origin,
        "content-type": "application/json"
      }
    })

  it("stays signed in for three years when it forwards the handler's cookies", async () => {
    const browser = await openBrowser()
    const ada = await browser.signIn("ada@example.com")
    const page = async (request: Request) => {
      const response = await browser.server.auth.handlers.getToken(
        tokenRequest(request)
      )
      const session = (await response.json()) as { user: { id: string } } | null
      const headers = new Headers()
      for (const cookie of response.headers.getSetCookie())
        headers.append("set-cookie", cookie)

      return new Response(session?.user.id ?? "nobody", { headers })
    }
    browser.asked.length = 0

    for (let day = 1; day <= 3 * 365; day += 1) {
      vi.setSystemTime(START + day * DAY)
      expect(await (await browser.navigate(page)).text(), `day ${day}`).toBe(
        ada.user.id
      )
    }

    expect(browser.asked).toEqual([])
    expect(browser.refreshCookies()).toEqual([ada.user.id])
    expect(browser.hint()?.userId).toBe(ada.user.id)
  }, 60_000)

  it("loses the cookie after 400 days when it only calls the function", async () => {
    const browser = await openBrowser()
    const ada = await browser.signIn("ada@example.com")
    const page = async (request: Request) => {
      const session = await browser.server.auth.getToken({
        headers: request.headers
      })

      return new Response(session?.user.id ?? "nobody")
    }
    const visit = async () => (await browser.navigate(page)).text()

    for (let day = 1; day < 400; day += 1) {
      vi.setSystemTime(START + day * DAY)
      expect(await visit(), `day ${day}`).toBe(ada.user.id)
    }
    vi.setSystemTime(START + 400 * DAY + 1000)

    expect(await visit()).toBe("nobody")
    expect(browser.refreshCookies()).toEqual([])
    expect(browser.server.db.sessions()).toHaveLength(1)
  }, 60_000)
})
