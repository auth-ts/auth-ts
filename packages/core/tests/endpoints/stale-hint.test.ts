import { afterEach, describe, expect, it, vi } from "vitest"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import type { AuthOptions } from "../../src/core/auth-options"
import { hintedUser } from "../../src/shared/hint-cookie"
import { createTestServer } from "../helpers/create-test-server"
import { required } from "../helpers/required"

const origin = "https://app.example.com"
const HINT = "auth-ts.hint"
const split: [Partial<AuthOptions>, string] = [
  { cookie: { hintDomain: "example.com" }, trustedOrigins: [origin] },
  "https://auth.example.com"
]
const deployments: Array<[string, Partial<AuthOptions>, string]> = [
  ["without multiUser", {}, origin],
  ["with multiUser", { multiUser: true }, origin],
  ["on another origin with cookie.hintDomain", ...split]
]

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(options: Partial<AuthOptions> = {}, auth = origin) {
  const server = await createTestServer(options)
  const jar = new Map<
    string,
    { name: string; value: string; httpOnly: boolean; host?: string }
  >()
  const write = (setCookie: string, from: string) => {
    const [pair = "", ...attributes] = setCookie.split(";")
    const name = pair.slice(0, pair.indexOf("=")).trim()
    const domain = /Domain=([^;]+)/i.exec(attributes.join(";"))?.[1]
    const key = `${name} ${domain ?? from}`
    if (/Max-Age=0/i.test(attributes.join(";"))) jar.delete(key)
    else
      jar.set(key, {
        name,
        value: pair.slice(pair.indexOf("=") + 1).trim(),
        httpOnly: /HttpOnly/i.test(attributes.join(";")),
        ...(domain ? {} : { host: from })
      })
  }
  const visible = (to: string) =>
    [...jar.values()].filter(({ host }) => host === undefined || host === to)
  vi.stubGlobal("location", { origin })
  vi.stubGlobal("document", {
    get cookie() {
      return visible(origin)
        .filter((cookie) => !cookie.httpOnly)
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join("; ")
    },
    set cookie(value: string) {
      write(value, origin)
    }
  })
  const asked: string[] = []
  const late: Array<() => void> = []
  let delaying = false
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const headers = new Headers(init?.headers)
    headers.set("sec-fetch-site", auth === origin ? "same-origin" : "same-site")
    headers.set("origin", origin)
    headers.set(
      "cookie",
      visible(auth)
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join("; ")
    )
    const incoming = new Request(input as string, { ...init, headers })
    const path = new URL(incoming.url).pathname.replace("/api/auth", "")
    asked.push(path)
    const response = await server.auth.handler(incoming)
    if (delaying && path === "/token") {
      delaying = false
      await new Promise<void>((arrive) => late.push(arrive))
    }
    for (const setCookie of response.headers.getSetCookie())
      write(setCookie, auth)

    return response
  })

  return {
    server,
    asked,
    hint: () => visible(origin).find(({ name }) => name === HINT)?.value,
    tab: () => createAuthClient({ baseURL: auth }),
    signIn: async (emailAddress: string) => {
      const client = createAuthClient({ baseURL: auth })
      await client.sendSignInCode({ emailAddress })
      return client.signInWithCode({
        code: required(server.sentCodes.at(-1), "code").code
      })
    },
    delayNextRefresh() {
      delaying = true
    },
    async deliverLateRefresh() {
      await vi.waitFor(() => expect(late).toHaveLength(1))
      late.pop()?.()
    }
  }
}

describe("a refresh that answers nobody is signed in", () => {
  it.each(deployments)(
    "leaves another user's newer sign-in alone when it arrives late %s",
    async (_, options, auth) => {
      const browser = await open(options, auth)
      await browser.signIn("ada@example.com")
      await browser.server.db.delete({ table: "sessions", where: {} })
      browser.delayNextRefresh()
      const stale = browser.tab().getToken()
      await vi.waitFor(() => expect(browser.asked.at(-1)).toBe("/token"))

      const grace = await browser.signIn("grace@example.com")
      await browser.deliverLateRefresh()

      expect(await stale).toBeNull()
      expect(hintedUser(browser.hint())).toBe(grace.user.id)
      const reloaded = browser.tab()
      expect(
        reloaded.decodeToken((await reloaded.getToken()) ?? "")?.claims.sub
      ).toBe(grace.user.id)
    }
  )

  it.each(deployments)(
    "leaves the same user's newer sign-in alone when it arrives late %s",
    async (_, options, auth) => {
      const browser = await open(options, auth)
      const ada = await browser.signIn("ada@example.com")
      await browser.server.db.delete({ table: "sessions", where: {} })
      browser.delayNextRefresh()
      const stale = browser.tab().getToken()
      await vi.waitFor(() => expect(browser.asked.at(-1)).toBe("/token"))

      await browser.signIn("ada@example.com")
      const signedIn = browser.hint()
      await browser.deliverLateRefresh()

      expect(await stale).toBeNull()
      expect(browser.hint()).toBe(signedIn)
      const reloaded = browser.tab()
      expect(
        reloaded.decodeToken((await reloaded.getToken()) ?? "")?.claims.sub
      ).toBe(ada.user.id)
    }
  )

  it("costs a visitor whose session lapsed one request, then none", async () => {
    const browser = await open()
    const ada = await browser.signIn("ada@example.com")
    await browser.server.db.delete({ table: "sessions", where: {} })
    expect(hintedUser(browser.hint())).toBe(ada.user.id)
    browser.asked.length = 0

    expect(await browser.tab().getToken()).toBeNull()
    expect(browser.hint()).toBeUndefined()
    expect(await browser.tab().getToken()).toBeNull()
    expect(await browser.tab().getToken()).toBeNull()

    expect(browser.asked).toEqual(["/token"])
  })

  it("asks once per page load about a hint it cannot delete", async () => {
    const browser = await open(...split)
    const ada = await browser.signIn("ada@example.com")
    await browser.server.db.delete({ table: "sessions", where: {} })
    const stale = browser.hint()
    browser.asked.length = 0

    const tab = browser.tab()
    expect(await tab.getToken()).toBeNull()
    expect(await tab.getToken()).toBeNull()
    expect(await tab.refresh()).toBeNull()
    expect(browser.hint()).toBe(stale)
    expect(browser.asked).toEqual(["/token"])

    expect(await browser.tab().getToken()).toBeNull()
    expect(browser.asked).toEqual(["/token", "/token"])

    await browser.signIn("ada@example.com")
    expect(tab.decodeToken((await tab.getToken()) ?? "")?.claims.sub).toBe(
      ada.user.id
    )
  })

  it.each([
    ["with cookie.hintDomain", ...split],
    ["without it", { trustedOrigins: [origin] }, "https://auth.example.com"]
  ] as Array<[string, Partial<AuthOptions>, string]>)(
    "asks once per page load when it sees no hint on another origin %s",
    async (_, options, auth) => {
      const browser = await open(options, auth)
      const tab = browser.tab()
      expect(await tab.getToken()).toBeNull()
      expect(await tab.getToken()).toBeNull()
      expect(await tab.refresh()).toBeNull()
      expect(browser.asked).toEqual(["/token"])

      expect(await browser.tab().getToken()).toBeNull()
      expect(browser.asked).toEqual(["/token", "/token"])

      await tab.sendSignInCode({ emailAddress: "ada@example.com" })
      const ada = await tab.signInWithCode({
        code: required(browser.server.sentCodes.at(-1), "code").code
      })
      expect((await tab.refresh())?.user.id).toBe(ada.user.id)
    }
  )

  it("stays quiet after signing out on another origin", async () => {
    const browser = await open(...split)
    await browser.signIn("ada@example.com")
    const tab = browser.tab()
    await tab.signOut()
    expect(browser.hint()).toBe("out")
    browser.asked.length = 0

    expect(await browser.tab().getToken()).toBeNull()
    expect(browser.asked).toEqual([])
  })

  it("keeps the hint while the server still answers with a parked user", async () => {
    const browser = await open({ multiUser: true })
    const ada = await browser.signIn("ada@example.com")
    const grace = await browser.signIn("grace@example.com")
    await browser.server.db.delete({
      table: "sessions",
      where: { userId: { eq: grace.user.id } }
    })

    const tab = browser.tab()
    expect(tab.decodeToken((await tab.getToken()) ?? "")?.claims.sub).toBe(
      ada.user.id
    )
    expect(hintedUser(browser.hint())).toBe(grace.user.id)
  })

  it("keeps a signed-in browser signed in across page loads", async () => {
    const browser = await open()
    const ada = await browser.signIn("ada@example.com")

    for (let load = 0; load < 3; load += 1) {
      const tab = browser.tab()
      expect(tab.decodeToken((await tab.getToken()) ?? "")?.claims.sub).toBe(
        ada.user.id
      )
    }
    expect(hintedUser(browser.hint())).toBe(ada.user.id)
  })
})
