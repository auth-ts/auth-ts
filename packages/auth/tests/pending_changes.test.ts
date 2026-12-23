import { afterEach, describe, expect, test, vi } from "vitest"
import { AuthDatabase } from "../src/database"
import type { TwoFactorMethod } from "../src/index"
import { createSigninMethodLockStatement } from "../src/signin_method"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  connectOAuthAccount,
  createTestApp,
  expectOk,
  generateRecoveryCodes,
  getAuthSessionDeletionValues,
  getTwoFactorDeletionValues,
  minute,
  newPassword,
  oauthURLs,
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
import { setTwoFactorMethods, verifyTwoFactorRegistration } from "./helpers/two_factor"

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
  async function createAccount(
    twoFactorMethods: TwoFactorMethod[] = ["email_code", "phone_code"]
  ): Promise<Account> {
    app = await createTestApp({
      methods: allMethodsWithOAuth,
      allowPasskeyOnly: true,
      phoneNumber: true,
      username: true,
      ...(twoFactorMethods.length > 0 && { twoFactor: { methods: twoFactorMethods } }),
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

  test("new recovery codes and removing the second step end what else is pending", async () => {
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

  test("replacing an authenticator app ends what else is pending", async () => {
    const { browser } = await createAccount(["totp"])
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    const { recoveryCodes } = await verifyTwoFactorRegistration(app, browser, "totp")

    const verify = async () => {
      await expectOk(browser.run("verify_identity_verification_user_password", { password }))

      await expectOk(
        browser.run("verify_identity_verification_recovery_code", {
          recoveryCode: recoveryCodes!.pop()!
        })
      )
    }

    await expectOk(browser.run("start_two_factor_registration"))
    await verify()
    await expectOk(browser.run("start_account_deletion"))
    await verify()
    await verifyTwoFactorRegistration(app, browser, "totp")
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

  // Postgres doesn't promise an order for the rows of one statement, so the lock has to come first.
  test("whatever ends or verifies a change locks the user first", async () => {
    const { browser } = await createAccount()
    const phone = app.openBrowser()
    await expectOk(phone.run("sign_in", { emailAddress, password }))
    const transactions = vi.spyOn(AuthDatabase.prototype, "transaction")

    const expectLock = async (run: () => Promise<unknown>) => {
      transactions.mockClear()
      await run()

      const lists = transactions.mock.calls
        .map(([statements]) => statements.map(({ statement }) => statement))
        .filter((statements) =>
          statements.some((statement) => /DELETE FROM verification|SET identifier/.test(statement))
        )

      expect(lists).toHaveLength(1)
      expect(lists[0]![0]).toMatch(/^UPDATE user SET created_at = created_at WHERE id /)
    }

    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("issue_identity_verification_email_code"))
    const emailCode = app.lastCode("sendIdentityVerificationEmailCode")

    await expectLock(() =>
      expectOk(browser.run("verify_identity_verification_email_code", { emailCode }))
    )

    await expectLock(() => expectOk(browser.run("cancel_account_deletion")))
    await expectOk(browser.run("start_account_deletion"))
    await expectLock(() => expectOk(browser.run("cancel_identity_verification")))
    await expectLock(() => startApplicationAction(app, browser, "a"))

    for (const change of [
      "email_address_update",
      "phone_number_update",
      "username_update",
      "password_update",
      "auth_session_deletion",
      "account_deletion"
    ] as const) {
      const values = change === "auth_session_deletion" ? { allOtherDevices: true } : {}
      await expectOk(browser.run(`start_${change}`, values as never))

      await expectLock(() =>
        expectOk(browser.run(`verify_${change}_user_password`, { password } as never))
      )
    }

    await expectLock(() =>
      expectOk(
        browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: "+14155550199" })
      )
    )

    await expectLock(() =>
      expectOk(browser.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(browser)))
    )

    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_password_reset", { emailAddress }))
    await expectLock(() => expectOk(visitor.run("cancel_password_reset")))
    await setTwoFactorMethods(app, ["email_code"])
    expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
    await expectLock(() => expectOk(visitor.run("cancel_two_factor_verification")))
    await expectLock(() => expectOk(browser.run("sign_out")))
    await expectOk(signInWithOAuth(app, browser))
    await expectLock(() => expectOk(browser.run("sign_out_all_devices")))
    transactions.mockRestore()
  })

  // On Postgres, a change could otherwise miss one that is being started at the same time.
  test("whatever a change can end locks the user before it starts", async () => {
    const { browser, passkeyId, oauthAccountId } = await createAccount()
    await generateRecoveryCodes(app, browser)
    advanceTime(minute)
    const visitor = app.openBrowser()
    const transactions = vi.spyOn(AuthDatabase.prototype, "transaction")
    const starts = vi.spyOn(AuthDatabase.prototype, "queryOne")

    const expectLock = async (run: () => Promise<string>, result = "ok") => {
      transactions.mockClear()
      starts.mockClear()
      expect(await run()).toBe(result)

      const lists = transactions.mock.calls
        .map(([statements]) => statements.map(({ statement }) => statement))
        .filter((statements) => statements.some((statement) => /INTO verification/.test(statement)))

      expect(lists).toHaveLength(1)
      expect(lists[0]![0]).toMatch(/^UPDATE user SET created_at = created_at WHERE /)
      expect(starts.mock.calls.filter(([list]) => /INTO verification/.test(list))).toEqual([])
    }

    await expectLock(() => browser.run("start_account_deletion"))
    await expectLock(() => browser.run("start_email_address_update"))
    await expectLock(() => browser.run("start_phone_number_update"))
    await expectLock(() => browser.run("start_username_update"))
    await expectLock(() => browser.run("start_password_update"))
    await expectLock(() => browser.run("start_passkey_registration"))
    await expectLock(() => browser.run("start_passkey_deletion", { passkeyId }))
    await expectLock(() => browser.run("start_passkey_only_update", { passkeyOnly: true }))
    await expectLock(() => browser.run("start_auth_session_deletion", { allOtherDevices: true }))
    await expectLock(() => browser.run("start_oauth_account_disconnection", { oauthAccountId }))
    await expectLock(() => browser.run("start_two_factor_registration"))

    await expectLock(() =>
      browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs })
    )

    await expectLock(async () => {
      await startApplicationAction(app, browser, "a")
      return "ok"
    })

    await expectLock(() => visitor.run("start_password_reset", { emailAddress }))
    await expectLock(() => visitor.run("start_password_reset", { phoneNumber }))
    await expectLock(() => visitor.run("start_email_code_signin", { emailAddress }))
    await expectLock(() => visitor.run("start_phone_code_signin", { phoneNumber }))
    await setTwoFactorMethods(app, ["email_code"])
    const signIn = () => visitor.run("sign_in", { emailAddress, password })
    await expectLock(signIn, "two_factor_required")
    transactions.mockRestore()
    starts.mockRestore()
  })

  test("saving the tokens of an account locks the user first", async () => {
    const { userId, oauthAccountId } = await createAccount()
    const transactions = vi.spyOn(AuthDatabase.prototype, "transaction")

    const expectLock = () => {
      const lists = transactions.mock.calls
        .map(([statements]) => statements)
        .filter((list) => list.some(({ statement }) => /UPDATE oauth_account/.test(statement)))

      expect(lists).not.toHaveLength(0)

      for (const [first] of lists) {
        expect(first).toEqual(createSigninMethodLockStatement(userId))
      }

      transactions.mockClear()
    }

    await expectOk(signInWithOAuth(app, app.openBrowser()))
    expectLock()
    await app.auth.getOAuthUser(oauthAccountId)
    expectLock()
    transactions.mockRestore()
  })

  test("sending the same password twice works", async () => {
    const { browser } = await createAccount()
    await expectOk(browser.run("start_account_deletion"))
    const run = () => browser.run("verify_account_deletion_user_password", { password })
    const transaction = AuthDatabase.prototype.transaction
    let second = ""

    // Both have read the change before one of them saves the result.
    vi.spyOn(AuthDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: AuthDatabase,
      statements
    ) {
      second = await run()
      return await transaction.call(this, statements)
    })

    expect(await run()).toBe("ok")
    expect(second).toBe("ok")
    vi.restoreAllMocks()
    await expectOk(browser.run("confirm_account_deletion"))
  })

  // Without two-step verification, the result is saved with another statement.
  test.each([
    { type: "email", methods: ["email_code"] },
    { type: "phone", methods: ["email_code"] },
    { type: "email", methods: [] },
    { type: "phone", methods: [] }
  ] as { type: "email" | "phone"; methods: TwoFactorMethod[] }[])(
    "a reset that was cancelled ignores its $type code, second steps: $methods",
    async ({ type, methods }) => {
      await createAccount(methods)
      const visitor = app.openBrowser()

      await expectOk(
        visitor.run("start_password_reset", type === "email" ? { emailAddress } : { phoneNumber })
      )

      let cancelled = false

      for (const method of ["query", "transaction"] as const) {
        const original = AuthDatabase.prototype[method] as (...args: unknown[]) => Promise<never>

        vi.spyOn(AuthDatabase.prototype, method).mockImplementation(async function (
          this: AuthDatabase,
          ...args: unknown[]
        ) {
          if (!cancelled && JSON.stringify(args[0]).includes("SET identity_verified = 1")) {
            cancelled = true
            await app.database.query("DELETE FROM verification")
          }

          return await original.apply(this, args)
        })
      }

      const result =
        type === "email"
          ? await visitor.run("verify_password_reset_email_code", {
              emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
            })
          : await visitor.run("verify_password_reset_phone_code", {
              phoneCode: app.lastCode("sendPasswordResetPhoneCode")
            })

      vi.restoreAllMocks()
      expect(cancelled).toBe(true)
      expect(result).toBe("conflict")
      expect(app.logs).toEqual([])
    }
  )

  test.each([
    { action: "start_password_reset", identifier: { emailAddress } },
    { action: "start_password_reset", identifier: { phoneNumber } },
    { action: "start_email_code_signin", identifier: { emailAddress } },
    { action: "start_phone_code_signin", identifier: { phoneNumber } }
  ] as const)(
    "$action with $identifier stops once another user has it",
    async ({ action, identifier }) => {
      const { userId } = await createAccount()
      await signUp(app, app.openBrowser(), { emailAddress: "neighbor@example.com" })
      const transaction = AuthDatabase.prototype.transaction

      vi.spyOn(AuthDatabase.prototype, "transaction").mockImplementationOnce(async function (
        this: AuthDatabase,
        statements
      ) {
        await app.database.query(
          `UPDATE user SET email_address = NULL, phone_number = NULL WHERE id = '${userId}'`
        )

        await app.database.query(
          `UPDATE user SET email_address = '${emailAddress}', phone_number = '${phoneNumber}' WHERE id <> '${userId}'`
        )

        return await transaction.call(this, statements)
      })

      expect(await app.openBrowser().run(action, identifier as never)).toBe("conflict")
      vi.restoreAllMocks()
      expect(app.logs).toEqual([])
      expect(await app.database.count("verification")).toBe(0)
    }
  )

  // The action has read the old one, and then another request changes it.
  test.each([
    { type: "email", during: "sign-in" },
    { type: "phone", during: "sign-in" },
    { type: "email", during: "setup" },
    { type: "phone", during: "setup" }
  ] as const)(
    "no $type code of a second step goes to the old contact, during a $during",
    async ({ type, during }) => {
      const { browser } = await createAccount()
      const visitor = app.openBrowser()

      if (during === "setup") {
        await expectOk(browser.run("start_two_factor_registration"))
        await verifyIdentityWithEmailCode(app, browser)
      } else {
        await setTwoFactorMethods(app, ["email_code", "phone_code"])
        expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
      }

      advanceTime(minute)
      const messages = [app.emails.length, app.texts.length]
      const transaction = AuthDatabase.prototype.transaction

      vi.spyOn(AuthDatabase.prototype, "transaction").mockImplementationOnce(async function (
        this: AuthDatabase,
        statements
      ) {
        await app.database.query(
          type === "email"
            ? "UPDATE user SET email_address = 'new@example.com'"
            : "UPDATE user SET phone_number = '+14155550199'"
        )

        return await transaction.call(this, statements)
      })

      const run = () =>
        during === "setup"
          ? browser.run(`issue_two_factor_registration_${type}_code`)
          : visitor.run(`issue_two_factor_verification_${type}_code`)

      expect(await run()).toBe("conflict")
      vi.restoreAllMocks()
      expect([app.emails.length, app.texts.length]).toEqual(messages)
      expect(app.logs).toEqual([])
      advanceTime(minute)
      await expectOk(run())
    }
  )

  test("a reset by phone tells the new email address about the password", async () => {
    await createAccount()
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_password_reset", { phoneNumber }))
    const phoneCode = app.lastCode("sendPasswordResetPhoneCode")
    await expectOk(visitor.run("verify_password_reset_phone_code", { phoneCode }))
    const transaction = AuthDatabase.prototype.transaction

    // The action has read the user by now.
    vi.spyOn(AuthDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: AuthDatabase,
      statements
    ) {
      await app.database.query("UPDATE user SET email_address = 'new@example.com'")
      return await transaction.call(this, statements)
    })

    await expectOk(visitor.run("set_password_reset_new_password", { newPassword }))
    vi.restoreAllMocks()

    expect(
      app.emails
        .filter(({ type }) => type === "sendPasswordUpdatedEmail")
        .map((email) => email.emailAddress)
    ).toEqual(["new@example.com"])
  })

  test("finishing one second step of a reset ends the others", async () => {
    await createAccount()
    await setTwoFactorMethods(app, ["phone_code"])
    const visitor = app.openBrowser()
    const otherTab = app.openBrowser()
    await expectOk(visitor.run("start_password_reset", { emailAddress }))

    otherTab.cookies.set(
      "password_reset_session_token",
      visitor.cookies.get("password_reset_session_token")!
    )

    const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")

    const verify = (browser: Browser) =>
      browser.run("verify_password_reset_email_code", { emailCode })

    const transaction = AuthDatabase.prototype.transaction
    let other = ""

    // Both have read the reset before one of them saves that the code was right.
    vi.spyOn(AuthDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: AuthDatabase,
      statements
    ) {
      other = await verify(otherTab)
      return await transaction.call(this, statements)
    })

    expect(await verify(visitor)).toBe("two_factor_required")
    vi.restoreAllMocks()
    expect(other).toBe("two_factor_required")
    expect(await app.database.countOperations("two_factor_verification")).toBe(2)
    await expectOk(visitor.run("issue_two_factor_verification_phone_code"))
    const phoneCode = app.lastCode("sendTwoFactorPhoneCode")
    await expectOk(visitor.run("verify_two_factor_verification_phone_code", { phoneCode }))
    expect(await app.database.countOperations("two_factor_verification")).toBe(0)

    expect(await otherTab.run("cancel_two_factor_verification")).toBe(
      "invalid_two_factor_verification_session_token"
    )

    await expectOk(visitor.run("set_password_reset_new_password", { newPassword }))
  })

  // On Postgres, ending a change could otherwise miss a row that is being added to it.
  test("whatever adds to a change locks the user first", async () => {
    const { browser } = await createAccount()
    const transactions = vi.spyOn(AuthDatabase.prototype, "transaction")
    const queries = vi.spyOn(AuthDatabase.prototype, "query")

    const expectLock = async (run: () => Promise<string>) => {
      transactions.mockClear()
      queries.mockClear()
      await expectOk(run())

      const lists = transactions.mock.calls
        .map(([statements]) => statements.map(({ statement }) => statement))
        .filter((statements) =>
          statements.some((statement) => /INTO (verification|passkey) /.test(statement))
        )

      expect(lists).toHaveLength(1)
      expect(lists[0]![0]).toMatch(/^UPDATE user SET created_at = created_at WHERE id /)
      expect(queries.mock.calls.filter(([text]) => /INTO verification/.test(text))).toEqual([])
    }

    await expectOk(browser.run("start_phone_number_update"))
    await expectLock(() => browser.run("issue_identity_verification_email_code"))
    await expectLock(() => browser.run("issue_identity_verification_phone_code"))

    await expectLock(() =>
      browser.run("issue_identity_verification_oauth_authorization_url", {
        provider: "acme",
        ...oauthURLs
      })
    )

    await expectOk(browser.run("verify_phone_number_update_user_password", { password }))

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: "+14155550199" })
    )

    advanceTime(minute)

    await expectLock(() =>
      browser.run("send_phone_number_update_new_phone_number_verification_code")
    )

    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    advanceTime(minute)
    await expectLock(() => browser.run("issue_two_factor_registration_email_code"))
    await expectLock(() => browser.run("issue_two_factor_registration_phone_code"))
    await setTwoFactorMethods(app, ["email_code", "phone_code"])
    await expectOk(browser.run("start_account_deletion"))

    await expectLock(() => browser.run("verify_identity_verification_user_password", { password }))

    const visitor = app.openBrowser()
    expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
    advanceTime(minute)
    await expectLock(() => visitor.run("issue_two_factor_verification_email_code"))
    await expectLock(() => visitor.run("issue_two_factor_verification_phone_code"))
    await setTwoFactorMethods(app, [])
    transactions.mockClear()
    await registerPasskey(app, browser)

    const completion = transactions.mock.calls
      .map(([statements]) => statements.map(({ statement }) => statement))
      .find((statements) => statements.some((statement) => /INTO passkey /.test(statement)))

    // Two at the same moment could also exceed the limit.
    expect(completion![0]).toMatch(/^UPDATE user SET created_at = created_at WHERE id /)
    transactions.mockRestore()
    queries.mockRestore()
  })

  test("cancelling the second step late keeps the reset that finished it", async () => {
    await createAccount()
    await setTwoFactorMethods(app, ["phone_code"])
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_password_reset", { emailAddress }))

    expect(
      await visitor.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    ).toBe("two_factor_required")

    await expectOk(visitor.run("issue_two_factor_verification_phone_code"))
    const phoneCode = app.lastCode("sendTwoFactorPhoneCode")
    const transaction = AuthDatabase.prototype.transaction
    const otherTab = app.openBrowser()

    for (const [name, value] of visitor.cookies) {
      otherTab.cookies.set(name, value)
    }

    vi.spyOn(AuthDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: AuthDatabase,
      statements
    ) {
      await expectOk(visitor.run("verify_two_factor_verification_phone_code", { phoneCode }))
      return await transaction.call(this, statements)
    })

    expect(await otherTab.run("cancel_two_factor_verification")).toBe("conflict")
    vi.restoreAllMocks()
    await expectOk(visitor.run("set_password_reset_new_password", { newPassword }))
  })

  test.each([
    {
      name: "email address",
      prepare: (account: Account) => prepareEmailAddress(account, "new@example.com"),
      otherMethod: "phone_code",
      identifier: { emailAddress },
      verify: (visitor: Browser) =>
        visitor.run("verify_password_reset_email_code", {
          emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
        })
    },
    {
      name: "phone number",
      prepare: (account: Account) => preparePhoneNumber(account, "+14155550199"),
      otherMethod: "email_code",
      identifier: { phoneNumber },
      verify: (visitor: Browser) =>
        visitor.run("verify_password_reset_phone_code", {
          phoneCode: app.lastCode("sendPasswordResetPhoneCode")
        })
    }
  ] as const)(
    "changing the $name while a reset asks for the second step",
    async ({ prepare, otherMethod, identifier, verify }) => {
      const account = await createAccount()
      const run = await prepare(account)
      await setTwoFactorMethods(app, [otherMethod])
      const visitor = app.openBrowser()
      await expectOk(visitor.run("start_password_reset", identifier))
      const transaction = AuthDatabase.prototype.transaction
      let changed = false

      vi.spyOn(AuthDatabase.prototype, "transaction").mockImplementation(async function (
        this: AuthDatabase,
        statements
      ) {
        if (
          !changed &&
          statements.some(({ statement }) => statement.includes("'two_factor_verification', ?"))
        ) {
          changed = true
          await expectOk(run())
        }

        return await transaction.call(this, statements)
      })

      expect(await verify(visitor)).toBe("conflict")
      vi.restoreAllMocks()
      expect(changed).toBe(true)
      expect(app.logs).toEqual([])
      expect(await app.database.count("verification")).toBe(0)
    }
  )

  // The action has read the change, and then another request ends it.
  test.each([
    { action: "verify_password_update_user_password", values: { password } },
    { action: "cancel_password_update", values: {} },
    { action: "cancel_password_reset", values: {} },
    { action: "verify_account_deletion_user_password", values: { password } },
    { action: "verify_email_address_update_user_password", values: { password } },
    { action: "verify_phone_number_update_user_password", values: { password } },
    { action: "issue_identity_verification_email_code", values: {} },
    { action: "issue_identity_verification_phone_code", values: {} },
    {
      action: "set_email_address_update_new_email_address",
      values: { newEmailAddress: "new@example.com" }
    },
    {
      action: "set_phone_number_update_new_phone_number",
      values: { newPhoneNumber: "+14155550199" }
    },
    { action: "send_email_address_update_new_email_address_verification_code", values: {} },
    { action: "send_phone_number_update_new_phone_number_verification_code", values: {} }
  ] as const)(
    "$action returns conflict once another request ended it",
    async ({ action, values }) => {
      const { browser } = await createAccount()
      await expectOk(browser.run("start_password_reset", { emailAddress }))
      await expectOk(browser.run("start_password_update"))
      await expectOk(browser.run("start_email_address_update"))
      await expectOk(browser.run("start_phone_number_update"))

      if (action.startsWith("set_") || action.startsWith("send_")) {
        await app.database.query("UPDATE verification SET identity_verified = 1")
      }

      if (action.startsWith("send_")) {
        await expectOk(
          browser.run("set_email_address_update_new_email_address", {
            newEmailAddress: "new@example.com"
          })
        )

        await expectOk(
          browser.run("set_phone_number_update_new_phone_number", {
            newPhoneNumber: "+14155550199"
          })
        )

        advanceTime(minute)
      }

      await expectOk(browser.run("start_account_deletion"))

      for (const method of ["query", "transaction"] as const) {
        const original = AuthDatabase.prototype[method] as (...args: unknown[]) => Promise<never>

        vi.spyOn(AuthDatabase.prototype, method).mockImplementation(async function (
          this: AuthDatabase,
          ...args: unknown[]
        ) {
          if (/(UPDATE|DELETE FROM|INSERT INTO) verification/.test(JSON.stringify(args[0]))) {
            await app.database.query("DELETE FROM verification")
          }

          return await original.apply(this, args)
        })
      }

      const result = await browser.run(action, values as never)
      vi.restoreAllMocks()
      expect(result).toBe("conflict")
      expect(app.logs).toEqual([])
    }
  )
})
