import { describe, expect, test, vi } from "vitest"
import {
  type CookiesOptions,
  InvalidSessionTokenError,
  type SessionOptions,
  type SetCookie
} from "../src/index"
import { decodeId, encodeId } from "../src/session_token"
import {
  advanceTime,
  type Browser,
  createTestApp,
  day,
  expectOk,
  hour,
  minute,
  password,
  signUp,
  type TestApp,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import { verifySecondStep, verifyTwoFactorRegistration } from "./helpers/two_factor"

const authCookie = "__Host-session_token"
const maxAge = 400 * 24 * 60 * 60

test("sets the session cookie for 400 days, out of reach of page scripts", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)

  const cookie = browser.setCookies.find((setCookie) => setCookie.startsWith(authCookie))!
  const [, ...attributes] = cookie.split("; ")

  expect(attributes).toEqual([`Max-Age=${maxAge}`, "HttpOnly", "SameSite=Lax", "Path=/", "Secure"])
})

test("never returns a session token in a result", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()

  const result = await browser.sendAction("start_signup", { emailAddress: "user@example.com" })
  const [id, secret] = browser.cookies.get("__Host-signup_session_token")!.split(".")

  expect(result).toEqual({
    ok: true,
    requestId: expect.any(String),
    values: { signupSessionId: decodeId(id!) }
  })

  expect(JSON.stringify(result)).not.toContain(secret)
})

test("leaves out Secure without HTTPS, and adds the cookie domain", async () => {
  const app = await createTestApp({ cookies: { domain: "example.com" } })
  const browser = app.openBrowser({ baseURL: "http://localhost:3000" })
  await browser.run("start_signup", { emailAddress: "user@example.com" })
  expect(browser.setCookies[0]).not.toContain("Secure")
  expect(browser.setCookies[0]).toContain("; Domain=example.com")
})

test("ends 7 days after it was last used", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  const page = browser.openPage()

  advanceTime(7 * day - hour)
  await app.auth.validateRequestSessionToken(page)
  advanceTime(7 * day - hour)
  await app.auth.validateRequestSessionToken(page)
  advanceTime(7 * day)

  await expect(app.auth.validateRequestSessionToken(page)).rejects.toThrow(InvalidSessionTokenError)
})

test("is extended at most once an hour, and sends the cookie again when it is", async () => {
  const setCookie = vi.fn<SetCookie>()
  const app = await createTestApp({ setCookie })
  const browser = app.openBrowser()
  await signUp(app, browser)

  setCookie.mockClear()
  const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
  advanceTime(hour - minute)
  const later = await app.auth.validateRequestSessionToken(browser.openPage())
  expect(later.session.expiresAt).toEqual(session.expiresAt)
  expect(setCookie).not.toHaveBeenCalled()

  advanceTime(minute)
  const nextHour = await app.auth.validateRequestSessionToken(browser.openPage())
  expect(nextHour.session.expiresAt.getTime()).toBeGreaterThan(session.expiresAt.getTime())

  expect(setCookie).toHaveBeenCalledExactlyOnceWith(authCookie, browser.cookies.get(authCookie), {
    maxAge,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    domain: undefined,
    secure: true
  })
})

test("is extended by actions too", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await browser.run("get_webauthn_credential_ids")
  expect(browser.setCookies).toEqual([])
  advanceTime(hour)
  await browser.run("get_webauthn_credential_ids")
  expect(browser.setCookies).toHaveLength(1)
  expect(browser.setCookies[0]).toContain(`${authCookie}=${browser.cookies.get(authCookie)}`)
})

test("still works when the framework can't set cookies", async () => {
  const setCookie = vi.fn<SetCookie>(() => {
    throw new Error("can't set cookies while rendering")
  })

  const app = await createTestApp({ setCookie })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  advanceTime(hour)
  const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
  expect(setCookie).toHaveBeenCalled()
  expect(session.userId).toBe(userId)
})

describe("a framework that only sets cookies outside of rendering", () => {
  async function setup({
    rememberMe = true,
    session
  }: { rememberMe?: boolean; session?: SessionOptions } = {}) {
    // Time only passes with advanceTime.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01") })
    let rendering = false
    const sent: string[] = []

    const app = await createTestApp({
      session,
      setCookie: async (name, _, { maxAge }) => {
        // Like cookies().set in a Server Component of Next.js.
        if (rendering) throw new Error("can't set cookies while rendering")
        sent.push(`${name} for ${maxAge} seconds`)
      }
    })

    const browser = app.openBrowser()
    await signUp(app, browser)

    if (!rememberMe) {
      await expectOk(browser.run("sign_out"))

      await expectOk(
        browser.run("sign_in", { emailAddress: "user@example.com", password, rememberMe })
      )
    }

    /** Returns when the session ends in the database, and the cookies that were sent. */
    async function visit(where: "page" | "action") {
      rendering = where === "page"
      sent.length = 0
      await app.auth.validateRequestSessionToken(browser.openPage())
      const [row] = await app.database.query("SELECT updated_at, expires_at FROM session")

      return {
        extended: Number(row!.updated_at) === Date.now(),
        endsIn: Number(row!.expires_at) - Date.now(),
        cookies: [...sent]
      }
    }

    return { app, browser, visit }
  }

  const renewed = [`${authCookie} for ${maxAge} seconds`]

  test("renews the cookie if the first request that is due can set it", async () => {
    const { visit } = await setup()
    advanceTime(hour)
    expect(await visit("action")).toEqual({ extended: true, endsIn: 7 * day, cookies: renewed })
  })

  test("extends the session on a page, and renews the cookie the next time it's due", async () => {
    const { visit } = await setup()
    advanceTime(hour)
    expect(await visit("page")).toEqual({ extended: true, endsIn: 7 * day, cookies: [] })

    // Nothing is due right after that, so these don't make up for it.
    expect(await visit("action")).toMatchObject({ endsIn: 7 * day, cookies: [] })
    advanceTime(hour - minute)
    expect(await visit("action")).toMatchObject({ extended: false, cookies: [] })

    advanceTime(minute)
    expect(await visit("action")).toEqual({ extended: true, endsIn: 7 * day, cookies: renewed })
  })

  test("extends a temporary session, and never sends its cookie again", async () => {
    const { visit } = await setup({ rememberMe: false })

    for (const where of ["page", "action"] as const) {
      advanceTime(hour)
      expect(await visit(where)).toEqual({ extended: true, endsIn: 7 * day, cookies: [] })
    }
  })

  test("never extends a session past its maxAge", async () => {
    const { app, browser, visit } = await setup({
      session: { expiresIn: 7200, updateAge: 3600, maxAge: 10_800 }
    })

    advanceTime(hour)
    expect(await visit("page")).toEqual({ extended: true, endsIn: 2 * hour, cookies: [] })
    advanceTime(hour)
    // The cookie can last longer, because the database decides.
    expect(await visit("action")).toEqual({ extended: true, endsIn: hour, cookies: renewed })
    advanceTime(hour)

    await expect(app.auth.validateRequestSessionToken(browser.openPage())).rejects.toThrow(
      InvalidSessionTokenError
    )
  })
})

test("refuses a missing, broken or wrong token", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  const [id, secret] = browser.cookies.get(authCookie)!.split(".")
  const otherSecret = Buffer.alloc(32).toString("base64")

  for (const token of ["", id, `${id}.`, `${id}.%`, `${id}.${otherSecret}`, `other.${secret}`]) {
    browser.cookies.set(authCookie, token!)

    await expect(app.auth.validateRequestSessionToken(browser.openPage())).rejects.toThrow(
      InvalidSessionTokenError
    )
  }

  browser.cookies.delete(authCookie)

  await expect(app.auth.validateRequestSessionToken(browser.openPage())).rejects.toThrow(
    InvalidSessionTokenError
  )
})

test("only a hash of the secret is stored", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  const [row] = await app.database.query("SELECT secret_hash FROM session")
  const [, secret] = browser.cookies.get(authCookie)!.split(".")
  const hash = await crypto.subtle.digest("SHA-256", Buffer.from(secret!, "base64"))
  expect(Buffer.from(row!.secret_hash as Uint8Array)).toEqual(Buffer.from(hash))
})

describe("the names of the cookies", () => {
  test.each([
    [undefined, "signup"],
    ["shop", "shop_signup"]
  ])("of an app with the prefix %s don't clash with %s", async (prefix, otherPrefix) => {
    const other = await createTestApp({ cookies: { prefix: otherPrefix } })
    const browser = other.openBrowser()
    await signUp(other, browser)

    const app = await createTestApp({ cookies: { prefix } })
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_signup", { emailAddress: "new@example.com" }))

    for (const [name, value] of visitor.cookies) {
      expect(browser.cookies.has(name)).toBe(false)
      browser.cookies.set(name, value)
    }

    await other.auth.validateRequestSessionToken(browser.openPage())
  })

  const http = "http://localhost:3000"
  const domain = "example.com"

  test.each<{ baseURL?: string; cookies?: CookiesOptions; prefix: string }>([
    { baseURL: http, prefix: "" },
    { baseURL: http, cookies: { prefix: "myapp" }, prefix: "myapp." },
    { baseURL: "http://app.example.com", cookies: { domain }, prefix: "" },
    {
      baseURL: "http://app.example.com",
      cookies: { domain, prefix: "myapp" },
      prefix: "myapp."
    },
    { prefix: "__Host-" },
    { cookies: { prefix: "myapp" }, prefix: "__Host-myapp." },
    { cookies: { domain }, prefix: "__Secure-" },
    { cookies: { domain, prefix: "myapp" }, prefix: "__Secure-myapp." }
  ])("start with $prefix, with $cookies on $baseURL", async ({ baseURL, cookies, prefix }) => {
    const setCookie = vi.fn<SetCookie>()
    const app = await createTestApp({ cookies, setCookie })
    const browser = app.openBrowser({ baseURL })
    const name = `${prefix}session_token`
    const secure = baseURL === undefined

    await expectOk(browser.run("start_signup", { emailAddress: "user@example.com" }))
    expect([...browser.cookies.keys()]).toEqual([`${prefix}signup_session_token`])
    await expectOk(browser.run("cancel_signup"))
    expect(browser.cookies.size).toBe(0)

    const userId = await signUp(app, browser)
    expect([...browser.cookies.keys()]).toEqual([name])

    const attributes = [
      `Max-Age=${maxAge}`,
      "HttpOnly",
      "SameSite=Lax",
      "Path=/",
      ...(cookies?.domain === undefined ? [] : ["Domain=example.com"]),
      ...(secure ? ["Secure"] : [])
    ]

    const cookie = browser.setCookies.find((setCookie) => setCookie.startsWith(`${name}=`))!
    expect(cookie.split("; ").slice(1)).toEqual(attributes)

    await expectOk(browser.run("start_account_deletion"))
    expect([...browser.cookies.keys()]).toContain(`${prefix}account_deletion_session_token`)
    expect([...browser.cookies.keys()]).toContain(`${prefix}identity_verification_session_token`)
    await verifyIdentityWithEmailCode(app, browser)
    await expectOk(browser.run("cancel_account_deletion"))
    expect([...browser.cookies.keys()]).toEqual([name])

    setCookie.mockClear()
    advanceTime(hour)
    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    expect(session.userId).toBe(userId)

    expect(setCookie).toHaveBeenCalledExactlyOnceWith(name, browser.cookies.get(name), {
      maxAge,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      domain: cookies?.domain,
      secure
    })

    await expectOk(browser.run("sign_out"))
    expect(browser.cookies.size).toBe(0)

    expect(browser.setCookies.map((setCookie) => setCookie.split("; "))).toContainEqual([
      `${name}=`,
      "Max-Age=0",
      ...attributes.slice(1)
    ])
  })

  test("a cookie with another name is ignored", async () => {
    const app = await createTestApp()
    const browser = app.openBrowser()
    await signUp(app, browser)
    const token = browser.cookies.get(authCookie)!

    for (const name of ["session_token", "__Secure-session_token", "__Host-myapp.session_token"]) {
      const otherBrowser = app.openBrowser()
      otherBrowser.cookies.set(name, token)

      await expect(app.auth.validateRequestSessionToken(otherBrowser.openPage())).rejects.toThrow(
        InvalidSessionTokenError
      )
    }
  })

  test.each<{ baseURL?: string; prefixes: (string | undefined)[] }>([
    { prefixes: ["myapp", "admin"] },
    { prefixes: ["myapp", undefined] },
    { prefixes: [undefined, "myapp"] },
    { prefixes: ["shop", "shop_session_token"] },
    { prefixes: ["shop_session_token", "shop"] },
    { prefixes: ["shop", "shop_remembered_device_token"] },
    { prefixes: ["shop_remembered_device_token", "shop"] },
    { baseURL: http, prefixes: ["myapp", undefined] },
    { baseURL: http, prefixes: [undefined, "myapp"] }
  ])(
    "two apps on one host stay apart, with $prefixes on $baseURL",
    async ({ baseURL, prefixes }) => {
      const cookies = new Map<string, string>()

      const [first, second] = await Promise.all(
        prefixes.map(async (prefix) => {
          const app = await createTestApp({
            cookies: { prefix },
            session: { accountSwitching: true },
            twoFactor: { methods: ["email_code"], allowRememberDevice: true },
            rateLimit: false
          })

          const browser = app.openBrowser({ baseURL })
          browser.cookies = cookies
          return { app, browser }
        })
      )

      const { app, browser } = first!
      const { app: otherApp, browser: otherBrowser } = second!

      const getUserIds = async (app: TestApp) =>
        (await app.auth.getDeviceSessions(browser.openPage())).map(({ userId }) => userId)

      const signIn = async (app: TestApp, browser: Browser) => {
        const userId = await signUp(app, browser, { emailAddress: "a@example.com" })
        await expectOk(browser.run("start_two_factor_registration"))
        await verifyIdentityWithEmailCode(app, browser)
        await verifyTwoFactorRegistration(app, browser, "email_code")
        await expectOk(browser.run("sign_out"))

        expect(await browser.run("sign_in", { emailAddress: "a@example.com", password })).toBe(
          "two_factor_required"
        )

        await expectOk(verifySecondStep(app, browser, "email_code", "", { rememberDevice: true }))
        return [await signUp(app, browser, { emailAddress: "b@example.com" }), userId]
      }

      const userIds = await signIn(app, browser)
      const cookieCount = cookies.size
      const firstNames = [...cookies.keys()]
      const otherUserIds = await signIn(otherApp, otherBrowser)
      expect(cookies.size).toBe(cookieCount * 2)
      expect(await getUserIds(app)).toEqual(userIds)
      expect(await getUserIds(otherApp)).toEqual(otherUserIds)

      const otherCookies = () => [...cookies].filter(([name]) => !firstNames.includes(name))
      const before = otherCookies()
      expect(before).toHaveLength(cookieCount)

      const sessions = await app.auth.getDeviceSessions(browser.openPage())
      await expectOk(browser.run("switch_account", { sessionId: sessions[1]!.id }))
      expect(await getUserIds(app)).toEqual(userIds.toReversed())
      await expectOk(browser.run("sign_out", { forgetDevice: true }))
      expect(await getUserIds(app)).toEqual([userIds[0]])
      await expectOk(browser.run("sign_out_all_accounts"))
      expect(await getUserIds(app)).toEqual([])

      expect(otherCookies()).toEqual(before)
      expect(cookies.size).toBe(cookieCount)
      expect(await getUserIds(otherApp)).toEqual(otherUserIds)

      // The second app still remembers its device, and the first one no longer does.
      const credentials = { emailAddress: "a@example.com", password }
      await expectOk(otherBrowser.run("sign_out_all_accounts"))
      expect(await browser.run("sign_in", credentials)).toBe("two_factor_required")
      expect(await otherBrowser.run("sign_in", credentials)).toBe("ok")
    }
  )

  test("remembering a device keeps the cookies of an app with a longer prefix", async () => {
    const otherApp = await createTestApp({
      cookies: { prefix: "shop_remembered_device_token" },
      session: { accountSwitching: true },
      rateLimit: false
    })

    const otherBrowser = otherApp.openBrowser()

    for (const name of ["a", "b", "c", "d", "e"]) {
      await signUp(otherApp, otherBrowser, { emailAddress: `${name}@example.com` })
    }

    const otherCookies = [...otherBrowser.cookies]

    const app = await createTestApp({
      cookies: { prefix: "shop" },
      twoFactor: { methods: ["email_code"], allowRememberDevice: true },
      rateLimit: false
    })

    const browser = app.openBrowser()
    browser.cookies = otherBrowser.cookies
    const userId = await signUp(app, browser, { emailAddress: "a@example.com" })
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    await verifyTwoFactorRegistration(app, browser, "email_code")
    await expectOk(browser.run("sign_out"))
    await browser.run("sign_in", { emailAddress: "a@example.com", password })
    await expectOk(verifySecondStep(app, browser, "email_code", "", { rememberDevice: true }))

    expect(browser.cookies.has(`__Host-shop.remembered_device_token_${encodeId(userId)}`)).toBe(
      true
    )

    expect([...browser.cookies]).toEqual(expect.arrayContaining(otherCookies))
  })
})
