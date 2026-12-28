import { describe, expect, test } from "vitest"
import type { AuthOptions } from "../src/index"
import { parsePasswordResetCode } from "../../../examples/tanstack-start-d1/src/lib/base"
import {
  advanceTime,
  type Browser,
  createTestApp,
  expectOk,
  getUserId,
  minute,
  password,
  signInWithOAuth,
  signUp,
  type TestApp,
  verifySignupPhoneNumber
} from "./helpers/app"
import { createDrizzlePostgresDatabase, createSQLiteDatabase } from "./helpers/databases"

const username = "Davey_Codez-1"
const lowercaseUsername = "davey_codez-1"

async function isAvailable(browser: Browser, value: string): Promise<boolean> {
  const result = await browser.sendAction("check_username_availability", { username: value })

  if (!result.ok) {
    throw new Error(result.errorCode)
  }

  return result.values.available
}

async function getUsernames(app: TestApp, userId: string): Promise<(string | null)[]> {
  const user = await app.auth.getUser(userId)
  return [user.username, user.displayUsername]
}

async function updateUsername(browser: Browser, newUsername: string): Promise<void> {
  await expectOk(browser.run("start_username_update"))
  await expectOk(browser.run("verify_username_update_user_password", { password }))
  await expectOk(browser.run("set_username_update_new_username", { newUsername }))
}

describe.each([
  ["SQLite", createSQLiteDatabase],
  ["Postgres", createDrizzlePostgresDatabase]
])("usernames (%s)", (_, createDatabase) => {
  test("can be chosen, used to sign in and changed", async () => {
    const app = await createTestApp({ username: true, createDatabase })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    expect(await getUsernames(app, userId)).toEqual([null, null])

    await expectOk(browser.run("set_username", { username }))
    expect(await getUsernames(app, userId)).toEqual([lowercaseUsername, username])

    for (const value of [username, lowercaseUsername, username.toUpperCase()]) {
      const otherBrowser = app.openBrowser()
      await expectOk(otherBrowser.run("sign_in", { username: value, password }))
      expect(await getUserId(app, otherBrowser)).toBe(userId)
    }

    expect(await browser.run("set_username", { username: "new-name" })).toBe("username_already_set")
    await updateUsername(browser, "new-name")
    expect(await getUsernames(app, userId)).toEqual(["new-name", "new-name"])

    expect(await app.openBrowser().run("sign_in", { username, password })).toBe("user_not_found")
    expect(await isAvailable(browser, username)).toBe(true)
    await app.database.close()
  })

  test("can't be shared, whatever the capitals", async () => {
    const app = await createTestApp({ username: true, createDatabase })
    const browser = app.openBrowser()
    const otherBrowser = app.openBrowser()
    await signUp(app, browser)
    const otherUserId = await signUp(app, otherBrowser, { emailAddress: "other@example.com" })
    await expectOk(browser.run("set_username", { username }))

    for (const value of [username, lowercaseUsername, username.toUpperCase()]) {
      expect(await isAvailable(app.openBrowser(), value)).toBe(false)

      expect(await otherBrowser.run("set_username", { username: value })).toBe(
        "username_already_used"
      )
    }

    expect(await getUsernames(app, otherUserId)).toEqual([null, null])

    // Changing only the capitals of your own username is fine.
    await expectOk(browser.run("set_username", { username: username.toUpperCase() }))
    await app.database.close()
  })
})

test("only one of two people gets a username", async () => {
  const app = await createTestApp({ username: true })
  const browsers = [app.openBrowser(), app.openBrowser()]
  await signUp(app, browsers[0]!)
  await signUp(app, browsers[1]!, { emailAddress: "other@example.com" })

  const results = await Promise.all(
    browsers.map((browser) => browser.run("set_username", { username }))
  )

  expect(results.sort()).toEqual(["ok", "username_already_used"])
})

test.each([
  "ab",
  "a".repeat(32),
  "davey codez",
  "davey.codez",
  "davey@example",
  "+davey",
  "davéy",
  ""
])("refuses %j", async (value) => {
  const app = await createTestApp({ username: true })
  const browser = app.openBrowser()
  await signUp(app, browser)

  expect(await browser.run("check_username_availability", { username: value })).toBe(
    "invalid_username"
  )

  expect(await browser.run("set_username", { username: value })).toBe("invalid_username")
  expect(await browser.run("sign_in", { username: value, password })).toBe("invalid_username")
})

test.each(["abc", "a".repeat(31), "123"])("accepts %j", async (value) => {
  const app = await createTestApp({ username: true })
  const browser = app.openBrowser()
  await signUp(app, browser)
  expect(await isAvailable(browser, value)).toBe(true)
  await expectOk(browser.run("set_username", { username: value }))
})

test("work with a phone number and with a connected account", async () => {
  const app = await createTestApp({
    methods: ["password", "oauth"],
    phoneNumber: true,
    username: true
  })

  const phoneBrowser = app.openBrowser()
  await verifySignupPhoneNumber(app, phoneBrowser, "+14155550123")
  await expectOk(phoneBrowser.run("set_signup_password", { password }))
  await expectOk(phoneBrowser.run("set_username", { username }))
  await expectOk(app.openBrowser().run("sign_in", { username, password }))

  const oauthBrowser = app.openBrowser()
  expect(await signInWithOAuth(app, oauthBrowser)).toBe("ok")
  await expectOk(oauthBrowser.run("set_username", { username: "no-password" }))

  expect(await app.openBrowser().run("sign_in", { username: "no-password", password })).toBe(
    "incorrect_password"
  )
})

test("signing in with one shares the password limit and sends the notice", async () => {
  const app = await createTestApp({ username: true })
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("set_username", { username }))
  await expectOk(app.openBrowser().run("sign_in", { username, password }))
  expect(app.emails.at(-1)!.type).toBe("sendSignedInNotificationEmail")
  const wrong = { password: "wrong password" }

  for (let index = 0; index < 2; index++) {
    expect(await browser.run("sign_in", { username, ...wrong })).toBe("incorrect_password")

    expect(await browser.run("sign_in", { emailAddress: "user@example.com", ...wrong })).toBe(
      "incorrect_password"
    )
  }

  expect(await browser.run("sign_in", { username, password })).toBe("rate_limited")
})

test("can be changed 5 times, until there were 5 minutes without a change", async () => {
  advanceTime(0)
  const app = await createTestApp({ username: true })
  const browser = app.openBrowser()
  await signUp(app, browser)

  await expectOk(browser.run("set_username", { username }))

  for (let index = 0; index < 4; index++) {
    await updateUsername(browser, `name-${index}`)
  }

  await expectOk(browser.run("start_username_update"))
  await expectOk(browser.run("verify_username_update_user_password", { password }))

  expect(await browser.run("set_username_update_new_username", { newUsername: "last" })).toBe(
    "rate_limited"
  )

  expect(await browser.run("set_username", { username: "NAME-3" })).toBe("rate_limited")
  advanceTime(5 * minute)
  await expectOk(browser.run("set_username_update_new_username", { newUsername: "last" }))
})

test("sign_in and start_password_reset take one identifier", async () => {
  const app = await createTestApp({ username: true, phoneNumber: true })
  const refused = "Unexpected response status code 400"

  for (const values of [
    { username, emailAddress: "user@example.com" },
    { username, phoneNumber: "+14155550123" },
    { username: 1 },
    {}
  ]) {
    await expect(
      app.openBrowser().run("sign_in", { ...values, password } as never)
    ).rejects.toThrow(refused)

    await expect(app.openBrowser().run("start_password_reset", values as never)).rejects.toThrow(
      refused
    )
  }

  // Codes would show where they were sent.
  for (const action of [
    "start_signup",
    "start_email_code_signin",
    "start_phone_code_signin"
  ] as const) {
    await expect(app.openBrowser().run(action, { username } as never)).rejects.toThrow(refused)
  }

  const appWithoutUsernames = await createTestApp()

  await expect(
    appWithoutUsernames.openBrowser().run("sign_in", { username, password })
  ).rejects.toThrow(refused)

  await expect(
    appWithoutUsernames.openBrowser().run("start_password_reset", { username })
  ).rejects.toThrow(refused)
})

describe.each([
  ["SQLite", createSQLiteDatabase],
  ["Postgres", createDrizzlePostgresDatabase]
])("password reset (%s)", (_, createDatabase) => {
  const phoneNumber = "+14155550123"
  const newPassword = "a new password for tests"

  async function createPhoneUser(app: TestApp): Promise<void> {
    const browser = app.openBrowser()
    await verifySignupPhoneNumber(app, browser, phoneNumber)
    await expectOk(browser.run("set_signup_password", { password }))
    await expectOk(browser.run("set_username", { username }))
  }

  async function startedWithUsername(app: TestApp, browser: Browser): Promise<boolean> {
    const { passwordResetSession } = await app.auth.validateRequestPasswordResetToken(
      browser.openPage()
    )

    return passwordResetSession.startedWithUsername
  }

  test("sends the code by email and never says where", async () => {
    const app = await createTestApp({ createDatabase, username: true, phoneNumber: true })
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("set_username", { username }))
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    const textCount = app.texts.length

    const resetBrowser = app.openBrowser()

    expect(
      await resetBrowser.sendAction("start_password_reset", { username: username.toUpperCase() })
    ).toEqual({
      ok: true,
      requestId: expect.any(String),
      values: { passwordResetSessionId: expect.any(String) }
    })

    expect(app.emails.at(-1)!.type).toBe("sendPasswordResetEmailCodeEmail")
    const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")
    expect(parsePasswordResetCode(emailCode)).toEqual({ emailCode })
    expect(app.texts).toHaveLength(textCount)
    expect(await startedWithUsername(app, resetBrowser)).toBe(true)

    const emailBrowser = app.openBrowser()

    await expectOk(emailBrowser.run("start_password_reset", { emailAddress: "user@example.com" }))

    expect(await startedWithUsername(app, emailBrowser)).toBe(false)

    await expectOk(resetBrowser.run("verify_password_reset_email_code", { emailCode }))

    await expectOk(resetBrowser.run("set_password_reset_new_password", { newPassword }))
    await expectOk(app.openBrowser().run("sign_in", { username, password: newPassword }))
  })

  test("sends the code by text without an email address", async () => {
    const app = await createTestApp({ createDatabase, username: true, phoneNumber: true })
    advanceTime(0)
    await createPhoneUser(app)
    advanceTime(minute)
    const browser = app.openBrowser()
    await expectOk(browser.run("start_password_reset", { username }))
    expect(await startedWithUsername(app, browser)).toBe(true)

    const phoneCode = app.lastCode("sendPasswordResetPhoneCode")
    expect(parsePasswordResetCode(phoneCode)).toEqual({ phoneCode })
    await expectOk(browser.run("verify_password_reset_phone_code", { phoneCode }))

    await expectOk(browser.run("set_password_reset_new_password", { newPassword }))
    await expectOk(app.openBrowser().run("sign_in", { username, password: newPassword }))
  })

  test("returns user_not_found if there is nowhere to send it", async () => {
    const app = await createTestApp({
      createDatabase,
      username: true,
      phoneNumber: true,
      passwordReset: { emailAddress: true }
    })

    await createPhoneUser(app)
    const browser = app.openBrowser()
    expect(await browser.run("start_password_reset", { username })).toBe("user_not_found")
    expect(await browser.run("start_password_reset", { username: "nobody" })).toBe("user_not_found")
    expect(await browser.run("start_password_reset", { username: "a" })).toBe("invalid_username")
  })

  test("shares the limit with the email address", async () => {
    const app = await createTestApp({ createDatabase, username: true })
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("set_username", { username }))
    const results = []

    for (let index = 0; index < 10; index++) {
      results.push(await app.openBrowser().run("start_password_reset", { username }))
    }

    expect(results).toContain("rate_limited")

    expect(
      await app.openBrowser().run("start_password_reset", { emailAddress: "user@example.com" })
    ).toBe("rate_limited")
  })
})

test("logs a change", async () => {
  const app = await createTestApp({ username: true, logs: { requestEvent: true } })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await expectOk(browser.run("set_username", { username }))

  expect(JSON.stringify(app.logs.at(-1))).toMatch(
    new RegExp(`username_updated.*${username}|${username}.*username_updated`)
  )

  expect(JSON.stringify(app.logs.at(-1))).toContain(userId)
})

test("turning usernames off keeps them, and refuses every action that takes one", async () => {
  const app = await createTestApp({ username: true })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await expectOk(browser.run("set_username", { username: "Davey" }))

  const createLaterApp = async (username: AuthOptions["username"]) =>
    await createTestApp({
      username: true,
      createDatabase: async () => app.database,
      changeOptions: (options) => ({ ...options, username })
    })

  for (const off of [false, { enabled: false }]) {
    const laterApp = await createLaterApp(off)
    const visitor = laterApp.openBrowser()
    await expectOk(visitor.run("sign_in", { emailAddress: "user@example.com", password }))
    await expect(visitor.run("sign_in", { username: "Davey", password })).rejects.toThrow("400")
    await expect(visitor.run("set_username", { username: "Ada" })).rejects.toThrow("400")
    await expect(visitor.run("start_username_update")).rejects.toThrow("400")

    // New accounts still work with the columns.
    await signUp(laterApp, laterApp.openBrowser(), { emailAddress: `${typeof off}@example.com` })
  }

  const { auth, openBrowser } = await createLaterApp(true)
  expect(await auth.getUser(userId)).toMatchObject({ displayUsername: "Davey" })
  await expectOk(openBrowser().run("sign_in", { username: "Davey", password }))
})
