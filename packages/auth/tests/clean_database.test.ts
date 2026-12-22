import { expect, test } from "vitest"
import {
  advanceTime,
  allMethodsWithOAuth,
  createTestApp,
  day,
  expectOk,
  hour,
  password,
  oauthURLs,
  registerPasskey,
  minute,
  signInWithOAuth,
  signUp,
  startPasskeyOnlyFlows,
  startApplicationAction
} from "./helpers/app"
import {
  createDrizzlePostgresDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys
} from "./helpers/databases"

const emailAddress = "user@example.com"

test("deletes what has expired, and keeps accounts", async () => {
  const app = await createTestApp({
    methods: allMethodsWithOAuth,
    allowPasskeyOnly: true,
    phoneNumber: true,
    username: true,
    applicationActions: ["export_data"],
    rateLimit: false
  })

  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  expect(await signInWithOAuth(app, browser)).toBe("ok")
  const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
  const passkeyId = await registerPasskey(app, browser)
  await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
  await startPasskeyOnlyFlows(app, browser, "user")
  await expectOk(browser.run("start_passkey_registration"))
  await expectOk(browser.run("start_email_address_update"))
  await app.database.query(`UPDATE "user" SET phone_number = '+14155550123'`)
  await expectOk(browser.run("start_phone_number_update"))
  await expectOk(browser.run("start_phone_code_signin", { phoneNumber: "+14155550123" }))
  await expectOk(browser.run("start_auth_session_deletion", { allOtherDevices: true }))
  await startApplicationAction(app, browser, "a")
  await expectOk(browser.run("start_account_deletion"))
  await expectOk(browser.run("start_password_update"))
  await expectOk(browser.run("start_password_reset", { emailAddress }))
  await expectOk(browser.run("start_email_code_signin", { emailAddress }))
  await expectOk(browser.run("start_signup", { emailAddress: "other@example.com" }))
  await app.auth.createPasskeySigninAttempt()
  await expectOk(browser.run("start_oauth_signin", { provider: "acme", ...oauthURLs }))
  await expectOk(browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs }))

  await expectOk(
    browser.run("start_oauth_account_disconnection", { oauthAccountId: oauthAccount!.id })
  )

  const tables = await app.database.tables()
  const flowTables = tables.filter((table) => /_(session|attempt)$/.test(table))
  expect(flowTables).toHaveLength(22)
  const countRows = () => Promise.all(flowTables.map((table) => app.database.count(table)))

  const before = await countRows()
  expect(before.every((count) => count > 0)).toBe(true)
  await app.auth.cleanDatabase()
  expect(await countRows()).toEqual(before)

  advanceTime(hour)
  await app.auth.cleanDatabase()

  const left = await countRows()
  expect(flowTables.filter((_, index) => left[index]! > 0)).toEqual(["auth_session"])

  advanceTime(7 * day)
  await app.auth.cleanDatabase()
  expect(await app.database.count("auth_session")).toBe(0)
  expect(await app.database.count("user")).toBe(1)
  expect(await app.database.count("passkey")).toBe(1)
  expect(await app.database.count("oauth_account")).toBe(1)
  expect(await app.database.count("recovery_code")).toBe(9)
})

test.each([
  ["SQLite", createSQLiteDatabase],
  ["SQLite without foreign keys", createSQLiteDatabaseWithoutForeignKeys],
  ["Postgres", createDrizzlePostgresDatabase]
])("deletes account changes that outlive a short session, on %s", async (_, createDatabase) => {
  const app = await createTestApp({
    methods: allMethodsWithOAuth,
    allowPasskeyOnly: true,
    phoneNumber: true,
    username: true,
    applicationActions: ["export_data"],
    rateLimit: false,
    session: { expiresIn: 15 * 60 },
    createDatabase
  })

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

  const countRows = () => Promise.all(operationTables.map((table) => app.database.count(table)))

  async function startChanges(emailAddress: string) {
    const browser = app.openBrowser()
    const userId = await signUp(app, browser, { emailAddress })
    const passkeyId = await registerPasskey(app, browser)
    const oauthUser = { id: emailAddress, emailAddress }
    expect(await signInWithOAuth(app, app.openBrowser(), oauthUser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    const oauthAccountId = oauthAccount!.id
    await startPasskeyOnlyFlows(app, browser, emailAddress.split("@")[0]!)
    await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
    await expectOk(browser.run("start_passkey_registration"))
    await expectOk(browser.run("start_email_address_update"))
    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(browser.run("start_password_update"))
    await expectOk(browser.run("start_auth_session_deletion", { allOtherDevices: true }))
    await startApplicationAction(app, browser, "a")
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))

    await expectOk(
      browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs })
    )

    return browser
  }

  await startChanges(emailAddress)
  const expired = await countRows()
  expect(expired.every((count) => count > 0)).toBe(true)
  advanceTime(10 * minute)
  const browser = await startChanges("other@example.com")
  const all = await countRows()

  advanceTime(6 * minute)
  await app.auth.cleanDatabase()
  expect(await countRows()).toEqual(all.map((count, index) => count - expired[index]!))
  await app.auth.validateRequestAccountDeletionSessionToken(browser.openPage())

  advanceTime(15 * minute)
  await app.auth.cleanDatabase()
  expect(await app.database.count("auth_session")).toBe(0)
  expect(await countRows()).toEqual(operationTables.map(() => 0))
  expect(await app.database.count("user")).toBe(2)
  await app.database.close()
})

test("deletes old rate limits from the database", async () => {
  const app = await createTestApp()
  await signUp(app, app.openBrowser())
  await app.auth.cleanDatabase()
  expect(await app.database.count("rate_limit")).toBeGreaterThan(0)
  advanceTime(day)
  await app.auth.cleanDatabase()
  expect(await app.database.count("rate_limit")).toBe(0)
})

test("clears rate limits in memory", async () => {
  const app = await createTestApp({ rateLimit: "memory" })
  const browser = app.openBrowser()
  await signUp(app, browser)

  for (let index = 0; index < 5; index++) {
    await browser.run("sign_in", { emailAddress, password: "wrong password" })
  }

  expect(await browser.run("sign_in", { emailAddress, password })).toBe("rate_limited")
  await app.auth.cleanDatabase()
  expect(await browser.run("sign_in", { emailAddress, password })).toBe("ok")
})

test("cleans the tables of a method that is turned off", async () => {
  const app = await createTestApp({ methods: ["password"], disabledMethods: ["signinCode"] })
  const browser = app.openBrowser()
  await signUp(app, browser)

  await app.database.query(
    "INSERT INTO email_code_signin_session (id, user_id, secret_hash, email_code_hash, email_code_salt, created_at) SELECT 'a', id, x'00', x'00', x'00', 0 FROM user"
  )

  await app.auth.cleanDatabase()
  expect(await app.database.count("email_code_signin_session")).toBe(0)
})

test("logs the run, and throws if it fails", async () => {
  const app = await createTestApp()
  await app.auth.cleanDatabase()

  expect(app.logs.map(({ type }) => type)).toEqual([
    "background_job_run",
    "background_job_run_completion"
  ])

  app.logs.length = 0
  await app.database.close()
  await expect(app.auth.cleanDatabase()).rejects.toThrow("database is not open")

  expect(app.logs.map(({ type }) => type)).toEqual(["background_job_run", "background_job_error"])
})
