import { afterEach, describe, expect, test } from "vitest"
import { InvalidAuthSessionTokenError } from "../src/index"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  expectOk,
  hour,
  oauthURLs,
  password,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startPasskeyOnlyFlows,
  startApplicationAction,
  type TestApp,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import {
  createDrizzlePostgresDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys
} from "./helpers/databases"

const emailAddress = "user@example.com"

const operationTables = [
  "account_deletion_session",
  "application_action_session",
  "auth_session_deletion_session",
  "email_address_update_session",
  "identity_verification_session",
  "oauth_account_connection_session",
  "oauth_account_disconnection_session",
  "passkey_deletion_session",
  "passkey_only_update_session",
  "passkey_registration_session",
  "password_update_session",
  "phone_number_update_session",
  "recovery_code_generation_session",
  "username_update_session"
]

let app: TestApp

afterEach(() => app.database.close())

const databases = {
  SQLite: createSQLiteDatabase,
  "SQLite without foreign keys": createSQLiteDatabaseWithoutForeignKeys,
  Postgres: createDrizzlePostgresDatabase
}

describe.each(Object.entries(databases))("on %s", (_, createDatabase) => {
  async function createApp() {
    app = await createTestApp({
      methods: allMethodsWithOAuth,
      allowPasskeyOnly: true,
      phoneNumber: true,
      username: true,
      applicationActions: ["export_data"],
      rateLimit: false,
      createDatabase
    })
  }

  async function signIn(): Promise<Browser> {
    const browser = app.openBrowser()
    await expectOk(browser.run("sign_in", { emailAddress, password }))
    return browser
  }

  const validate = (browser: Browser) =>
    app.auth.validateRequestAuthSessionToken(browser.openPage())

  const expectSignedOut = (browser: Browser) =>
    expect(validate(browser)).rejects.toThrow(InvalidAuthSessionTokenError)

  test("signs a user out everywhere, and nobody else", async () => {
    await createApp()
    const laptop = app.openBrowser()
    const userId = await signUp(app, laptop)
    const other = app.openBrowser()
    const otherUserId = await signUp(app, other, { emailAddress: "other@example.com" })
    await expectOk(other.run("start_account_deletion"))

    expect(await app.auth.deleteUserAuthSessions(userId)).toBeUndefined()
    await expectSignedOut(laptop)

    const browsers = [await signIn(), await signIn(), await signIn()]
    expect(await app.auth.getUserAuthSessions(userId)).toHaveLength(3)
    await app.auth.deleteUserAuthSessions(userId)
    for (const browser of browsers) await expectSignedOut(browser)
    expect(await app.auth.getUserAuthSessions(userId)).toEqual([])

    expect((await validate(other)).authSession.userId).toBe(otherUserId)
    expect(await app.database.count("account_deletion_session")).toBe(1)
  })

  test("does nothing without sessions, however often it's called", async () => {
    await createApp()
    const userId = await signUp(app, app.openBrowser())
    await app.auth.deleteUserAuthSessions(userId)
    await app.auth.deleteUserAuthSessions(userId)
    await app.auth.deleteUserAuthSessions("a")
    await signIn()

    await Promise.all([
      app.auth.deleteUserAuthSessions(userId),
      app.auth.deleteUserAuthSessions(userId)
    ])

    expect(await app.database.count("auth_session")).toBe(0)
    expect(await app.database.count("user")).toBe(1)
    expect(app.logs).toEqual([])
  })

  test("ends everything the user had started while signed in", async () => {
    await createApp()
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const passkeyId = await registerPasskey(app, browser)
    expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    const oauthAccountId = oauthAccount!.id
    await startPasskeyOnlyFlows(app, browser, "Davey")

    await expectOk(browser.run("start_email_address_update"))
    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(browser.run("start_password_update"))
    await expectOk(browser.run("start_passkey_registration"))
    await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
    await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))

    await expectOk(
      browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs })
    )

    await expectOk(browser.run("start_auth_session_deletion", { allOtherDevices: true }))
    await startApplicationAction(app, browser, "a")
    await expectOk(browser.run("start_account_deletion"))

    for (const table of operationTables) {
      expect(await app.database.count(table), table).toBeGreaterThan(0)
    }

    await app.auth.deleteUserAuthSessions(userId)
    for (const table of operationTables) expect(await app.database.count(table), table).toBe(0)
    expect(await app.auth.getUserPasskeyCount(userId)).toBe(1)
    expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(1)
  })

  test("wins from requests that are extending the sessions", async () => {
    await createApp()
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const browsers = [browser, await signIn(), await signIn()]
    advanceTime(hour)

    await Promise.allSettled([
      ...browsers.map(validate),
      app.auth.deleteUserAuthSessions(userId),
      ...browsers.map(validate)
    ])

    for (const signedOut of browsers) await expectSignedOut(signedOut)
    expect(await app.database.count("auth_session")).toBe(0)
  })

  test("lets the user sign in again, and sign out themselves", async () => {
    await createApp()
    const userId = await signUp(app, app.openBrowser())
    await app.auth.deleteUserAuthSessions(userId)
    const laptop = await signIn()
    const phone = await signIn()
    await expectOk(laptop.run("sign_out"))
    await expectSignedOut(laptop)
    expect((await validate(phone)).authSession.userId).toBe(userId)
    const tablet = await signIn()
    await expectOk(phone.run("sign_out_all_devices"))
    await expectSignedOut(tablet)
  })
})

test("a signed-out browser can't finish what it started", async () => {
  app = await createTestApp()
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await expectOk(browser.run("start_email_address_update"))
  await verifyIdentityWithEmailCode(app, browser)
  await app.auth.deleteUserAuthSessions(userId)

  expect(
    await browser.run("set_email_address_update_new_email_address", {
      newEmailAddress: "new@example.com"
    })
  ).toBe("invalid_auth_session_token")
})

test("only touches the tables of the configured methods", async () => {
  app = await createTestApp({ methods: ["password"] })
  const userId = await signUp(app, app.openBrowser())
  await app.auth.deleteUserAuthSessions(userId)
  expect(await app.auth.getUserAuthSessions(userId)).toEqual([])
})

test("hides the reason for an error, and logs it", async () => {
  app = await createTestApp()
  await app.database.query("DROP TABLE account_deletion_session")
  await expect(app.auth.deleteUserAuthSessions("a")).rejects.toThrow(/^unexpected error/)
  expect(app.logs).toMatchObject([{ type: "request_error", action: "deleteUserAuthSessions" }])
})
