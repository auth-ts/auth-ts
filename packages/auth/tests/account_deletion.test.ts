import { expect, test } from "vitest"
import {
  createTestApp,
  expectOk,
  password,
  registerPasskey,
  signUp,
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
  const app = await createTestApp({ createDatabase, rateLimit: false })

  async function createAccount(emailAddress: string) {
    const browser = app.openBrowser()
    await signUp(app, browser, { emailAddress })
    const passkeyId = await registerPasskey(app, browser)
    await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
    await expectOk(browser.run("start_passkey_registration"))
    await expectOk(browser.run("start_email_address_update"))
    await expectOk(browser.run("start_password_update"))
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(app.openBrowser().run("start_email_code_signin", { emailAddress }))
    await expectOk(app.openBrowser().run("start_password_reset", { emailAddress }))

    const phone = app.openBrowser()
    await expectOk(phone.run("sign_in", { emailAddress, password }))
    await expectOk(phone.run("start_account_deletion"))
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
  expect(empty).toEqual(["passkey_signin_attempt", "signup_session"])

  const otherBrowser = await createAccount("other@example.com")
  await verifyIdentityWithEmailCode(app, otherBrowser)
  expect(await otherBrowser.run("confirm_account_deletion")).toBe("ok")
  expect(await countRows()).toEqual(before)

  await verifyIdentityWithEmailCode(app, browser)
  expect(await browser.run("confirm_account_deletion")).toBe("ok")
  expect(Object.values(await countRows()).every((count) => count === 0)).toBe(true)
})
