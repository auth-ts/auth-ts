import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEPLOYMENTS, MULTI_USER, openBrowser } from "../helpers/browser"
import { required } from "../helpers/required"

const HOUR = 60 * 60 * 1000

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const later = (ms = 1000) => vi.setSystemTime(Date.now() + ms)

describe("the active cookie", () => {
  it.each(DEPLOYMENTS)(
    "costs a signed-out visitor one request per page load and writes nothing %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)

      expect(await browser.load()).toBeNull()
      expect(await browser.load()).toBeNull()

      expect(browser.asked).toEqual(["get_access_token", "get_access_token"])
      expect(browser.activeToken()).toBeUndefined()
      expect(browser.refreshCookies()).toEqual([])
    }
  )

  it.each(MULTI_USER)(
    "answers a reload for the active account %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      await browser.signIn("ada@example.com")
      later()
      const grace = await browser.signIn("grace@example.com")

      expect(browser.activeUser()).toBe(grace.user.id)
      expect((await browser.load())?.sub).toBe(grace.user.id)
      expect((await browser.load())?.sub).toBe(grace.user.id)
    }
  )

  it.each(MULTI_USER)(
    "answers a reload after a switch for the switched-to account %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      later()
      await browser.signIn("grace@example.com")
      const page = browser.tab()

      await page.switchUser({ userId: ada.user.id })

      expect(browser.activeUser()).toBe(ada.user.id)
      expect((await browser.load())?.sub).toBe(ada.user.id)
      expect(page.decodeToken((await page.getToken()) ?? "")?.claims.sub).toBe(
        ada.user.id
      )
    }
  )

  it.each(MULTI_USER)(
    "moves to the most recently used account when the active user signs out %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      later()
      const grace = await browser.signIn("grace@example.com")
      later()
      const carol = await browser.signIn("carol@example.com")
      const page = browser.tab()
      later(2 * HOUR)
      await page.switchUser({ userId: ada.user.id })
      later()
      await page.switchUser({ userId: carol.user.id })

      await page.signOut({ userId: carol.user.id })

      expect(browser.activeUser()).toBe(ada.user.id)
      expect((await browser.load())?.sub).toBe(ada.user.id)
      expect(browser.refreshCookies().sort()).toEqual(
        [ada.user.id, grace.user.id].sort()
      )
    }
  )

  it.each(MULTI_USER)(
    "stays on the active user when another user signs out %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      later()
      const grace = await browser.signIn("grace@example.com")
      const active = browser.activeToken()

      await browser.tab().signOut({ userId: ada.user.id })

      expect(browser.activeToken()).toBe(active)
      expect((await browser.load())?.sub).toBe(grace.user.id)
    }
  )

  it.each(DEPLOYMENTS)(
    "is cleared with every session cookie when everyone signs out %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      await browser.signIn("ada@example.com")
      later()
      await browser.signIn("grace@example.com")

      await browser.tab().signOut()

      expect(browser.activeToken()).toBeUndefined()
      expect(browser.refreshCookies()).toEqual([])
      expect(await browser.load()).toBeNull()
    }
  )

  it.each(MULTI_USER)(
    "moves to another account when the active user deletes their account %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      later()
      await browser.signIn("grace@example.com")
      const page = browser.tab()

      await page.startUserDeletion()
      await page.sendIdentityCode()
      await page.verifyIdentity({
        code: required(browser.server.sentCodes.at(-1), "code").code
      })
      await page.deleteUser()

      expect(browser.activeUser()).toBe(ada.user.id)
      expect((await browser.load())?.sub).toBe(ada.user.id)
    }
  )

  it.each(MULTI_USER)(
    "falls back to the most recently used live account when the active session ended %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      later()
      const grace = await browser.signIn("grace@example.com")
      await browser.server.db.delete({
        table: "sessions",
        where: { userId: { eq: grace.user.id } }
      })

      expect((await browser.load())?.sub).toBe(ada.user.id)

      expect(browser.activeUser()).toBe(ada.user.id)
      expect(browser.refreshCookies()).toEqual([ada.user.id])
      expect((await browser.load())?.sub).toBe(ada.user.id)
    }
  )

  it.each(DEPLOYMENTS)(
    "answers null and clears both cookies when the active session ended and none is left %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      await browser.signIn("ada@example.com")
      await browser.server.db.delete({ table: "sessions", where: {} })

      expect(await browser.load()).toBeNull()

      expect(browser.activeToken()).toBeUndefined()
      expect(browser.refreshCookies()).toEqual([])
    }
  )

  it.each(DEPLOYMENTS)(
    "is written again by the next refresh when it went missing %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      const active = required(browser.activeToken(), "active cookie")
      browser.receive("__Host-auth-ts.refresh=; Path=/; Max-Age=0")

      expect((await browser.load())?.sub).toBe(ada.user.id)
      expect(browser.activeToken()).toBe(active)
    }
  )

  it.each(MULTI_USER)(
    "lists its account when the session's own cookie went missing %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      later()
      const page = browser.tab()
      const grace = await browser.signIn("grace@example.com", page)
      const sid = page.decodeToken(grace.token)?.claims.sid
      browser.receive(
        `__Host-auth-ts.refresh.${grace.user.id}.${sid}=; Path=/; Max-Age=0`
      )

      const users = await page.listUsers()

      expect(users.map(({ id }) => id).sort()).toEqual(
        [ada.user.id, grace.user.id].sort()
      )
    }
  )

  it.each(DEPLOYMENTS)(
    "refuses a guest sign-in when only it remains %s",
    async (_, options, auth) => {
      const browser = await openBrowser({ ...options, guest: true }, auth)
      const ada = await browser.signIn("ada@example.com")
      const sid = browser.tab().decodeToken(ada.token)?.claims.sid
      browser.receive(
        `__Host-auth-ts.refresh.${ada.user.id}.${sid}=; Path=/; Max-Age=0`
      )
      expect(browser.refreshCookies()).toEqual([])

      await expect(browser.tab().signInAsGuest()).rejects.toMatchObject({
        errorCode: "guest_requires_sign_out"
      })
    }
  )

  it.each(MULTI_USER)(
    "stays on the active user when another signs out and the active session's own cookie went missing %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      later()
      const page = browser.tab()
      const grace = await browser.signIn("grace@example.com", page)
      const sid = page.decodeToken(grace.token)?.claims.sid
      browser.receive(
        `__Host-auth-ts.refresh.${grace.user.id}.${sid}=; Path=/; Max-Age=0`
      )

      await page.signOut({ userId: ada.user.id })

      expect((await browser.load())?.sub).toBe(grace.user.id)
    }
  )

  it.each(MULTI_USER)(
    "keeps the account when switching away and its session's own cookie went missing %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      later()
      const page = browser.tab()
      const grace = await browser.signIn("grace@example.com", page)
      const sid = page.decodeToken(grace.token)?.claims.sid
      browser.receive(
        `__Host-auth-ts.refresh.${grace.user.id}.${sid}=; Path=/; Max-Age=0`
      )

      await page.switchUser({ userId: ada.user.id })

      expect(browser.refreshCookies().sort()).toEqual(
        [ada.user.id, grace.user.id].sort()
      )
      expect((await page.listUsers()).map(({ id }) => id).sort()).toEqual(
        [ada.user.id, grace.user.id].sort()
      )
      await page.switchUser({ userId: grace.user.id })
      expect((await browser.load())?.sub).toBe(grace.user.id)
    }
  )

  it.each(MULTI_USER)(
    "keeps the account when adding another and its session's own cookie went missing %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const page = browser.tab()
      const ada = await browser.signIn("ada@example.com", page)
      const sid = page.decodeToken(ada.token)?.claims.sid
      browser.receive(
        `__Host-auth-ts.refresh.${ada.user.id}.${sid}=; Path=/; Max-Age=0`
      )
      later()

      const grace = await browser.signIn("grace@example.com", page)

      expect(browser.refreshCookies().sort()).toEqual(
        [ada.user.id, grace.user.id].sort()
      )
      expect((await page.listUsers()).map(({ id }) => id).sort()).toEqual(
        [ada.user.id, grace.user.id].sort()
      )
      await page.switchUser({ userId: ada.user.id })
      expect((await browser.load())?.sub).toBe(ada.user.id)
    }
  )
})
