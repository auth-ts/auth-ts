import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AuthNetworkError } from "../../src/client/lib/auth-error"
import { DEPLOYMENTS, MULTI_USER, openBrowser } from "../helpers/browser"

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const at = (time: number) => vi.setSystemTime(time)

async function switchDuringSignIn(
  options: Parameters<typeof openBrowser>[0],
  auth: string,
  { failRevoke = false, switchAnswersLast = false } = {}
) {
  const browser = await openBrowser(options, auth)
  const page = browser.tab()
  await browser.signIn("dave@example.com", page)
  at(Date.now() + 1000)
  const carol = await browser.signIn("carol@example.com", page)
  at(Date.now() + 1000)
  await browser.signIn("ada@example.com", page)
  const start = Date.now()
  const signIn = browser.hold("/sign-in/code")
  at(start + 10_000)
  const pending = browser.signIn("bob@example.com", page)
  await signIn.answered()
  at(start + 5000)
  const switched = browser.hold("/users/switch")
  const switching = page.switchUser({ userId: carol.user.id })
  await switched.answered()
  if (!switchAnswersLast) {
    switched.release()
    await switching
  }
  at(start + 20_000)
  if (failRevoke)
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(
      new TypeError("Failed to fetch")
    )
  signIn.release()
  if (switchAnswersLast) {
    await new Promise((resolve) => setTimeout(resolve, 50))
    switched.release()
    await switching
  }
  await expect(pending).rejects.toThrow()
  const bob = browser.server.db
    .users()
    .find(({ emailAddress }) => emailAddress === "bob@example.com")

  return { browser, page, carol, bob }
}

describe("a browser sign-in an account change superseded", () => {
  it.each(MULTI_USER)(
    "keeps the user a switch chose %s",
    async (_, options, auth) => {
      const { browser, carol, bob } = await switchDuringSignIn(options, auth)

      expect((await browser.load())?.sub).toBe(carol.user.id)
      expect((await browser.load())?.sub).toBe(carol.user.id)
      expect(browser.refreshCookies()).not.toContain(bob?.id)
      expect(
        browser.server.db.sessions().some(({ userId }) => userId === bob?.id)
      ).toBe(false)
    }
  )

  it.each(MULTI_USER)(
    "keeps the user a switch chose when the switch answers last %s",
    async (_, options, auth) => {
      const { browser, carol, bob } = await switchDuringSignIn(options, auth, {
        switchAnswersLast: true
      })

      expect((await browser.load())?.sub).toBe(carol.user.id)
      expect(browser.refreshCookies()).not.toContain(bob?.id)
    }
  )

  it.each(MULTI_USER)(
    "retries a failed revoke before the next refresh, keeping the switch %s",
    async (_, options, auth) => {
      const { browser, page, carol, bob } = await switchDuringSignIn(
        options,
        auth,
        { failRevoke: true }
      )

      expect((await page.refresh())?.user.id).toBe(carol.user.id)
      expect(browser.refreshCookies()).not.toContain(bob?.id)
      expect((await browser.load())?.sub).toBe(carol.user.id)
      expect(
        browser.server.db.sessions().some(({ userId }) => userId === bob?.id)
      ).toBe(false)
    }
  )

  it.each(DEPLOYMENTS)(
    "stays signed out when the revoke after a sign-out fails once %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const page = browser.tab()
      await browser.signIn("ada@example.com", page)
      const signIn = browser.hold("/sign-in/code")
      const pending = browser.signIn("bob@example.com", page)
      await signIn.answered()
      at(Date.now() + 1000)
      await page.signOut()
      vi.mocked(globalThis.fetch).mockRejectedValueOnce(
        new TypeError("Failed to fetch")
      )
      signIn.release()

      await expect(pending).rejects.toBeInstanceOf(AuthNetworkError)
      expect(await page.getToken()).toBeNull()
      expect(browser.refreshCookies()).toEqual([])
      expect(await browser.load()).toBeNull()
      expect(browser.server.db.sessions()).toEqual([])
    }
  )
})
