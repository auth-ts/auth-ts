import { describe, expect, test, vi } from "vitest"
import { InvalidAuthSessionTokenError, type SetCookie } from "../src/index"
import {
  advanceTime,
  createTestApp,
  day,
  expectOk,
  hour,
  minute,
  password,
  signUp,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import { verifySecondStep, verifyTwoFactorRegistration } from "./helpers/two_factor"

const authCookie = "auth_session_token"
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
  const app = await createTestApp({ cookieDomain: "example.com" })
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

describe("cookiePrefix", () => {
  test("prefixes cookies with __Host- on HTTPS without cookieDomain", async () => {
    const setCookie = vi.fn<SetCookie>()
    const app = await createTestApp({ cookiePrefix: true, setCookie })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)

    expect(browser.cookies.has(`__Host-${authCookie}`)).toBe(true)
    expect(browser.cookies.has(authCookie)).toBe(false)

    const authSetCookie = browser.setCookies.find((c) => c.startsWith(`__Host-${authCookie}=`))!
    expect(authSetCookie).toContain("Path=/")
    expect(authSetCookie).toContain("Secure")
    expect(authSetCookie).not.toContain("Domain=")

    const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
    expect(authSession.userId).toBe(userId)

    // Session renewal passes the prefixed cookie name to setCookie.
    setCookie.mockClear()
    advanceTime(hour)
    await app.auth.validateRequestAuthSessionToken(browser.openPage())

    expect(setCookie).toHaveBeenCalledExactlyOnceWith(
      `__Host-${authCookie}`,
      browser.cookies.get(`__Host-${authCookie}`),
      expect.objectContaining({ secure: true, path: "/", domain: undefined })
    )

    // Unprefixed cookies are ignored when __Host- is active.
    const unprefixedBrowser = app.openBrowser()
    unprefixedBrowser.cookies.set(authCookie, browser.cookies.get(`__Host-${authCookie}`)!)

    await expect(
      app.auth.validateRequestAuthSessionToken(unprefixedBrowser.openPage())
    ).rejects.toThrow(InvalidAuthSessionTokenError)
  })

  test("prefixes cookies with __Secure- on HTTPS when cookieDomain is set", async () => {
    const app = await createTestApp({ cookiePrefix: true, cookieDomain: "example.com" })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)

    expect(browser.cookies.has(`__Secure-${authCookie}`)).toBe(true)
    expect(browser.cookies.has(`__Host-${authCookie}`)).toBe(false)

    const authSetCookie = browser.setCookies.find((c) => c.startsWith(`__Secure-${authCookie}=`))!
    expect(authSetCookie).toContain("; Domain=example.com")
    expect(authSetCookie).toContain("; Secure")

    const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
    expect(authSession.userId).toBe(userId)
  })

  test("leaves cookies unprefixed on HTTP requests even with cookiePrefix: true", async () => {
    const app = await createTestApp({ cookiePrefix: true })
    const browser = app.openBrowser({ baseURL: "http://localhost:3000" })
    const userId = await signUp(app, browser)

    expect(browser.cookies.has(authCookie)).toBe(true)
    expect(browser.cookies.has(`__Host-${authCookie}`)).toBe(false)
    expect(browser.setCookies.join("\n")).not.toContain("Secure")

    const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
    expect(authSession.userId).toBe(userId)
  })

  test("supports accountSwitching end-to-end with __Host- cookies", async () => {
    const app = await createTestApp({
      cookiePrefix: true,
      session: { accountSwitching: true },
      rateLimit: false
    })

    const browser = app.openBrowser()
    const userA = await signUp(app, browser, { emailAddress: "a@example.com" })
    const userB = await signUp(app, browser, { emailAddress: "b@example.com" })

    const sessions = await app.auth.getDeviceAuthSessions(browser.openPage())
    expect(sessions.map((s) => s.userId)).toEqual([userB, userA])

    for (const name of browser.cookies.keys()) {
      expect(name.startsWith("__Host-")).toBe(true)
    }

    // Switch back to userA.
    const sessionA = sessions.find((s) => s.userId === userA)!
    await expectOk(browser.run("switch_account", { authSessionId: sessionA.id }))

    expect(
      (await app.auth.validateRequestAuthSessionToken(browser.openPage())).authSession.userId
    ).toBe(userA)

    // Renewing under accountSwitching writes __Host-auth_session_token_renewed and __Host-auth_session_token_<id>.
    advanceTime(hour)
    await expectOk(browser.run("get_webauthn_credential_ids"))
    expect(browser.cookies.has("__Host-auth_session_token_renewed")).toBe(true)

    // Sign out all accounts clears every __Host- session cookie.
    await expectOk(browser.run("sign_out_all_accounts"))
    expect(browser.cookies.size).toBe(0)
    expect(await app.auth.getDeviceAuthSessions(browser.openPage())).toEqual([])
  })

  test("supports remembered devices end-to-end with __Host- cookies", async () => {
    const app = await createTestApp({
      cookiePrefix: true,
      twoFactor: { methods: ["email_code"], allowRememberDevice: true },
      rateLimit: false
    })

    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    await verifyTwoFactorRegistration(app, browser, "email_code")

    const device = app.openBrowser()

    expect(await device.run("sign_in", { emailAddress: "user@example.com", password })).toBe(
      "two_factor_required"
    )

    await expectOk(verifySecondStep(app, device, "email_code", "", { rememberDevice: true }))
    expect(device.cookies.has(`__Host-remembered_device_token_${userId}`)).toBe(true)

    // Sign out without forgetting device -> next sign-in skips 2FA.
    await expectOk(device.run("sign_out"))
    expect(await device.run("sign_in", { emailAddress: "user@example.com", password })).toBe("ok")

    // Sign out with forgetDevice -> cookie and DB row deleted, next sign-in requires 2FA.
    await expectOk(device.run("sign_out", { forgetDevice: true }))
    expect(device.cookies.has(`__Host-remembered_device_token_${userId}`)).toBe(false)

    expect(await device.run("sign_in", { emailAddress: "user@example.com", password })).toBe(
      "two_factor_required"
    )
  })
})
