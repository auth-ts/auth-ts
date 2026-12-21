import { expect, test, vi } from "vitest"
import { InvalidAuthSessionTokenError, type SetCookie } from "../src/index"
import { advanceTime, createTestApp, day, hour, minute, signUp } from "./helpers/app"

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
  const [row] = await app.database.query("SELECT secret_hash FROM auth_session")
  const [, secret] = browser.cookies.get(authCookie)!.split(".")
  const hash = await crypto.subtle.digest("SHA-256", Buffer.from(secret!, "base64"))
  expect(Buffer.from(row!.secret_hash as Uint8Array)).toEqual(Buffer.from(hash))
})
