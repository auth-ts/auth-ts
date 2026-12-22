import { expect, test, vi } from "vitest"
import { AuthDatabase } from "../src/database"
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
  accountOperations,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys,
  type Operation
} from "./helpers/databases"

const emailAddress = "user@example.com"

test.each([
  { name: "SQLite", createDatabase: createSQLiteDatabase },
  { name: "Postgres", createDatabase: createDrizzlePostgresDatabase }
])("deletes what has expired, and keeps accounts on $name", async ({ createDatabase }) => {
  const app = await createTestApp({
    createDatabase,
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
  await app.database.query(`UPDATE user SET phone_number = '+14155550123'`)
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

  const operations: Operation[] = [
    ...accountOperations,
    "signup",
    "email_code_signin",
    "phone_code_signin",
    "passkey_signin",
    "oauth_signin",
    "password_reset",
    "account_recovery"
  ]

  const countRows = () =>
    Promise.all(operations.map((operation) => app.database.countOperations(operation)))

  const before = await countRows()
  expect(before.every((count) => count > 0)).toBe(true)
  await app.auth.cleanDatabase()
  expect(await countRows()).toEqual(before)

  advanceTime(hour)
  await app.auth.cleanDatabase()

  expect(await app.database.count("verification")).toBe(0)
  expect(await app.database.count("session")).toBeGreaterThan(0)

  advanceTime(7 * day)
  await app.auth.cleanDatabase()
  expect(await app.database.count("session")).toBe(0)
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

  const countRows = () =>
    Promise.all(accountOperations.map((operation) => app.database.countOperations(operation)))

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
  expect(await app.database.count("session")).toBe(0)
  expect(await countRows()).toEqual(accountOperations.map(() => 0))
  expect(await app.database.count("user")).toBe(2)
  await app.database.close()
})

// The test database has one connection, so this leaves out the rows another one would have locked.
test("leaves out what another request is using on Postgres", async () => {
  const app = await createTestApp({
    createDatabase: createDrizzlePostgresDatabase,
    applicationActions: ["export_data"]
  })

  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  const now = Math.floor(Date.now() / 1000)
  const transaction = AuthDatabase.prototype.transaction

  const clean = async (locked: string[]) => {
    vi.spyOn(AuthDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: AuthDatabase,
      statements
    ) {
      const ids = ["none", ...locked].map((id) => `'${id}'`).join(", ")

      return await transaction.call(
        this,
        statements.map(({ statement, params }) => ({
          statement: statement.replaceAll("FOR UPDATE SKIP LOCKED", `AND id NOT IN (${ids})`),
          params
        }))
      )
    })

    await app.auth.cleanDatabase()
    vi.restoreAllMocks()
  }

  const getRows = async (table: string) => {
    const rows = await app.database.query(`SELECT id FROM ${table} WHERE id LIKE 'test_%'`)
    return rows.map(({ id }) => String(id)).sort()
  }

  const insertSession = (id: string, expiresAt: number) =>
    app.database.query(
      `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at) SELECT '${id}', '${userId}', secret_hash, 0, 0, ${expiresAt} FROM session LIMIT 1`
    )

  const insertVerification = (id: string, action: string, sessionId: string, targetId = "NULL") =>
    app.database.query(
      `INSERT INTO verification (id, action, user_id, session_id, target_id, created_at, expires_at) VALUES ('${id}', '${action}', '${userId}', '${sessionId}', ${targetId}, 0, ${now + 3000})`
    )

  // The other request is extending the session, so what it started is still needed.
  await insertSession("test_extended", now - 1)
  await insertVerification("test_action", "application", "test_extended")
  await clean(["test_extended"])
  expect(await getRows("session")).toEqual(["test_extended"])
  expect(await getRows("verification")).toEqual(["test_action"])
  await clean([])
  expect(await getRows("session")).toEqual([])
  expect(await getRows("verification")).toEqual([])

  // Only the session it was going to sign out shows that this one ended.
  await insertSession("test_current", now + 3000)
  await insertSession("test_other", now - 1)
  await insertVerification("test_a", "auth_session_deletion", "test_current", "'test_other'")
  await clean(["test_a"])
  expect(await getRows("session")).toEqual(["test_current", "test_other"])
  expect(await getRows("verification")).toEqual(["test_a"])
  await clean([])
  expect(await getRows("session")).toEqual(["test_current"])
  expect(await getRows("verification")).toEqual([])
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

test("cleans up after a method that is turned off", async () => {
  const app = await createTestApp({ methods: ["password"], disabledMethods: ["signinCode"] })
  const browser = app.openBrowser()
  await signUp(app, browser)

  await app.database.query(
    "INSERT INTO verification (id, action, user_id, secret_hash, code_hash, code_salt, created_at, expires_at) SELECT 'a', 'email_code_signin', id, x'00', x'00', x'00', 0, 3600 FROM user"
  )

  await app.auth.cleanDatabase()
  expect(await app.database.countOperations("email_code_signin")).toBe(0)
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
