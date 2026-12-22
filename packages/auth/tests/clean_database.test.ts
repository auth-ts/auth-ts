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
  signInWithOAuth,
  signUp,
  startPasskeyOnlyFlows
} from "./helpers/app"

const emailAddress = "user@example.com"

test("deletes what has expired, and keeps accounts", async () => {
  const app = await createTestApp({
    methods: allMethodsWithOAuth,
    phoneNumber: true,
    username: true,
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
  expect(flowTables).toHaveLength(21)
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
