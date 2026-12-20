import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEPLOYMENTS, MULTI_USER, openBrowser } from "../helpers/browser"

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const later = () => vi.setSystemTime(Date.now() + 1000)

describe("a response that reaches the browser late", () => {
  it.each(DEPLOYMENTS)(
    "keeps the same user's newer sign-in when a refresh that succeeded arrives after it %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      const refresh = browser.hold("get_access_token")
      const stale = browser.tab().getToken()
      await refresh.answered()

      later()
      const again = await browser.signIn("ada@example.com")
      const active = browser.activeToken()
      refresh.release()
      await stale

      expect(browser.refreshCookies()).toEqual([ada.user.id, ada.user.id])
      expect(browser.activeToken()).toBe(active)
      const page = browser.tab()
      expect(page.decodeToken((await page.getToken()) ?? "")?.claims.sid).toBe(
        page.decodeToken(again.token)?.claims.sid
      )
      expect(browser.activeToken()).toBe(active)
      expect((await browser.load())?.sub).toBe(ada.user.id)
      expect(browser.server.db.sessions()).toHaveLength(1)
    }
  )

  it.each(DEPLOYMENTS)(
    "keeps the same user's newer sign-in when a refresh that found nobody arrives after it %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      await browser.server.db.delete({ table: "sessions", where: {} })
      const refresh = browser.hold("get_access_token")
      const stale = browser.tab().getToken()
      await refresh.answered()

      later()
      const again = await browser.signIn("ada@example.com")
      const active = browser.activeToken()
      refresh.release()

      expect(await stale).toBeNull()
      expect(browser.refreshCookies()).toEqual([ada.user.id])
      const page = browser.tab()
      expect(page.decodeToken((await page.getToken()) ?? "")?.claims.sid).toBe(
        page.decodeToken(again.token)?.claims.sid
      )
      expect(browser.activeToken()).toBe(active)
    }
  )

  it.each(DEPLOYMENTS)(
    "keeps another user's newer sign-in when a refresh that found nobody arrives after it %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      await browser.signIn("ada@example.com")
      await browser.server.db.delete({ table: "sessions", where: {} })
      const refresh = browser.hold("get_access_token")
      const stale = browser.tab().getToken()
      await refresh.answered()

      later()
      const grace = await browser.signIn("grace@example.com")
      refresh.release()

      expect(await stale).toBeNull()
      expect(browser.refreshCookies()).toEqual([grace.user.id])
      expect((await browser.load())?.sub).toBe(grace.user.id)
      expect(browser.activeUser()).toBe(grace.user.id)
    }
  )

  it.each(DEPLOYMENTS)(
    "keeps another user's newer sign-in when a refresh that succeeded arrives after it %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      const refresh = browser.hold("get_access_token")
      const stale = browser.tab().getToken()
      await refresh.answered()

      later()
      const grace = await browser.signIn("grace@example.com")
      refresh.release()
      await stale

      expect(browser.activeUser()).toBe(grace.user.id)
      expect((await browser.load())?.sub).toBe(grace.user.id)
      if (!options.multiUser)
        expect(
          browser.server.db.sessions().map(({ userId }) => userId)
        ).toEqual([grace.user.id])
      else
        expect(browser.refreshCookies().sort()).toEqual(
          [ada.user.id, grace.user.id].sort()
        )
    }
  )

  it.each(DEPLOYMENTS)(
    "ends signed out when a refresh arrives after a sign-out %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      await browser.signIn("ada@example.com")
      const page = browser.tab()
      await page.getToken()
      const refresh = browser.hold("get_access_token")
      const stale = browser.tab().getToken()
      await refresh.answered()

      later()
      await page.signOut()
      refresh.release()
      await stale

      expect(await browser.load()).toBeNull()
      expect(browser.refreshCookies()).toEqual([])
      expect(browser.activeToken()).toBeUndefined()
      expect(browser.server.db.sessions()).toEqual([])
      expect(await browser.load()).toBeNull()
    }
  )

  it.each(
    DEPLOYMENTS.flatMap((deployment) =>
      ["ada@example.com", "grace@example.com"].map(
        (next) => [next, ...deployment] as const
      )
    )
  )(
    "keeps a newer sign-in by %s when a sign-out arrives after it %s",
    async (next, _, options, auth) => {
      const browser = await openBrowser(options, auth)
      await browser.signIn("ada@example.com")
      const page = browser.tab()
      await page.getToken()
      const late = browser.hold("sign_out")
      const leaving = page.signOut()
      await late.answered()

      later()
      const signedIn = await browser.signIn(next)
      late.release()
      await leaving.catch(() => {})

      expect(browser.refreshCookies()).toEqual([signedIn.user.id])
      const reloaded = browser.tab()
      expect(
        reloaded.decodeToken((await reloaded.getToken()) ?? "")?.claims.sid
      ).toBe(reloaded.decodeToken(signedIn.token)?.claims.sid)
      expect(browser.activeUser()).toBe(signedIn.user.id)
    }
  )

  it.each(MULTI_USER)(
    "leaves the switched-to user active when a refresh arrives after the switch %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      const grace = await browser.signIn("grace@example.com")
      const page = browser.tab()
      await page.getToken()
      const refresh = browser.hold("get_access_token")
      const stale = browser.tab().getToken()
      await refresh.answered()

      later()
      await page.switchUser({ userId: ada.user.id })
      refresh.release()
      await stale

      expect(browser.activeUser()).toBe(ada.user.id)
      expect((await browser.load())?.sub).toBe(ada.user.id)
      expect(grace.user.id).not.toBe(ada.user.id)
    }
  )

  it.each(MULTI_USER)(
    "leaves a user active who was switched away from and back while their refresh was on its way %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      const grace = await browser.signIn("grace@example.com")
      const page = browser.tab()
      await page.getToken()
      const refresh = browser.hold("get_access_token")
      const stale = browser.tab().getToken()
      await refresh.answered()

      later()
      await page.switchUser({ userId: ada.user.id })
      later()
      await page.switchUser({ userId: grace.user.id })
      refresh.release()
      await stale

      expect(browser.activeUser()).toBe(grace.user.id)
      expect((await browser.load())?.sub).toBe(grace.user.id)
    }
  )

  it.each(MULTI_USER)(
    "keeps the other user active when the first user's refresh arrives after a switch there and back and away again %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      const grace = await browser.signIn("grace@example.com")
      const page = browser.tab()
      await page.getToken()
      const refresh = browser.hold("get_access_token")
      const stale = browser.tab().getToken()
      await refresh.answered()

      for (const userId of [ada.user.id, grace.user.id, ada.user.id]) {
        later()
        await page.switchUser({ userId })
      }
      refresh.release()
      await stale

      expect(browser.activeUser()).toBe(ada.user.id)
      expect((await browser.load())?.sub).toBe(ada.user.id)
    }
  )

  it.each(MULTI_USER)(
    "keeps a user's newer sign-in when a switch to them arrives after it %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      await browser.signIn("grace@example.com")
      const page = browser.tab()
      await page.getToken()
      const late = browser.hold("switch_user")
      const switching = page.switchUser({ userId: ada.user.id })
      await late.answered()

      later()
      const again = await browser.signIn("ada@example.com")
      late.release()
      await switching.catch(() => {})

      const reloaded = browser.tab()
      expect(
        reloaded.decodeToken((await reloaded.getToken()) ?? "")?.claims.sid
      ).toBe(reloaded.decodeToken(again.token)?.claims.sid)
      expect(
        browser.refreshCookies().filter((id) => id === ada.user.id)
      ).toHaveLength(1)
    }
  )

  it.each(MULTI_USER)(
    "makes the switched-to user active when the switch arrives after a newer sign-in %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      await browser.signIn("grace@example.com")
      const page = browser.tab()
      await page.getToken()
      const late = browser.hold("switch_user")
      const switching = page.switchUser({ userId: ada.user.id })
      await late.answered()

      later()
      await browser.signIn("carol@example.com")
      late.release()
      await switching

      expect(browser.activeUser()).toBe(ada.user.id)
      expect((await browser.load())?.sub).toBe(ada.user.id)
      expect(page.decodeToken((await page.getToken()) ?? "")?.claims.sub).toBe(
        ada.user.id
      )
    }
  )

  it.each(MULTI_USER)(
    "agrees with the cookies when a sign-in arrives after a switch %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      await browser.signIn("grace@example.com")
      const page = browser.tab()
      await page.getToken()
      const late = browser.hold("verify_email_code_signin_email_code")
      const signingIn = browser.signIn("carol@example.com", page)
      await late.answered()

      later()
      await page.switchUser({ userId: ada.user.id })
      late.release()
      const carol = await signingIn

      expect(page.decodeToken(carol.token)?.claims.sub).toBe(carol.user.id)
      expect(browser.activeUser()).toBe(carol.user.id)
      expect((await browser.load())?.sub).toBe(carol.user.id)
      expect(page.decodeToken((await page.getToken()) ?? "")?.claims.sub).toBe(
        carol.user.id
      )
      expect(ada.user.id).not.toBe(carol.user.id)
    }
  )

  it.each(MULTI_USER)(
    "agrees with the cookies when a switch arrives after a sign-in in the same tab %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      await browser.signIn("grace@example.com")
      const page = browser.tab()
      await page.getToken()
      const late = browser.hold("switch_user")
      const switching = page.switchUser({ userId: ada.user.id })
      await late.answered()

      later()
      await browser.signIn("carol@example.com", page)
      late.release()
      await expect(switching).rejects.toThrow()

      const reloaded = (await browser.load())?.sub
      expect(reloaded).toBe(browser.activeUser())
      expect(page.decodeToken((await page.getToken()) ?? "")?.claims.sub).toBe(
        reloaded
      )
    }
  )

  it.each(MULTI_USER)(
    "agrees with the cookies when two switches arrive out of order %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      const grace = await browser.signIn("grace@example.com")
      await browser.signIn("carol@example.com")
      const page = browser.tab()
      await page.getToken()
      const late = browser.hold("switch_user")
      const first = page.switchUser({ userId: ada.user.id })
      await late.answered()

      later()
      await page.switchUser({ userId: grace.user.id })
      late.release()
      await expect(first).rejects.toThrow()

      const reloaded = (await browser.load())?.sub
      expect(reloaded).toBe(browser.activeUser())
      expect(page.decodeToken((await page.getToken()) ?? "")?.claims.sub).toBe(
        reloaded
      )
    }
  )
})
