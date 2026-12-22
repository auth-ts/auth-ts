import { describe, expect, test, vi } from "vitest"
import {
  type AuthDatabase,
  InvalidAuthSessionTokenError,
  type SessionOptions,
  type SetCookie
} from "../src/index"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  day,
  expectOk,
  hour,
  minute,
  newPassword,
  password,
  signInWithOAuth,
  signUp,
  type TestApp,
  verifySignupPhoneNumber
} from "./helpers/app"
import { createDrizzlePostgresDatabase, createSQLiteDatabase } from "./helpers/databases"
import { createPasskey } from "./helpers/passkey"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"
const passkey = createPasskey()

const laptop = {
  "X-Real-IP": "203.0.113.1",
  "CF-IPCountry": "US",
  "User-Agent": "Laptop browser"
}

const phone = {
  "X-Real-IP": "2001:db8::1",
  "CF-IPCountry": "FR",
  "User-Agent": "Phone browser"
}

const laptopDetails = { ipAddress: "203.0.113.1", ipCountry: "US", userAgent: "Laptop browser" }
const phoneDetails = { ipAddress: "2001:db8::1", ipCountry: "FR", userAgent: "Phone browser" }
const noDetails = { ipAddress: null, ipCountry: null, userAgent: null }

async function createApp(session?: SessionOptions) {
  return await createTestApp({
    session,
    methods: allMethodsWithOAuth,
    phoneNumber: true,
    clientIPCountryHeader: "CF-IPCountry"
  })
}

async function getCurrentAuthSession(app: TestApp, browser: Browser) {
  const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
  return authSession
}

async function countUpdates(app: TestApp, sqlite: boolean) {
  const statements = sqlite
    ? [
        "CREATE TABLE updates (id TEXT)",
        "CREATE TRIGGER count_updates AFTER UPDATE ON auth_session BEGIN INSERT INTO updates VALUES (new.id); END"
      ]
    : [
        "CREATE TABLE updates (id TEXT)",
        `CREATE FUNCTION count_updates() RETURNS trigger AS $$ BEGIN
          INSERT INTO updates VALUES (NEW.id);
          RETURN NEW;
        END $$ LANGUAGE plpgsql`,
        "CREATE TRIGGER count_updates AFTER UPDATE ON auth_session FOR EACH ROW EXECUTE FUNCTION count_updates()"
      ]

  for (const statement of statements) {
    await app.database.query(statement)
  }
}

describe.each([
  ["7 days", undefined, 7 * day],
  ["30 days", { expiresIn: 60 * 60 * 24 * 30 }, 30 * day],
  ["half an hour", { expiresIn: 60 * 30 }, 30 * minute]
])("a new session lasts %s, and records where it's from", (_, session, lifetime) => {
  const signUps: Record<string, (app: TestApp, browser: Browser) => Promise<unknown>> = {
    "sign-up with a password": (app, browser) => signUp(app, browser),
    "sign-up with a passkey": (app, browser) => signUp(app, browser, { passkey }),
    "sign-up without either": (app, browser) => signUp(app, browser, { password: null }),
    "sign-up with a phone number": async (app, browser) => {
      await verifySignupPhoneNumber(app, browser, phoneNumber)
      await expectOk(browser.run("set_signup_password", { password }))
    },
    "sign-up with OAuth": (app, browser) => signInWithOAuth(app, browser)
  }

  const signIns: Record<string, (app: TestApp, browser: Browser) => Promise<unknown>> = {
    "a password": (_, browser) => expectOk(browser.run("sign_in", { emailAddress, password })),
    "an email code": async (app, browser) => {
      await expectOk(browser.run("start_email_code_signin", { emailAddress }))
      const emailCode = app.lastCode("sendSigninEmailCode")
      await expectOk(browser.run("verify_email_code_signin_email_code", { emailCode }))
    },
    "a phone code": async (app, browser) => {
      await expectOk(browser.run("start_phone_code_signin", { phoneNumber }))
      const phoneCode = app.lastCode("sendSigninPhoneCode")
      await expectOk(browser.run("verify_phone_code_signin_phone_code", { phoneCode }))
    },
    "a passkey": async (app, browser) => {
      const attempt = await app.auth.createPasskeySigninAttempt()

      await expectOk(
        browser.run("verify_passkey_signin_webauthn_signature", {
          passkeySigninAttemptId: attempt.id,
          ...passkey.sign(attempt.challenge)
        })
      )
    },
    OAuth: (app, browser) => signInWithOAuth(app, browser),
    "a password reset": async (app, browser) => {
      await expectOk(browser.run("start_password_reset", { emailAddress }))
      const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")
      await expectOk(browser.run("verify_password_reset_email_code", { emailCode }))
      await expectOk(browser.run("set_password_reset_new_password", { newPassword }))
    }
  }

  async function expectDetails(app: TestApp, browser: Browser) {
    const authSession = await getCurrentAuthSession(app, browser)
    expect(authSession).toMatchObject(phoneDetails)
    expect(authSession.updatedAt).toEqual(authSession.createdAt)
    expect(Date.now() - authSession.createdAt.getTime()).toBeLessThan(minute)
    expect(authSession.expiresAt.getTime()).toBe(authSession.createdAt.getTime() + lifetime)
  }

  test.each(Object.entries(signUps))("%s", async (_, run) => {
    const app = await createApp(session)
    const browser = app.openBrowser({ headers: phone })
    await run(app, browser)
    await expectDetails(app, browser)
  })

  test.each(Object.entries(signIns))("signing in with %s", async (name, run) => {
    const app = await createApp(session)
    const laptopBrowser = app.openBrowser({ headers: laptop })
    await signUp(app, laptopBrowser, name === "a passkey" ? { passkey } : {})
    await app.database.query(`UPDATE "user" SET phone_number = '${phoneNumber}'`)
    const browser = app.openBrowser({ headers: phone })
    await run(app, browser)
    await expectDetails(app, browser)
  })
})

test("details are null without headers", async () => {
  const app = await createApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  expect(await getCurrentAuthSession(app, browser)).toMatchObject(noDetails)
})

test("the country is null until its header is set", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser({ headers: laptop })
  await signUp(app, browser)

  expect(await getCurrentAuthSession(app, browser)).toMatchObject({
    ...laptopDetails,
    ipCountry: null
  })
})

test.each([
  ["US", "US"],
  ["fr", "FR"],
  ["Gb", "GB"],
  ["", null],
  ["XX", null],
  ["xx", null],
  ["T1", null],
  ["USA", null],
  ["U", null],
  ["U1", null],
  ["US, FR", null],
  ["<b>", null]
])("the country %j is stored as %j", async (header, ipCountry) => {
  const app = await createApp()
  const browser = app.openBrowser({ headers: { "CF-IPCountry": header } })
  await signUp(app, browser)
  expect((await getCurrentAuthSession(app, browser)).ipCountry).toBe(ipCountry)
})

test("headers are stored as text and cut to a fixed length", async () => {
  const app = await createApp()
  const userAgent = `'); DROP TABLE auth_session; -- <script>${"a".repeat(1000)}`

  const browser = app.openBrowser({
    headers: { "X-Real-IP": "1".repeat(46), "User-Agent": userAgent }
  })

  await signUp(app, browser)

  expect(await getCurrentAuthSession(app, browser)).toMatchObject({
    ipAddress: null,
    userAgent: userAgent.slice(0, 512)
  })
})

describe("extending a session", () => {
  test("writes the new time and details at once, and keeps when it was created", async () => {
    const app = await createApp()
    const browser = app.openBrowser({ headers: laptop })
    await signUp(app, browser)
    const before = await getCurrentAuthSession(app, browser)
    await countUpdates(app, true)

    const travellingBrowser = app.openBrowser({ headers: phone })
    browser.cookies.forEach((value, name) => travellingBrowser.cookies.set(name, value))
    advanceTime(hour - minute)
    expect(await getCurrentAuthSession(app, travellingBrowser)).toEqual(before)
    expect(await app.database.count("updates")).toBe(0)

    advanceTime(minute)
    const after = await getCurrentAuthSession(app, travellingBrowser)
    expect(await app.database.count("updates")).toBe(1)
    expect(after).toMatchObject({ id: before.id, createdAt: before.createdAt, ...phoneDetails })
    expect(after.updatedAt.getTime()).toBeGreaterThanOrEqual(before.updatedAt.getTime() + hour)
    expect(after.expiresAt.getTime()).toBe(after.updatedAt.getTime() + 7 * day)

    advanceTime(minute)
    expect(await getCurrentAuthSession(app, browser)).toEqual(after)
    expect(await app.database.count("updates")).toBe(1)
  })

  test.each([
    ["SQLite", createSQLiteDatabase],
    ["Postgres", createDrizzlePostgresDatabase]
  ])("happens once when four requests arrive at once, on %s", async (_, createDatabase) => {
    const setCookie = vi.fn<SetCookie>()
    const app = await createTestApp({ createDatabase, setCookie })
    const browser = app.openBrowser()
    await signUp(app, browser)
    await countUpdates(app, createDatabase === createSQLiteDatabase)
    advanceTime(hour)
    setCookie.mockClear()

    const pages = ["203.0.113.1", "203.0.113.2", "203.0.113.3", "203.0.113.4"].map((ipAddress) => {
      const tab = app.openBrowser({ headers: { "X-Real-IP": ipAddress } })
      browser.cookies.forEach((value, name) => tab.cookies.set(name, value))
      return app.auth.validateRequestAuthSessionToken(tab.openPage())
    })

    const results = await Promise.all(pages)
    expect(await app.database.count("updates")).toBe(1)
    expect(setCookie).toHaveBeenCalledOnce()
    const stored = await getCurrentAuthSession(app, browser)
    expect(results.map(({ authSession }) => authSession)).toEqual([stored, stored, stored, stored])
    await app.database.close()
  })

  test("doesn't bring back a session that is signed out at the same time", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    await signUp(app, browser)
    advanceTime(hour)
    const database = app.database.database as AuthDatabase
    const query = database.query.bind(database)

    vi.spyOn(database, "query").mockImplementation(async (statement, params) => {
      if (statement.startsWith("UPDATE auth_session")) {
        await app.database.query("DELETE FROM auth_session")
      }

      return await query(statement, params)
    })

    await expect(getCurrentAuthSession(app, browser)).rejects.toThrow(InvalidAuthSessionTokenError)
  })

  test("clears details that are gone", async () => {
    const app = await createApp()
    const browser = app.openBrowser({ headers: laptop })
    await signUp(app, browser)
    const plainBrowser = app.openBrowser({ headers: { "CF-IPCountry": "XX" } })
    browser.cookies.forEach((value, name) => plainBrowser.cookies.set(name, value))
    advanceTime(hour)
    expect(await getCurrentAuthSession(app, plainBrowser)).toMatchObject(noDetails)
  })

  test("happens in actions too", async () => {
    const app = await createApp()
    const browser = app.openBrowser({ headers: laptop })
    const userId = await signUp(app, browser)
    const phoneBrowser = app.openBrowser({ headers: phone })
    browser.cookies.forEach((value, name) => phoneBrowser.cookies.set(name, value))
    advanceTime(hour)
    await expectOk(phoneBrowser.run("start_account_deletion"))
    expect(await app.auth.getUserAuthSessions(userId)).toMatchObject([phoneDetails])
  })

  test("works from another IP address, country and browser", async () => {
    const app = await createApp()
    const browser = app.openBrowser({ headers: laptop })
    await signUp(app, browser)
    const phoneBrowser = app.openBrowser({ headers: phone })
    browser.cookies.forEach((value, name) => phoneBrowser.cookies.set(name, value))
    await expectOk(phoneBrowser.run("sign_out"))
  })
})

describe("getUserAuthSessions", () => {
  test("lists what a user can know about their sessions, without secrets", async () => {
    const app = await createApp()
    const browser = app.openBrowser({ headers: laptop })
    const userId = await signUp(app, browser)
    const authSession = await getCurrentAuthSession(app, browser)

    expect(await app.auth.getUserAuthSessions(userId)).toEqual([
      {
        id: authSession.id,
        createdAt: authSession.createdAt,
        updatedAt: authSession.updatedAt,
        expiresAt: authSession.expiresAt,
        ...laptopDetails
      }
    ])
  })

  test("puts the last used first, and the current one can be found by its ID", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    advanceTime(minute)
    const secondBrowser = app.openBrowser()
    await expectOk(secondBrowser.run("sign_in", { emailAddress, password }))
    const first = await getCurrentAuthSession(app, browser)
    const second = await getCurrentAuthSession(app, secondBrowser)

    const getIds = async () =>
      (await app.auth.getUserAuthSessions(userId)).map((authSession) => authSession.id)

    expect(await getIds()).toEqual([second.id, first.id])
    advanceTime(hour)
    await getCurrentAuthSession(app, browser)
    expect(await getIds()).toEqual([first.id, second.id])

    await app.database.query("UPDATE auth_session SET updated_at = 0")
    expect(await getIds()).toEqual([second.id, first.id])
    await app.database.query("UPDATE auth_session SET created_at = 0")
    expect(await getIds()).toEqual([first.id, second.id].sort())
  })

  test("leaves out expired sessions and other users' sessions", async () => {
    const app = await createApp()
    const userId = await signUp(app, app.openBrowser())
    const otherUserId = await signUp(app, app.openBrowser(), { emailAddress: "other@example.com" })
    advanceTime(6 * day)
    const browser = app.openBrowser()
    await expectOk(browser.run("sign_in", { emailAddress, password }))
    expect(await app.auth.getUserAuthSessions(userId)).toHaveLength(2)
    advanceTime(day)
    const { id } = await getCurrentAuthSession(app, browser)
    expect(await app.auth.getUserAuthSessions(userId)).toMatchObject([{ id }])
    expect(await app.auth.getUserAuthSessions(otherUserId)).toEqual([])
    expect(await app.auth.getUserAuthSessions("a")).toEqual([])
  })

  test("doesn't extend anything", async () => {
    const app = await createApp()
    const userId = await signUp(app, app.openBrowser())
    const before = await app.auth.getUserAuthSessions(userId)
    advanceTime(day)
    expect(await app.auth.getUserAuthSessions(userId)).toEqual(before)
  })

  test("hides the reason for an error, and logs it", async () => {
    const app = await createApp()
    await app.database.close()
    await expect(app.auth.getUserAuthSessions("a")).rejects.toThrow(/^unexpected error/)
    expect(app.logs).toMatchObject([{ type: "request_error", action: "getUserAuthSessions" }])
  })
})
