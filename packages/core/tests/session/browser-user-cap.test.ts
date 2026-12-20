import { afterEach, describe, expect, it, vi } from "vitest"
import { MAX_SESSIONS } from "../../src/shared/session-transport"
import { openBrowser } from "../helpers/browser"
import {
  action,
  readSetCookies,
  refreshCookieUser,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function fullBrowser(count = MAX_SESSIONS) {
  vi.useFakeTimers({ toFake: ["Date"] })
  const browser = await openBrowser({ multiUser: true })
  const handler = vi.spyOn(browser.server, "rawHandler")
  const signIn = async (index: number) => {
    vi.setSystemTime(Date.now() + 1000)
    await browser.signIn(`user-${index}@example.com`)
    return required(browser.activeUser(), "user")
  }
  const users: string[] = []
  for (let index = 0; index < count; index++) users.push(await signIn(index))
  const issued = async (userId: string) => {
    for (const { value } of handler.mock.results)
      for (const [name, cookie] of readSetCookies(await value))
        if (refreshCookieUser(name) === userId && cookie.value)
          return { [name]: cookie.value }
    throw new Error("No refresh cookie")
  }

  return { browser, users, signIn, issued }
}

describe(`a browser with ${MAX_SESSIONS} users`, { timeout: 60_000 }, () => {
  it("signs the least recently used user out on a new sign-in", async () => {
    const { browser, users, signIn, issued } = await fullBrowser()
    const oldest = required(users[0], "oldest")
    const cookie = await issued(oldest)

    const newest = await signIn(MAX_SESSIONS)

    expect(browser.refreshCookies()).toHaveLength(MAX_SESSIONS)
    expect(browser.refreshCookies()).not.toContain(oldest)
    expect(browser.refreshCookies()).toContain(newest)
    const refreshed = await browser.server.auth.handler(
      action("get_access_token", {}, { cookies: cookie })
    )
    expect(await valuesOf(refreshed)).toBeNull()
    expect(
      browser.server.db.sessions().filter(({ userId }) => userId === oldest)
    ).toEqual([])
  })

  it("goes by last use, not sign-in order", async () => {
    const { browser, users, signIn } = await fullBrowser()
    const [oldest = "", next = ""] = users
    await browser.server.db.update({
      table: "sessions",
      where: { userId: { eq: oldest } },
      values: { updatedAt: new Date(Date.now() + 1000) }
    })

    await signIn(MAX_SESSIONS)

    expect(browser.refreshCookies()).toHaveLength(MAX_SESSIONS)
    expect(browser.refreshCookies()).toContain(oldest)
    expect(browser.refreshCookies()).not.toContain(next)
  })

  it("keeps the active user", async () => {
    const { browser, users, signIn } = await fullBrowser()
    const [oldest = "", next = ""] = users
    await browser.tab().switchUser({ userId: oldest })

    await signIn(MAX_SESSIONS)

    expect(browser.refreshCookies()).toContain(oldest)
    expect(browser.refreshCookies()).not.toContain(next)
  })

  it.each(["local", "global"] as const)(
    "%s sign-out ends every session after overlapping sign-ins",
    async (scope) => {
      const { browser, issued } = await fullBrowser(MAX_SESSIONS - 1)
      const held = browser.hold("verify_email_code_signin_email_code")
      const first = browser.signIn(`user-${MAX_SESSIONS - 1}@example.com`)
      await held.answered()
      await browser.signIn(`user-${MAX_SESSIONS}@example.com`)
      held.release()
      await first
      expect(browser.refreshCookies()).toHaveLength(MAX_SESSIONS + 1)
      const cookies = await Promise.all(browser.refreshCookies().map(issued))

      await browser.tab().signOut({ scope })

      expect(browser.server.db.sessions()).toEqual([])
      for (const cookie of cookies) {
        const refreshed = await browser.server.auth.handler(
          action("get_access_token", {}, { cookies: cookie })
        )
        expect(await valuesOf(refreshed)).toBeNull()
      }
    }
  )

  it("drops nobody when a user here signs in again", async () => {
    const { browser, users, signIn } = await fullBrowser()

    const again = await signIn(0)

    expect(again).toBe(users[0])
    expect([...browser.refreshCookies()].sort()).toEqual([...users].sort())
    expect(browser.server.db.sessions()).toHaveLength(MAX_SESSIONS)
  })
})
