import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest"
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
import { createD1Database } from "./helpers/d1"
import {
  accountOperations,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys
} from "./helpers/databases"
import { createDocumentDatabase } from "./helpers/document_database"
import {
  createMongoDatabase,
  type MongoServer,
  startMongo,
  startMongoTimeout
} from "./helpers/mongo_database"
import { verifySecondStep, verifyTwoFactorRegistration } from "./helpers/two_factor"

const emailAddress = "user@example.com"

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
    expect(await app.database.countOperations("account_deletion")).toBe(1)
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

    expect(await app.database.count("session")).toBe(0)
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

    for (const operation of accountOperations) {
      expect(await app.database.countOperations(operation), operation).toBeGreaterThan(0)
    }

    await app.auth.deleteUserAuthSessions(userId)
    expect(await app.database.countOperations(...accountOperations)).toBe(0)

    // It was started without a session.
    expect(await app.database.query("SELECT action FROM verification")).toEqual([
      { action: "account_recovery" }
    ])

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
    expect(await app.database.count("session")).toBe(0)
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
  await app.database.query("DROP TABLE verification")
  await expect(app.auth.deleteUserAuthSessions("a")).rejects.toThrow(/^unexpected error/)
  expect(app.logs).toMatchObject([{ type: "request_error", action: "deleteUserAuthSessions" }])
})

let mongo: MongoServer | null = null

beforeAll(async () => {
  mongo = await startMongo()
}, startMongoTimeout)

afterAll(async () => {
  await mongo?.stop()
})

describe.each(
  Object.entries({
    "Cloudflare D1": createD1Database,
    MongoDB: () => createMongoDatabase(mongo!),
    SQLite: createSQLiteDatabase,
    "SQLite without foreign keys": createSQLiteDatabaseWithoutForeignKeys,
    Postgres: createDrizzlePostgresDatabase,
    DocumentDatabase: createDocumentDatabase
  })
)("deleteAllAuthSessions on %s", (_, createDatabase) => {
  test("signs every user out everywhere, clears session verifications and remembered devices, and keeps accounts", async () => {
    app = await createTestApp({
      methods: allMethodsWithOAuth,
      allowPasskeyOnly: true,
      twoFactor: { methods: ["email_code"], allowRememberDevice: true },
      rateLimit: false,
      createDatabase
    })

    const alice = app.openBrowser()
    const aliceId = await signUp(app, alice, { emailAddress: "alice@example.com" })
    const aliceSecond = app.openBrowser()
    await expectOk(aliceSecond.run("sign_in", { emailAddress: "alice@example.com", password }))

    // Enable 2FA + remember a device for Alice.
    await expectOk(alice.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, alice)
    await verifyTwoFactorRegistration(app, alice, "email_code")
    // Start after 2FA registration, which already clears prior pending account changes.
    await expectOk(alice.run("start_email_address_update"))

    const remembered = app.openBrowser()

    expect(await remembered.run("sign_in", { emailAddress: "alice@example.com", password })).toBe(
      "two_factor_required"
    )

    await expectOk(verifySecondStep(app, remembered, "email_code", "", { rememberDevice: true }))

    const bob = app.openBrowser()
    const bobId = await signUp(app, bob, { emailAddress: "bob@example.com" })
    await expectOk(bob.run("start_account_deletion"))

    // Non-session verification (unverified signup) should be preserved.
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_signup", { emailAddress: "carol@example.com" }))

    // Confirm each fixture row exists before deleting all sessions.
    expect(await app.database.countOperations("email_address_update")).toBe(1)
    expect(await app.database.countOperations("account_deletion")).toBe(1)
    expect(await app.database.countOperations("remembered_device")).toBe(1)
    expect(await app.database.countOperations("signup")).toBe(1)

    await app.auth.deleteAllAuthSessions()

    for (const browser of [alice, aliceSecond, remembered, bob]) {
      await expect(app.auth.validateRequestAuthSessionToken(browser.openPage())).rejects.toThrow(
        InvalidAuthSessionTokenError
      )
    }

    expect(await app.auth.getUserAuthSessions(aliceId)).toEqual([])
    expect(await app.auth.getUserAuthSessions(bobId)).toEqual([])
    expect(await app.database.count("session")).toBe(0)
    expect(await app.database.count("user")).toBe(2)

    // Session-scoped verifications and remembered devices are gone.
    expect(await app.database.countOperations("email_address_update")).toBe(0)
    expect(await app.database.countOperations("account_deletion")).toBe(0)
    expect(await app.database.countOperations("remembered_device")).toBe(0)
    // Non-session signup verification remains intact.
    expect(await app.database.countOperations("signup")).toBe(1)

    // Remembered device is no longer honored.
    expect(await remembered.run("sign_in", { emailAddress: "alice@example.com", password })).toBe(
      "two_factor_required"
    )

    expect(await app.database.count("two_factor")).toBe(1)

    // Calling again when empty is a no-op.
    await app.auth.deleteAllAuthSessions()
    expect(await app.database.count("session")).toBe(0)
  })
})

const failingDatabases = {
  "Cloudflare D1": {
    createDatabase: createD1Database,
    fail: () =>
      app.database.query(
        "CREATE TRIGGER stop BEFORE DELETE ON session BEGIN SELECT RAISE(ABORT, 'stopped'); END"
      ),
    recover: () => app.database.query("DROP TRIGGER stop")
  },
  MongoDB: {
    createDatabase: () => createMongoDatabase(mongo!),
    // Lets both deletes of verifications through, and refuses the one of the sessions.
    fail: () =>
      mongo!.client.db("admin").command({
        configureFailPoint: "failCommand",
        mode: { skip: 2 },
        data: { failCommands: ["delete"], errorCode: 2 }
      }),
    recover: () =>
      mongo!.client.db("admin").command({ configureFailPoint: "failCommand", mode: "off" })
  }
}

test.each(Object.entries(failingDatabases))(
  "deleteAllAuthSessions deletes nothing on %s if it can't delete everything",
  async (_, { createDatabase, fail, recover }) => {
    app = await createTestApp({ createDatabase })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await expectOk(browser.run("start_account_deletion"))
    await fail()

    try {
      await expect(app.auth.deleteAllAuthSessions()).rejects.toThrow("unexpected error")
    } finally {
      await recover()
    }

    const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
    expect(authSession.userId).toBe(userId)
    expect(await app.database.countOperations("account_deletion")).toBe(1)

    await app.auth.deleteAllAuthSessions()
    expect(await app.auth.getUserAuthSessions(userId)).toEqual([])
    expect(await app.database.countOperations("account_deletion")).toBe(0)
    expect(await app.database.count("user")).toBe(1)
  }
)
