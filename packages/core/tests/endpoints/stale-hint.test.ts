import { afterEach, describe, expect, it, vi } from "vitest"
import { OTHER_ORIGIN, openBrowser } from "../helpers/browser"
import { required } from "../helpers/required"

const DAY = 24 * 60 * 60 * 1000
const [bare, withHintDomain] = OTHER_ORIGIN.map(
  ([, options, auth]) => [options, auth] as const
)
const split = required(withHintDomain, "deployment")

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("a refresh that answers nobody is signed in", () => {
  it("costs a visitor whose session lapsed one request, then none", async () => {
    const browser = await openBrowser()
    const ada = await browser.signIn("ada@example.com")
    await browser.server.db.delete({ table: "sessions", where: {} })
    expect(browser.hint()?.userId).toBe(ada.user.id)
    browser.asked.length = 0

    expect(await browser.tab().getToken()).toBeNull()
    expect(browser.hints()).toEqual([])
    expect(browser.refreshCookies()).toEqual([])
    expect(await browser.tab().getToken()).toBeNull()
    expect(await browser.tab().getToken()).toBeNull()

    expect(browser.asked).toEqual(["/token"])
  })

  it("clears a hint the client could not, and then asks once per page load", async () => {
    const browser = await openBrowser(...split)
    const ada = await browser.signIn("ada@example.com")
    await browser.server.db.delete({ table: "sessions", where: {} })
    expect(browser.hint()?.userId).toBe(ada.user.id)
    browser.asked.length = 0

    const tab = browser.tab()
    expect(await tab.getToken()).toBeNull()
    expect(browser.hints()).toEqual([])
    expect(await tab.getToken()).toBeNull()
    expect(await tab.refresh()).toBeNull()
    expect(browser.asked).toEqual(["/token"])

    expect(await browser.tab().getToken()).toBeNull()
    expect(browser.asked).toEqual(["/token", "/token"])

    await browser.signIn("ada@example.com")
    expect(tab.decodeToken((await tab.getToken()) ?? "")?.claims.sub).toBe(
      ada.user.id
    )
  })

  it("asks once per page load about a hint nobody can delete", async () => {
    const browser = await openBrowser(...split)
    browser.receive(
      "auth-ts.hint.5=user.ada; Path=/; Domain=other.example.com; Max-Age=1000"
    )

    const tab = browser.tab()
    expect(await tab.getToken()).toBeNull()
    expect(await tab.getToken()).toBeNull()
    expect(await tab.refresh()).toBeNull()
    expect(browser.hint()?.userId).toBe("ada")
    expect(browser.asked).toEqual(["/token"])

    expect(await browser.tab().getToken()).toBeNull()
    expect(browser.asked).toEqual(["/token", "/token"])

    const ada = await browser.signIn("ada@example.com")
    expect(browser.hint()?.userId).toBe(ada.user.id)
    expect(tab.decodeToken((await tab.getToken()) ?? "")?.claims.sub).toBe(
      ada.user.id
    )
  })

  it.each([
    ["with cookie.hintDomain", ...split],
    ["without it", ...required(bare, "deployment")]
  ])(
    "asks once per page load when it sees no hint on another origin %s",
    async (_, options, auth) => {
      const browser = await openBrowser(options, auth)
      const tab = browser.tab()
      expect(await tab.getToken()).toBeNull()
      expect(await tab.getToken()).toBeNull()
      expect(await tab.refresh()).toBeNull()
      expect(browser.asked).toEqual(["/token"])

      expect(await browser.tab().getToken()).toBeNull()
      expect(browser.asked).toEqual(["/token", "/token"])

      const ada = await browser.signIn("ada@example.com", tab)
      expect((await tab.refresh())?.user.id).toBe(ada.user.id)
    }
  )

  it("stays quiet after signing out on another origin", async () => {
    const browser = await openBrowser(...split)
    await browser.signIn("ada@example.com")
    const tab = browser.tab()
    await tab.signOut()
    expect(browser.hints().map(({ value }) => value)).toEqual(["out"])
    browser.asked.length = 0

    expect(await browser.tab().getToken()).toBeNull()
    expect(browser.asked).toEqual([])
  })

  it("leaves a hint that says nobody alone", async () => {
    const browser = await openBrowser(...split)
    await browser.signIn("ada@example.com")
    await browser.tab().signOut()
    const [out] = browser.hints()

    const response = await browser.navigate((request) =>
      browser.server.auth.handlers.getToken(
        new Request(request.url, {
          method: "POST",
          headers: {
            cookie: request.headers.get("cookie") ?? "",
            origin: new URL(request.url).origin,
            "content-type": "application/json"
          }
        })
      )
    )

    expect(await response.json()).toBeNull()
    expect(browser.hints()).toEqual([out])
  })

  it.each([
    ["on one origin", [{}] as const],
    ["with cookie.hintDomain", split]
  ])(
    "stays signed in when a newer hint that says nobody is planted %s",
    async (_, [options, auth]) => {
      const browser = await openBrowser(options, auth)
      const ada = await browser.signIn("ada@example.com")
      browser.receive(
        "auth-ts.hint.4000000000000000=out; Path=/; Domain=evil.example.com; Max-Age=100000"
      )
      expect(browser.hint()?.value).toBe("out")

      expect((await browser.load())?.sub).toBe(ada.user.id)
      expect((await browser.load())?.sub).toBe(ada.user.id)
      await browser.signIn("ada@example.com")

      expect(browser.hint()).toMatchObject({
        stamp: 4000000000000001,
        userId: ada.user.id
      })
      expect((await browser.load())?.sub).toBe(ada.user.id)
    }
  )

  it("does not delete a hint that says nobody", async () => {
    const browser = await openBrowser()
    browser.receive("auth-ts.hint.9=out; Path=/; Max-Age=100000")
    browser.receive("auth-ts.hint.8=user.ada; Path=/; Max-Age=100000")
    browser.asked.length = 0

    expect(await browser.load()).toBeNull()
    expect(await browser.load()).toBeNull()

    expect(browser.asked).toEqual(["/token"])
    expect(browser.hints().map(({ name }) => name)).toEqual(["auth-ts.hint.9"])
  })

  it("keeps the hint while the server still answers with a parked user", async () => {
    const browser = await openBrowser({ multiUser: true })
    const ada = await browser.signIn("ada@example.com")
    const grace = await browser.signIn("grace@example.com")
    await browser.server.db.delete({
      table: "sessions",
      where: { userId: { eq: grace.user.id } }
    })
    const hint = browser.hint()

    expect((await browser.load())?.sub).toBe(ada.user.id)
    expect(browser.hint()).toEqual(hint)
    expect(hint?.userId).toBe(grace.user.id)
    expect(browser.refreshCookies()).toEqual([ada.user.id])
  })
})

describe("the hint a refresh renews", () => {
  it.each([
    ["on one origin", [{}] as const],
    ["with cookie.hintDomain", split]
  ])(
    "is the one the server wrote, under the same name %s",
    async (_, [options, auth]) => {
      vi.useFakeTimers({ toFake: ["Date"] })
      const browser = await openBrowser(options, auth)
      const script = vi.spyOn(globalThis.document, "cookie", "set")
      const ada = await browser.signIn("ada@example.com")
      const signedIn = browser.hint()

      vi.setSystemTime(Date.now() + 9 * DAY)
      expect((await browser.load())?.sub).toBe(ada.user.id)
      vi.setSystemTime(Date.now() + 399 * DAY)

      expect(browser.hint()).toEqual(signedIn)
      expect(browser.hints()).toHaveLength(1)
      expect(script).not.toHaveBeenCalled()
    }
  )

  it("lapses 400 days after the last refresh", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const browser = await openBrowser()
    await browser.signIn("ada@example.com")

    vi.setSystemTime(Date.now() + 9 * DAY)
    expect(await browser.load()).not.toBeNull()
    vi.setSystemTime(Date.now() + 400 * DAY + 1000)

    expect(browser.hints()).toEqual([])
  })
})
