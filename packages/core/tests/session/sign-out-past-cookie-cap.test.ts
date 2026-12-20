import { afterEach, describe, expect, it, vi } from "vitest"
import {
  MAX_REFRESH_COOKIES,
  MAX_SESSIONS
} from "../../src/shared/session-transport"
import { APP_ORIGIN, openBrowser } from "../helpers/browser"
import { refreshCookie, valuesOf } from "../helpers/request"

afterEach(() => vi.restoreAllMocks())

describe(`signing out past ${MAX_REFRESH_COOKIES} refresh cookies`, () => {
  it.each(["local", "global"] as const)(
    "%s scope clears every refresh cookie",
    async (scope) => {
      const browser = await openBrowser({ multiUser: true })
      for (let index = 0; index < MAX_SESSIONS; index++)
        await browser.signIn(`user-${index}@example.com`)
      for (let index = MAX_SESSIONS; index <= MAX_REFRESH_COOKIES; index++) {
        const planted = `planted-${index}.c2VjcmV0`
        browser.receive(
          `${refreshCookie(`planted-${index}`, planted)}=${planted}; Path=/; Secure; HttpOnly`
        )
      }
      expect(browser.refreshCookies()).toHaveLength(MAX_REFRESH_COOKIES + 1)

      await browser.tab().signOut({ scope })

      expect(browser.refreshCookies()).toEqual([])
      const refreshed = await fetch(`${APP_ORIGIN}/api/auth/action`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "get_access_token", values: {} })
      })
      expect(await valuesOf(refreshed)).toBeNull()
    },
    60_000
  )
})
