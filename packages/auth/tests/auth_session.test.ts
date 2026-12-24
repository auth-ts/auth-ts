import { describe, expect, test, vi } from "vitest"
import { type CookiesOptions, InvalidAuthSessionTokenError, type SetCookie } from "../src/index"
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

const authCookie = "__Host-auth_session_token"
const maxAge = 400 * 24 * 60 * 60

test("sets the auth session cookie for 400 days, out of reach of page scripts", async () => {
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

  expect(await browser.sendAction("start_signup", { emailAddress: "user@example.com" })).toEqual({
    ok: true,
    requestId: expect.any(String),
    values: {}
  })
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
  await app.auth.validateRequestAuthSessionToken(page)
  advanceTime(7 * day - hour)
  await app.auth.validateRequestAuthSessionToken(page)
  advanceTime(7 * day)

  await expect(app.auth.validateRequestAuthSessionToken(page)).rejects.toThrow(
    InvalidAuthSessionTokenError
  )
})

test("is extended at most once an hour, and sends the cookie again when it is", async () => {
  const setCookie = vi.fn<SetCookie>()
  const app = await createTestApp({ setCookie })
  const browser = app.openBrowser()
  await signUp(app, browser)

  setCookie.mockClear()
  const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
  advanceTime(hour - minute)
  const later = await app.auth.validateRequestAuthSessionToken(browser.openPage())
  expect(later.authSession.expiresAt).toEqual(authSession.expiresAt)
  expect(setCookie).not.toHaveBeenCalled()

  advanceTime(minute)
  const nextHour = await app.auth.validateRequestAuthSessionToken(browser.openPage())
  expect(nextHour.authSession.expiresAt.getTime()).toBeGreaterThan(authSession.expiresAt.getTime())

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
  const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
  expect(setCookie).toHaveBeenCalled()
  expect(authSession.userId).toBe(userId)
})

test("refuses a missing, broken or wrong token", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  const [id, secret] = browser.cookies.get(authCookie)!.split(".")
  const otherSecret = Buffer.alloc(32).toString("base64")

  for (const token of ["", id, `${id}.`, `${id}.%`, `${id}.${otherSecret}`, `other.${secret}`]) {
    browser.cookies.set(authCookie, token!)

    await expect(app.auth.validateRequestAuthSessionToken(browser.openPage())).rejects.toThrow(
      InvalidAuthSessionTokenError
    )
  }

  browser.cookies.delete(authCookie)

  await expect(app.auth.validateRequestAuthSessionToken(browser.openPage())).rejects.toThrow(
    InvalidAuthSessionTokenError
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
  const http = "http://localhost:3000"
  const domain = "example.com"

  test.each<{ baseURL?: string; cookies?: CookiesOptions; prefix: string }>([
    { baseURL: http, prefix: "" },
    { baseURL: http, cookies: { prefix: "myapp" }, prefix: "myapp_" },
    { baseURL: http, cookies: { domain }, prefix: "" },
    { baseURL: http, cookies: { domain, prefix: "myapp" }, prefix: "myapp_" },
    { prefix: "__Host-" },
    { cookies: { prefix: "myapp" }, prefix: "__Host-myapp_" },
    { cookies: { domain }, prefix: "__Secure-" },
    { cookies: { domain, prefix: "myapp" }, prefix: "__Secure-myapp_" }
  ])("start with $prefix, with $cookies on $baseURL", async ({ baseURL, cookies, prefix }) => {
    const setCookie = vi.fn<SetCookie>()
    const app = await createTestApp({ cookies, setCookie })
    const browser = app.openBrowser({ baseURL })
    const name = `${prefix}auth_session_token`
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
    const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
    expect(authSession.userId).toBe(userId)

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

    for (const name of [
      "auth_session_token",
      "__Secure-auth_session_token",
      "__Host-myapp_auth_session_token"
    ]) {
      const otherBrowser = app.openBrowser()
      otherBrowser.cookies.set(name, token)

      await expect(
        app.auth.validateRequestAuthSessionToken(otherBrowser.openPage())
      ).rejects.toThrow(InvalidAuthSessionTokenError)
    }
  })

  test.each<{ baseURL?: string; prefixes: (string | undefined)[] }>([
    { prefixes: ["myapp", "admin"] },
    { prefixes: ["myapp", undefined] },
    { prefixes: [undefined, "myapp"] },
    { prefixes: ["shop", "shop_auth_session_token"] },
    { prefixes: ["shop", "shop_remembered_device_token"] },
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
        (await app.auth.getDeviceAuthSessions(browser.openPage())).map(({ userId }) => userId)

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
      const otherUserIds = await signIn(otherApp, otherBrowser)
      expect(cookies.size).toBe(cookieCount * 2)
      expect(await getUserIds(app)).toEqual(userIds)
      expect(await getUserIds(otherApp)).toEqual(otherUserIds)

      const otherCookies = () => {
        const prefix = prefixes[1] === undefined ? "" : `${prefixes[1]}_`
        const start = (baseURL === undefined ? "__Host-" : "") + prefix

        return [...cookies].filter(
          ([name]) =>
            /^(?:auth_session|remembered_device)_token/.test(name.slice(start.length)) &&
            name.startsWith(start)
        )
      }

      const before = otherCookies()
      expect(before).toHaveLength(cookieCount)

      const sessions = await app.auth.getDeviceAuthSessions(browser.openPage())
      await expectOk(browser.run("switch_account", { authSessionId: sessions[1]!.id }))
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

    expect(browser.cookies.has(`__Host-shop_remembered_device_token_${userId}`)).toBe(true)
    expect([...browser.cookies]).toEqual(expect.arrayContaining(otherCookies))
  })
})
