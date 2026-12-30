import { beforeEach, expect, test, vi } from "vitest"
import type { DatabaseAdapter } from "../src/adapters"
import { InvalidSessionTokenError, type SetCookie } from "../src/index"
import {
  advanceTime,
  type Browser,
  copyBrowser,
  createTestApp,
  expectOk,
  getSessionId,
  minute,
  password,
  signUp,
  type TestAppOptions
} from "./helpers/app"

const other = "other@example.com"
const cookie = "__Host-session_token"

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01") })
})

async function setup(options: TestAppOptions = {}) {
  const lateCookies: [string, string][] = []
  const setCookie: SetCookie = (name, value) => lateCookies.push([name, value])
  const app = await createTestApp({ ...options, setCookie })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)

  return {
    app,
    browser,
    userId,
    lateCookies,
    getUserId: async (from: Browser) =>
      (await app.auth.validateRequestSessionToken(from.openPage())).session.userId
  }
}

test.each([undefined, { key: "a session jwt secret with 32 characters" }])(
  "a slow response can't bring back the account that was signed in before",
  async (jwt) => {
    const { app, browser, userId, lateCookies, getUserId } = await setup({ jwt })
    advanceTime(120 * minute)
    expect(await getUserId(copyBrowser(app, browser))).toBe(userId)
    expect(lateCookies.map(([name]) => name)).toEqual([cookie])
    const otherUserId = await signUp(app, browser, { emailAddress: other })
    expect(await getUserId(browser)).toBe(otherUserId)
    lateCookies.forEach(([name, value]) => browser.cookies.set(name, value))
    await expect(getUserId(browser)).rejects.toBeInstanceOf(InvalidSessionTokenError)
  }
)

test("signing in again only ends the session of this browser", async () => {
  const { app, browser, userId, getUserId } = await setup()
  const phone = app.openBrowser()
  const values = { emailAddress: "user@example.com", password }
  await expectOk(phone.run("sign_in", values))
  await expectOk(browser.run("sign_in", values))
  expect(await app.database.count("session")).toBe(2)
  expect(await getUserId(phone)).toBe(userId)
  expect(await getUserId(browser)).toBe(userId)
})

test("signing in with someone else's session ID doesn't end their session", async () => {
  const { app, browser, userId, getUserId } = await setup()
  const visitor = app.openBrowser()
  const secret = Buffer.alloc(32, 1).toString("base64")
  visitor.cookies.set(cookie, `${getSessionId(browser)}.${secret}`)
  await signUp(app, visitor, { emailAddress: other })
  expect(await getUserId(browser)).toBe(userId)
})

test("with accountSwitching, the previous account stays signed in", async () => {
  const { app, browser } = await setup({ session: { accountSwitching: true } })
  await signUp(app, browser, { emailAddress: other })
  expect(await app.database.count("session")).toBe(2)
})

test("an error while ending the previous session doesn't stop the sign-in", async () => {
  const { app, browser, getUserId } = await setup()
  const visitor = app.openBrowser()
  const otherUserId = await signUp(app, visitor, { emailAddress: other })
  const database = app.database.database as DatabaseAdapter
  const transaction = database.transaction.bind(database)

  database.transaction = async (steps) => {
    if (steps.some((step) => "delete" in step && step.delete === "session")) {
      throw new Error("the database is down")
    }

    return await transaction(steps)
  }

  await expectOk(browser.run("sign_in", { emailAddress: other, password }))
  expect(await getUserId(browser)).toBe(otherUserId)
  expect(app.logs).toMatchObject([{ type: "action_internal_error", action: "sign_in" }])
})
