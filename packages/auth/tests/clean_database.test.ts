import { expect, test, vi } from "vitest"
import { SQLDatabase, type SQLDriver } from "../src/sql_database"
import { toNamedId } from "./helpers/named_ids"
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
  startApplicationAction,
  createPasskeySigninAttempt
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
  await expectOk(browser.run("start_session_deletion", { allOtherDevices: true }))
  await startApplicationAction(app, browser, "a")
  await expectOk(browser.run("start_account_deletion"))
  await expectOk(browser.run("start_password_update"))
  await expectOk(browser.run("start_password_reset", { emailAddress }))
  await expectOk(browser.run("start_email_code_signin", { emailAddress }))
  await expectOk(browser.run("start_signup", { emailAddress: "other@example.com" }))
  await createPasskeySigninAttempt(app, browser)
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
  expect(await app.database.count("session")).toBeGreaterThan(0)

  // A request can still extend a session that expired while it ran.
  advanceTime(hour)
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
    await expectOk(browser.run("start_session_deletion", { allOtherDevices: true }))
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

  // They can't be used once their session has expired, but stay until they expire too.
  advanceTime(6 * minute)
  await app.auth.cleanDatabase()
  expect(await countRows()).toEqual(all)
  await app.auth.validateRequestAccountDeletionSessionToken(browser.openPage())

  advanceTime(45 * minute)
  await app.auth.cleanDatabase()
  expect(await countRows()).toEqual(all.map((count, index) => count - expired[index]!))

  advanceTime(10 * minute)
  await app.auth.cleanDatabase()
  expect(await countRows()).toEqual(accountOperations.map(() => 0))
  expect(await app.database.count("verification")).toBe(0)

  advanceTime(hour + 15 * minute)
  await app.auth.cleanDatabase()
  expect(await app.database.count("session")).toBe(0)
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
  const { toSQLDate } = app.database
  const now = Date.now()
  const names = ["action", "current", "deletion", "expired", "extended", "unused", "used"]
  const toId = (name: string) => toNamedId(name, app.database.ids.session.storage)

  const authTransaction = SQLDatabase.prototype.transaction

  const clean = async (locked: string[]) => {
    const ids = ["none", ...locked].map((name) => `'${toId(name)}'`).join(", ")

    vi.spyOn(SQLDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: SQLDatabase,
      steps
    ) {
      const { driver } = this as unknown as { driver: SQLDriver }
      const { transaction } = driver

      vi.spyOn(driver, "transaction").mockImplementationOnce((statements) =>
        transaction(
          statements.map(({ statement, params }) => ({
            statement: statement.replaceAll("FOR UPDATE SKIP LOCKED", `AND id NOT IN (${ids})`),
            params
          }))
        )
      )

      return await authTransaction.call(this, steps)
    })

    await app.auth.cleanDatabase()
    vi.restoreAllMocks()
  }

  // The names of those that are left, without the session of the user.
  const getRows = async (table: string) => {
    const ids = (await app.database.query(`SELECT id FROM ${table}`)).map(({ id }) => id)
    return names.filter((name) => ids.includes(toId(name)))
  }

  const insertSession = (id: string, expiresAt: number) =>
    app.database.query(
      `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at) SELECT '${toId(id)}', '${userId}', secret_hash, ${toSQLDate(0)}, ${toSQLDate(0)}, ${toSQLDate(expiresAt)} FROM session LIMIT 1`
    )

  const insertVerification = (
    id: string,
    sessionId: string,
    expiresAt: number,
    targetId: string | null = null
  ) =>
    app.database.query(
      `INSERT INTO verification (id, action, user_id, session_id, target_id, created_at, updated_at, expires_at) VALUES ('${toId(id)}', '${targetId === null ? "application" : "session_deletion"}', '${userId}', '${toId(sessionId)}', ${targetId === null ? "NULL" : `'${toId(targetId)}'`}, ${toSQLDate(0)}, ${toSQLDate(0)}, ${toSQLDate(expiresAt)})`
    )

  await app.database.acceptOwnIds()

  // A request that started before it expired can still extend this session, and another device is
  // confirming that it wants to sign it out.
  await insertSession("current", now + hour)
  await insertSession("extended", now - 1)
  await insertVerification("action", "extended", now + hour)
  await insertVerification("deletion", "current", now + hour, "extended")
  await clean(["deletion"])
  expect(await getRows("session")).toEqual(["current", "extended"])
  expect(await getRows("verification")).toEqual(["action", "deletion"])
  await app.database.query("DELETE FROM verification")

  // Deleting this session would wait for the request that uses its verification.
  await insertSession("expired", now - 2 * hour)
  await insertVerification("used", "expired", now)
  await insertVerification("unused", "expired", now)
  await clean(["used"])
  expect(await getRows("session")).toEqual(["current", "expired", "extended"])
  expect(await getRows("verification")).toEqual(["used"])
  await clean([])
  expect(await getRows("session")).toEqual(["current", "extended"])
  expect(await getRows("verification")).toEqual([])
  await app.database.close()
})

test.each([
  { name: "SQLite", createDatabase: createSQLiteDatabase },
  { name: "Postgres", createDatabase: createDrizzlePostgresDatabase }
])("deletes rate limits a day after they are over on $name", async ({ createDatabase }) => {
  advanceTime(0)
  const app = await createTestApp({ createDatabase })
  const browser = app.openBrowser()
  const newEmailAddress = { emailAddress: "new@example.com" }
  const wrongPassword = { emailAddress, password: "wrong password" }

  const countAfterCleanup = async () => {
    await app.auth.cleanDatabase()
    return await app.database.count("rate_limit")
  }

  await signUp(app, browser)
  advanceTime(day + hour)
  expect(await countAfterCleanup()).toBe(0)

  for (let index = 0; index < 5; index++) {
    await expectOk(browser.run("start_signup", newEmailAddress))
    expect(await browser.run("sign_in", wrongPassword)).toBe("incorrect_password")
  }

  advanceTime(5 * minute)
  expect(await countAfterCleanup()).toBe(2)

  // Another server's clock can be behind.
  advanceTime(-1)
  expect(await browser.run("sign_in", wrongPassword)).toBe("rate_limited")
  expect(await browser.run("start_signup", newEmailAddress)).toBe("rate_limited")

  advanceTime(day)
  expect(await countAfterCleanup()).toBe(2)
  advanceTime(1)
  expect(await countAfterCleanup()).toBe(1)
  advanceTime(145 * minute - 1)
  expect(await countAfterCleanup()).toBe(1)
  advanceTime(1)
  expect(await countAfterCleanup()).toBe(0)
  await app.database.close()
})

test("clears rate limits in memory", async () => {
  const app = await createTestApp({ rateLimit: "memory" })
  const browser = app.openBrowser()
  await signUp(app, browser)

  for (let index = 0; index < 5; index++) {
    await browser.run("sign_in", { emailAddress, password: "wrong password" })
  }

  const newEmailAddress = { emailAddress: "new@example.com" }

  for (let index = 0; index < 5; index++) {
    await expectOk(browser.run("start_signup", newEmailAddress))
  }

  expect(await browser.run("sign_in", { emailAddress, password })).toBe("rate_limited")
  expect(await browser.run("start_signup", newEmailAddress)).toBe("rate_limited")
  await app.auth.cleanDatabase()
  expect(await browser.run("sign_in", { emailAddress, password })).toBe("ok")
  await expectOk(browser.run("start_signup", newEmailAddress))
})

test("cleans up after a method that is turned off", async () => {
  const app = await createTestApp({ methods: ["password"], disabledMethods: ["signinCode"] })
  const browser = app.openBrowser()
  await signUp(app, browser)

  await app.database.query(
    `INSERT INTO verification (id, action, user_id, secret_hash, code_hash, code_salt, created_at, updated_at, expires_at) SELECT '${toNamedId("a", app.database.ids.verification.storage)}', 'email_code_signin', id, x'00', x'00', x'00', 0, 0, 3600000 FROM user`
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
