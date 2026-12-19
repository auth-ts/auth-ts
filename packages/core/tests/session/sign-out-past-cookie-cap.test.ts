import { afterEach, describe, expect, it, vi } from "vitest"
import { MAX_SESSIONS } from "../../src/shared/session-transport"
import { APP_ORIGIN, openBrowser } from "../helpers/browser"
import { refreshCookie } from "../helpers/request"

afterEach(() => vi.restoreAllMocks())

describe(`signing out ${MAX_SESSIONS + 1} users`, () => {
  it.each(["local", "global"] as const)(
    "%s scope clears every refresh cookie",
    async (scope) => {
      const browser = await openBrowser({ multiUser: true })
      for (let index = 0; index <= MAX_SESSIONS; index++)
        await browser.signIn(`user-${index}@example.com`)
      const planted = "planted.c2VjcmV0"
      browser.receive(
        `${refreshCookie("planted", planted)}=${planted}; Path=/; Secure; HttpOnly`
      )
      expect(browser.refreshCookies()).toHaveLength(MAX_SESSIONS + 1)

      await browser.tab().signOut({ scope })

      expect(browser.refreshCookies()).toEqual([])
      const refreshed = await fetch(`${APP_ORIGIN}/api/auth/token`, {
        method: "POST",
        headers: { "content-type": "application/json" }
      })
      expect(await refreshed.json()).toBeNull()
    },
    60_000
  )
})
