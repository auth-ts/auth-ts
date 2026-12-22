import { afterEach, describe, expect, test, vi } from "vitest"
import { AuthDatabase } from "../src/database"
import { createSigninMethodLockStatement } from "../src/signin_method"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  connectOAuthAccount,
  createTestApp,
  expectOk,
  generateRecoveryCodes,
  getTwoFactorDeletionValues,
  minute,
  newPassword,
  openCallback,
  password,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startApplicationAction,
  startOAuthAccountConnection,
  type TestApp,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import {
  type CreateTestDatabase,
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase
} from "./helpers/databases"
import { verifyTwoFactorRegistration } from "./helpers/two_factor"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"

let app: TestApp

afterEach(() => app.database.close())

interface Account {
  browser: Browser
  userId: string
  passkeyId: string
  oauthAccountId: string
}

interface Change {
  name: string
  // Everything up to the change itself, so what is pending can start after it.
  prepare: (account: Account) => Promise<() => Promise<string>>
}

const setPassword =
  (value: string | null): Change["prepare"] =>
  async ({ browser }) => {
    await expectOk(browser.run("start_password_update"))
    await expectOk(browser.run("verify_password_update_user_password", { password }))
    return () => browser.run("set_password_update_new_password", { newPassword: value })
  }

async function prepareEmailAddress({ browser }: Account, newEmailAddress: string | null) {
  await expectOk(browser.run("start_email_address_update"))
  await verifyIdentityWithEmailCode(app, browser)
  const set = () => browser.run("set_email_address_update_new_email_address", { newEmailAddress })

  if (newEmailAddress === null) {
    return set
  }

  await expectOk(set())
  const type = "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail"

  return () =>
    browser.run("verify_email_address_update_new_email_address_verification_code", {
      verificationCode: app.lastCode(type)
    })
}

async function preparePhoneNumber({ browser }: Account, newPhoneNumber: string | null) {
  await expectOk(browser.run("start_phone_number_update"))
  await verifyIdentityWithEmailCode(app, browser)
  const set = () => browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber })

  if (newPhoneNumber === null) {
    return set
  }

  await expectOk(set())
  const type = "sendPhoneNumberUpdateNewPhoneNumberVerificationCode"

  return () =>
    browser.run("verify_phone_number_update_new_phone_number_verification_code", {
      verificationCode: app.lastCode(type)
    })
}

const endingChanges: Change[] = [
  { name: "changing the password", prepare: setPassword(newPassword) },
  { name: "removing the password", prepare: setPassword(null) },
  {
    name: "resetting the password",
    prepare: async () => {
      const visitor = app.openBrowser()
      await expectOk(visitor.run("start_password_reset", { emailAddress }))

      await expectOk(
        visitor.run("verify_password_reset_email_code", {
          emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
        })
      )

      return () => visitor.run("set_password_reset_new_password", { newPassword })
    }
  },
  {
    name: "changing the email address",
    prepare: (account) => prepareEmailAddress(account, "new@example.com")
  },
  {
    name: "removing the email address",
    prepare: (account) => prepareEmailAddress(account, null)
  },
  {
    name: "changing the phone number",
    prepare: (account) => preparePhoneNumber(account, "+14155550199")
  },
  { name: "removing the phone number", prepare: (account) => preparePhoneNumber(account, null) },
  {
    name: "deleting a passkey",
    prepare: async ({ browser, passkeyId }) => {
      await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
      await verifyIdentityWithEmailCode(app, browser)
      return () => browser.run("confirm_passkey_deletion")
    }
  },
  {
    name: "disconnecting an account",
    prepare: async ({ browser, oauthAccountId }) => {
      await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
      await verifyIdentityWithEmailCode(app, browser)
      return () => browser.run("confirm_oauth_account_disconnection")
    }
  },
  {
    name: "setting up a second step",
    prepare: async ({ browser }) => {
      await expectOk(browser.run("start_two_factor_registration"))
      await verifyIdentityWithEmailCode(app, browser)

      return async () => {
        await verifyTwoFactorRegistration(app, browser, "phone_code")
        return "ok"
      }
    }
  }
]

const keepingChanges: Change[] = [
  {
    name: "changing the username",
    prepare: async ({ browser }) => {
      await expectOk(browser.run("start_username_update"))
      await verifyIdentityWithEmailCode(app, browser)
      return () => browser.run("set_username_update_new_username", { newUsername: "other" })
    }
  },
  {
    name: "adding a passkey",
    prepare: async ({ browser }) => {
      return async () => {
        advanceTime(minute)
        await registerPasskey(app, browser)
        return "ok"
      }
    }
  },
  {
    name: "connecting an account",
    prepare: async ({ browser }) => {
      return async () => {
        advanceTime(minute)
        return await connectOAuthAccount(app, browser, { id: "2" })
      }
    }
  },
  {
    name: "making recovery codes without a second step",
    prepare: async ({ browser }) => {
      return async () => {
        advanceTime(minute)
        await generateRecoveryCodes(app, browser)
        return "ok"
      }
    }
  }
]

const databases: Record<string, CreateTestDatabase> = {
  SQLite: createSQLiteDatabase,
  D1: createDrizzleD1Database,
  Postgres: createDrizzlePostgresDatabase
}

describe.each(Object.entries(databases))("on %s", (_, createDatabase) => {
  async function createAccount(): Promise<Account> {
    app = await createTestApp({
      methods: allMethodsWithOAuth,
      allowPasskeyOnly: true,
      phoneNumber: true,
      username: true,
      twoFactor: { methods: ["email_code", "phone_code"] },
      applicationActions: ["export_data"],
      rateLimit: false,
      createDatabase
    })

    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    await expectOk(browser.run("set_username", { username: "davey" }))
    const passkeyId = await registerPasskey(app, browser)
    expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    advanceTime(minute)
    return { browser, userId, passkeyId, oauthAccountId: oauthAccount!.id }
  }

  // One change that only has to be confirmed, one of the app, and one without a finished check.
  async function startPendingChanges(): Promise<Browser> {
    const browser = app.openBrowser()
    await expectOk(browser.run("sign_in", { emailAddress, password }))
    await startApplicationAction(app, browser, "a")

    await expectOk(
      browser.run("verify_application_action_user_password", { operationId: "a", password })
    )

    await expectOk(browser.run("start_passkey_registration"))
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("verify_account_deletion_user_password", { password }))
    return browser
  }

  const pending = ["account_deletion", "application_action", "passkey_registration"] as const

  test.each(endingChanges)("$name ends what else is pending", async ({ prepare }) => {
    const account = await createAccount()
    const run = await prepare(account)
    const otherBrowser = await startPendingChanges()

    // Somebody else's changes have nothing to do with it.
    const neighbor = app.openBrowser()
    await signUp(app, neighbor, { emailAddress: "neighbor@example.com" })
    await expectOk(neighbor.run("start_account_deletion"))

    expect(await app.database.countOperations("account_deletion")).toBe(2)
    await expectOk(run())
    expect(await app.database.countOperations("account_deletion")).toBe(1)
    expect(await app.database.countOperations(...pending)).toBe(1)
    await app.auth.validateRequestAccountDeletionSessionToken(neighbor.openPage())

    expect(await otherBrowser.run("confirm_account_deletion")).toBe(
      "invalid_account_deletion_session_token"
    )

    expect((await app.auth.getUser(account.userId)).id).toBe(account.userId)
  })

  test.each(keepingChanges)("$name keeps what else is pending", async ({ prepare }) => {
    const account = await createAccount()
    const run = await prepare(account)
    const otherBrowser = await startPendingChanges()
    await expectOk(run())
    expect(await app.database.countOperations(...pending)).toBe(3)
    await expectOk(otherBrowser.run("confirm_account_deletion"))
  })

  test("adding the first phone number keeps what else is pending", async () => {
    const account = await createAccount()
    await app.database.query("UPDATE user SET phone_number = NULL")
    const run = await preparePhoneNumber(account, phoneNumber)
    await startPendingChanges()
    await expectOk(run())
    expect(await app.database.countOperations(...pending)).toBe(3)
  })

  test("removing and replacing the second step ends what else is pending", async () => {
    const { browser } = await createAccount()
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    const registered = await verifyTwoFactorRegistration(app, browser, "email_code")
    const recoveryCodes = [...registered.recoveryCodes!]

    const verify = async () =>
      expectOk(
        browser.run("verify_identity_verification_user_password", { password }).then(() =>
          browser.run("verify_identity_verification_recovery_code", {
            recoveryCode: recoveryCodes.pop()!
          })
        )
      )

    await expectOk(browser.run("start_recovery_code_generation"))
    await verify()
    await expectOk(browser.run("start_account_deletion"))
    await verify()
    const generated = await browser.sendAction("confirm_recovery_code_generation")
    expect(generated.ok).toBe(true)
    expect(await app.database.countOperations("account_deletion")).toBe(0)
    recoveryCodes.splice(0, 10, ...(generated.ok ? generated.values.recoveryCodes : []))

    await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod: "email_code" }))
    await verify()
    await expectOk(browser.run("start_account_deletion"))
    await verify()

    await expectOk(browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser)))
    expect(await app.database.countOperations("account_deletion")).toBe(0)
  })

  test("a check of the old password can't finish after the change", async () => {
    const account = await createAccount()
    const run = await setPassword(newPassword)(account)
    const otherBrowser = app.openBrowser()
    await expectOk(otherBrowser.run("sign_in", { emailAddress, password }))
    await expectOk(otherBrowser.run("start_account_deletion"))

    // The old password was right when this looked, but the result isn't saved yet.
    vi.spyOn(AuthDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: AuthDatabase,
      statements
    ) {
      await expectOk(run())
      return await this.transaction(statements)
    })

    expect(await otherBrowser.run("verify_account_deletion_user_password", { password })).toBe(
      "conflict"
    )

    expect(await app.database.countOperations("account_deletion")).toBe(0)
  })

  // Another order can make Postgres stop one of two changes that wait for each other.
  test("connecting an account waits for other changes of the user", async () => {
    const { browser, userId } = await createAccount()
    await app.database.query("UPDATE user SET name = NULL")
    const authorizationURL = await startOAuthAccountConnection(app, browser)
    const transactions = vi.spyOn(AuthDatabase.prototype, "transaction")
    const callbackURL = app.provider.authorize(authorizationURL, { id: "2", name: "Davey" })
    expect(await openCallback(browser, callbackURL)).toBe("ok")

    const [statements] = transactions.mock.calls.find(([list]) =>
      list.some(({ statement }) => statement.startsWith("INSERT INTO oauth_account"))
    )!

    transactions.mockRestore()
    expect(statements[0]).toEqual(createSigninMethodLockStatement(userId))
    expect((await app.auth.getUser(userId)).name).toBe("Davey")
  })
})
