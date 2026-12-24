import { beforeEach, describe, expect, test, vi } from "vitest"
import {
  createAuth,
  InvalidAuthSessionTokenError,
  type SessionOptions,
  type SetCookie
} from "../src/index"
import {
  advanceTime,
  type Browser,
  createTestApp,
  day,
  expectOk,
  hour,
  minute,
  signUp,
  type TestApp,
  type TestAppOptions
} from "./helpers/app"
import { createDrizzlePostgresDatabase, createSQLiteDatabase } from "./helpers/databases"

const second = 1000
const hourSeconds = 60 * 60
const daySeconds = 24 * hourSeconds
const maxSeconds = 100 * 365 * daySeconds

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01") })
})

async function setup(session?: SessionOptions, options: TestAppOptions = {}) {
  const setCookie = vi.fn<SetCookie>()
  const app = await createTestApp({ ...options, session, setCookie })
  const browser = app.openBrowser()
  await signUp(app, browser)
  setCookie.mockClear()
  return { app, browser, setCookie }
}

async function use(app: TestApp, browser: Browser) {
  const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
  return authSession
}

describe.each([
  ["the defaults", undefined, 7 * day, hour],
  ["no values", { expiresIn: undefined, updateAge: undefined }, 7 * day, hour],
  ["both", { expiresIn: 30 * daySeconds, updateAge: daySeconds }, 30 * day, day],
  ["both, for a short session", { expiresIn: hourSeconds, updateAge: 300 }, hour, 5 * minute],
  ["only expiresIn", { expiresIn: 30 * daySeconds }, 30 * day, hour],
  ["only updateAge", { updateAge: daySeconds }, 7 * day, day],
  ["expiresIn of 2 hours", { expiresIn: 2 * hourSeconds }, 2 * hour, hour],
  ["expiresIn of 90 minutes", { expiresIn: 90 * 60 }, 90 * minute, 45 * minute],
  ["expiresIn of an hour", { expiresIn: hourSeconds }, hour, 30 * minute],
  ["the shortest expiresIn", { expiresIn: 2 }, 2 * second, second],
  ["an odd expiresIn", { expiresIn: 11 }, 11 * second, 5 * second],
  ["the longest expiresIn", { expiresIn: maxSeconds }, maxSeconds * second, hour]
])("with %s", (_, session, lifetime, updateAge) => {
  test("extends a session once updateAge has passed", async () => {
    const { app, browser, setCookie } = await setup(session)
    const created = await use(app, browser)
    expect(created.expiresAt.getTime()).toBe(Date.now() + lifetime)

    advanceTime(updateAge - 1)
    expect(await use(app, browser)).toEqual(created)
    expect(setCookie).not.toHaveBeenCalled()

    advanceTime(1)
    const extended = await use(app, browser)
    expect(extended.createdAt).toEqual(created.createdAt)
    expect(extended.updatedAt.getTime()).toBe(Date.now())
    expect(extended.expiresAt.getTime()).toBe(Date.now() + lifetime)
    expect(setCookie).toHaveBeenCalledOnce()
  })

  test("ends an unused session after expiresIn", async () => {
    const { app, browser } = await setup(session)
    advanceTime(lifetime - 1)
    await use(app, browser)
    advanceTime(lifetime)
    await expect(use(app, browser)).rejects.toThrow(InvalidAuthSessionTokenError)
  })
})

test("keeps the cookie for 400 days", async () => {
  const { app, browser, setCookie } = await setup({ expiresIn: hourSeconds })
  advanceTime(30 * minute)
  await use(app, browser)
  expect(setCookie.mock.calls[0]![2].maxAge).toBe(400 * daySeconds)
})

test("the shortest session is extended once a second, not on every use", async () => {
  const { app, browser, setCookie } = await setup({ expiresIn: 2 })
  const created = await use(app, browser)
  expect(setCookie).not.toHaveBeenCalled()

  advanceTime(second)
  const authSessions = await Promise.all([1, 2, 3, 4].map(() => use(app, browser)))
  expect(setCookie).toHaveBeenCalledOnce()

  for (const { expiresAt } of authSessions) {
    expect(expiresAt.getTime()).toBe(created.expiresAt.getTime() + second)
  }
})

test("the shortest session lasts more than a second when it starts late in one", async () => {
  advanceTime(999)
  const { app, browser } = await setup({ expiresIn: 2 })
  advanceTime(second)
  await use(app, browser)
})

test.each([
  ["SQLite", createSQLiteDatabase],
  ["Postgres", createDrizzlePostgresDatabase]
])("extends a session once when requests arrive together, on %s", async (_, createDatabase) => {
  const { app, browser, setCookie } = await setup(
    { expiresIn: 30 * daySeconds, updateAge: daySeconds },
    { createDatabase }
  )

  advanceTime(day)
  const authSessions = await Promise.all([1, 2, 3, 4].map(() => use(app, browser)))
  expect(setCookie).toHaveBeenCalledOnce()

  for (const authSession of authSessions) {
    expect(authSession.updatedAt.getTime()).toBe(Date.now())
    expect(authSession.expiresAt.getTime()).toBe(Date.now() + 30 * day)
  }

  await app.database.close()
})

test("each createAuth keeps its own settings", async () => {
  const short = await setup({ expiresIn: hourSeconds })
  const long = await setup({ expiresIn: 30 * daySeconds, updateAge: daySeconds })
  const standard = await setup()

  const getLifetime = async ({ app, browser }: typeof short) =>
    (await use(app, browser)).expiresAt.getTime() - Date.now()

  expect(await getLifetime(short)).toBe(hour)
  expect(await getLifetime(long)).toBe(30 * day)
  expect(await getLifetime(standard)).toBe(7 * day)
})

describe("after changing the settings", () => {
  // The same database with other settings, as after a deploy.
  function redeploy(app: TestApp, session: SessionOptions) {
    const send = async () => {}

    const auth = createAuth({
      database: app.database.database,
      session,
      password: { sendPasswordResetEmailCodeEmail: send },
      emailAddress: {
        sendSignupEmailAddressVerificationCodeEmail: send,
        sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send
      }
    })

    return { ...app, auth }
  }

  test("a session keeps its end until it's next extended", async () => {
    const { app, browser } = await setup()
    const { expiresAt } = await use(app, browser)
    const longer = redeploy(app, { expiresIn: 30 * daySeconds, updateAge: daySeconds })
    advanceTime(day - second)
    expect((await use(longer, browser)).expiresAt).toEqual(expiresAt)
    advanceTime(second)
    expect((await use(longer, browser)).expiresAt.getTime()).toBe(Date.now() + 30 * day)
    const shorter = redeploy(app, { expiresIn: hourSeconds })
    advanceTime(30 * minute)
    expect((await use(shorter, browser)).expiresAt.getTime()).toBe(Date.now() + hour)
  })

  test("an ended session doesn't come back", async () => {
    const { app, browser } = await setup()
    advanceTime(7 * day)
    const longer = redeploy(app, { expiresIn: 30 * daySeconds })
    await expect(use(longer, browser)).rejects.toThrow(InvalidAuthSessionTokenError)
  })

  test("caps reported expiresAt for existing sessions before their first renewal under maxAge", async () => {
    const { app, browser } = await setup()
    const userId = (await use(app, browser)).userId
    const createdAt = Date.now()
    const capped = redeploy(app, { expiresIn: hourSeconds, maxAge: 2 * hourSeconds })

    advanceTime(10 * minute)

    const validated = await use(capped, browser)
    expect(validated.expiresAt.getTime()).toBe(createdAt + 2 * hour)

    const [listed] = await capped.auth.getUserAuthSessions(userId)
    expect(listed?.expiresAt.getTime()).toBe(createdAt + 2 * hour)
  })

  test("a session ended only by maxAge comes back without it, unless it's deleted", async () => {
    const { app, browser } = await setup()
    const { userId, expiresAt } = await use(app, browser)
    const capped = redeploy(app, { expiresIn: hourSeconds, maxAge: 2 * hourSeconds })

    advanceTime(3 * hour)
    await expect(use(capped, browser)).rejects.toThrow(InvalidAuthSessionTokenError)
    expect(await capped.auth.getUserAuthSessions(userId)).toEqual([])

    const [listed] = await app.auth.getUserAuthSessions(userId)
    expect(listed?.expiresAt).toEqual(expiresAt)
    expect((await use(app, browser)).userId).toBe(userId)

    await capped.auth.deleteUserAuthSessions(userId)
    await expect(use(app, browser)).rejects.toThrow(InvalidAuthSessionTokenError)
    expect(await app.auth.getUserAuthSessions(userId)).toEqual([])
  })
})

test("sign-ups and account changes still last an hour", async () => {
  const { app, browser } = await setup({ expiresIn: 30 * daySeconds, updateAge: daySeconds })
  const newBrowser = app.openBrowser()
  await expectOk(newBrowser.run("start_signup", { emailAddress: "new@example.com" }))
  await expectOk(newBrowser.run("start_password_reset", { emailAddress: "user@example.com" }))
  await expectOk(browser.run("start_email_address_update"))

  const validateAll = () => [
    app.auth.validateRequestSignupSessionToken(newBrowser.openPage()),
    app.auth.validateRequestPasswordResetToken(newBrowser.openPage()),
    app.auth.validateRequestEmailAddressUpdateSessionToken(browser.openPage()),
    app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())
  ]

  advanceTime(hour - second)
  await Promise.all(validateAll())
  advanceTime(second)

  for (const validation of validateAll()) {
    await expect(validation).rejects.toThrow(/^invalid/)
  }
})

test("refuses a session of one second, which could never be extended", async () => {
  await expect(createTestApp({ session: { expiresIn: 1 } })).rejects.toThrow("from 2 to")
})

describe.each([
  ["expiresIn", 2],
  ["updateAge", 1],
  ["maxAge", 2]
])("%s", (name, minSeconds) => {
  test.each([0, -1, 1.5, 2.5, NaN, Infinity, maxSeconds + 1, "3600", null])(
    "refuses %j seconds",
    async (seconds) => {
      await expect(
        createTestApp({ session: { [name]: seconds } as SessionOptions })
      ).rejects.toThrow(
        `session.${name} must be a whole number of seconds, from ${minSeconds} to ${maxSeconds}`
      )
    }
  )
})

test("refuses a maxAge of 1 second", async () => {
  await expect(createTestApp({ session: { maxAge: 1 } })).rejects.toThrow("from 2 to")
})

test.each([
  { expiresIn: hourSeconds, updateAge: hourSeconds },
  { expiresIn: hourSeconds, updateAge: hourSeconds + 1 },
  { updateAge: 7 * daySeconds }
])("refuses an updateAge that isn't less than expiresIn: %j", async (session) => {
  await expect(createTestApp({ session })).rejects.toThrow("session.updateAge must be less than")
})

test.each([{ expiresIn: hourSeconds, maxAge: hourSeconds - 1 }, { maxAge: 7 * daySeconds - 1 }])(
  "refuses a maxAge that is less than expiresIn: %j",
  async (session) => {
    await expect(createTestApp({ session })).rejects.toThrow(
      "session.maxAge must be at least session.expiresIn"
    )
  }
)

describe("session.maxAge", () => {
  test("caps sliding renewal and ends the session at createdAt + maxAge", async () => {
    const { app, browser } = await setup({
      expiresIn: hourSeconds,
      updateAge: 600,
      maxAge: 2 * hourSeconds,
      accountSwitching: true
    })

    const initial = await use(app, browser)
    const absoluteEnd = initial.createdAt.getTime() + 2 * hour
    expect(initial.expiresAt.getTime()).toBe(initial.createdAt.getTime() + hour)

    // Keep extending repeatedly; expiresAt must never pass createdAt + maxAge.
    advanceTime(45 * minute)
    const firstExtend = await use(app, browser)
    expect(firstExtend.expiresAt.getTime()).toBe(initial.createdAt.getTime() + 105 * minute)

    advanceTime(45 * minute)
    const capped = await use(app, browser)
    expect(capped.expiresAt.getTime()).toBe(absoluteEnd)

    advanceTime(29 * minute)
    expect((await use(app, browser)).expiresAt.getTime()).toBe(absoluteEnd)
    expect(await app.auth.getUserAuthSessions(initial.userId)).toHaveLength(1)
    expect(await app.auth.getDeviceAuthSessions(browser.openPage())).toHaveLength(1)

    // At exactly createdAt + maxAge, the session expires across all checks.
    advanceTime(minute)
    await expect(use(app, browser)).rejects.toThrow(InvalidAuthSessionTokenError)
    expect(await app.auth.getUserAuthSessions(initial.userId)).toEqual([])
    expect(await app.auth.getDeviceAuthSessions(browser.openPage())).toEqual([])
  })

  test("enforces a newly shortened maxAge immediately and cleans up aged sessions", async () => {
    const { app, browser } = await setup({
      expiresIn: 7 * daySeconds,
      accountSwitching: true
    })

    const created = await use(app, browser)
    advanceTime(3 * hour)

    const send = async () => {}

    const stricterAuth = createAuth({
      database: app.database.database,
      session: { expiresIn: hourSeconds, maxAge: 2 * hourSeconds, accountSwitching: true },
      password: { sendPasswordResetEmailCodeEmail: send },
      emailAddress: {
        sendSignupEmailAddressVerificationCodeEmail: send,
        sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send
      }
    })

    await expect(stricterAuth.validateRequestAuthSessionToken(browser.openPage())).rejects.toThrow(
      InvalidAuthSessionTokenError
    )

    expect(await stricterAuth.getUserAuthSessions(created.userId)).toEqual([])
    expect(await stricterAuth.getDeviceAuthSessions(browser.openPage())).toEqual([])

    // Cleanup waits the 2-hour delay past maxAge (2h + 2h = 4h from creation).
    await stricterAuth.cleanDatabase()
    expect(await app.database.count("session")).toBe(1)

    advanceTime(hour)
    await stricterAuth.cleanDatabase()
    expect(await app.database.count("session")).toBe(0)
  })
})
