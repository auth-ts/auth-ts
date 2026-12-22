import { expect, test } from "vitest"
import {
  allMethodsWithOAuth,
  createTestApp,
  expectOk,
  oauthURLs,
  password,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startPasskeyOnlyFlows,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import { createSQLiteDatabase, createSQLiteDatabaseWithoutForeignKeys } from "./helpers/databases"

const emailAddress = "user@example.com"

test("can be confirmed with the password", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("start_account_deletion"))
  expect(await browser.run("confirm_account_deletion")).toBe("identity_not_verified")

  expect(
    await browser.run("verify_account_deletion_user_password", { password: "wrong password" })
  ).toBe("incorrect_password")

  await expectOk(browser.run("verify_account_deletion_user_password", { password }))

  expect(await browser.run("verify_account_deletion_user_password", { password })).toBe(
    "user_identity_already_verified"
  )

  expect(await browser.run("confirm_account_deletion")).toBe("ok")
  expect(browser.cookies.size).toBe(0)
  expect(await browser.run("sign_in", { emailAddress, password })).toBe("user_not_found")
})

test.each([
  ["with foreign keys", createSQLiteDatabase],
  ["without foreign keys", createSQLiteDatabaseWithoutForeignKeys]
])("deletes everything the account has, and nothing else, %s", async (_, createDatabase) => {
  const app = await createTestApp({
    methods: allMethodsWithOAuth,
    allowPasskeyOnly: true,
    username: true,
    createDatabase,
    rateLimit: false
  })

  async function createAccount(emailAddress: string) {
    const browser = app.openBrowser()
    const userId = await signUp(app, browser, { emailAddress })
    const oauthBrowser = app.openBrowser()
    expect(await signInWithOAuth(app, oauthBrowser, { id: emailAddress, emailAddress })).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    const oauthAccountId = oauthAccount!.id
    await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))

    await expectOk(
      browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs })
    )

    const passkeyId = await registerPasskey(app, browser)
    await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
    await startPasskeyOnlyFlows(app, browser, emailAddress.split("@")[0]!)
    await expectOk(browser.run("start_passkey_registration"))
    await expectOk(browser.run("start_email_address_update"))
    await expectOk(browser.run("start_password_update"))
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(app.openBrowser().run("start_email_code_signin", { emailAddress }))
    await expectOk(app.openBrowser().run("start_password_reset", { emailAddress }))

    const phone = app.openBrowser()
    await expectOk(phone.run("sign_in", { emailAddress, password }))
    await expectOk(phone.run("start_account_deletion"))
    await expectOk(phone.run("start_auth_session_deletion", { allOtherDevices: true }))
    return browser
  }

  async function countRows() {
    const tables = (await app.database.tables()).filter((table) => table !== "rate_limit")
    const counts = tables.map(async (table) => [table, await app.database.count(table)])
    return Object.fromEntries(await Promise.all(counts)) as Record<string, number>
  }

  const browser = await createAccount(emailAddress)
  const before = await countRows()
  const empty = Object.keys(before).filter((table) => before[table] === 0)
  expect(empty).toEqual(["oauth_signin_session", "passkey_signin_attempt", "signup_session"])

  const otherBrowser = await createAccount("other@example.com")
  await verifyIdentityWithEmailCode(app, otherBrowser)
  expect(await otherBrowser.run("confirm_account_deletion")).toBe("ok")
  expect(await countRows()).toEqual(before)

  await verifyIdentityWithEmailCode(app, browser)
  expect(await browser.run("confirm_account_deletion")).toBe("ok")
  expect(Object.values(await countRows()).every((count) => count === 0)).toBe(true)
})

test.each(["sign_out", "sign_out_all_devices"] as const)(
  "%s deletes what the session started, without foreign keys",
  async (action) => {
    const app = await createTestApp({
      methods: allMethodsWithOAuth,
      allowPasskeyOnly: true,
      createDatabase: createSQLiteDatabaseWithoutForeignKeys
    })

    const browser = app.openBrowser()
    await signUp(app, browser)
    const passkeyId = await registerPasskey(app, browser)
    const phone = app.openBrowser()
    await expectOk(phone.run("sign_in", { emailAddress, password }))
    await expectOk(phone.run("start_account_deletion"))
    const { authSession } = await app.auth.validateRequestAuthSessionToken(phone.openPage())
    const authSessionId = authSession.id
    await expectOk(browser.run("start_auth_session_deletion", { authSessionId }))
    await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
    await expectOk(browser.run("start_passkey_registration"))
    await expectOk(browser.run("start_email_address_update"))
    await expectOk(browser.run("start_password_update"))
    await expectOk(browser.run("start_account_deletion"))

    await expectOk(
      browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs })
    )

    await expectOk(browser.run(action))

    const left = action === "sign_out" ? 1 : 0
    expect(await app.database.count("auth_session")).toBe(left)
    expect(await app.database.count("account_deletion_session")).toBe(left)
    expect(await app.database.count("identity_verification_session")).toBe(left)
    expect(await app.database.count("auth_session_deletion_session")).toBe(0)
    expect(await app.database.count("email_address_update_session")).toBe(0)
    expect(await app.database.count("password_update_session")).toBe(0)
    expect(await app.database.count("passkey_registration_session")).toBe(0)
    expect(await app.database.count("passkey_deletion_session")).toBe(0)
    expect(await app.database.count("oauth_account_connection_session")).toBe(0)
  }
)
