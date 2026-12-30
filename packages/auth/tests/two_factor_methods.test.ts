import { afterEach, describe, expect, test, vi } from "vitest"
import { SQLDatabase } from "../src/sql_database"
import type { TwoFactorMethod } from "../src/index"
import { createSigninMethodLockStep } from "../src/signin_method"
import { createSessionUserLockStep } from "../src/verification"
import {
  advanceTime,
  type Browser,
  createTestApp,
  expectOk,
  getSessionId,
  minute,
  newPassword,
  password,
  registerPasskey,
  signUp,
  type TestApp,
  type TestAppOptions,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifyIdentityWithPasskey,
  getTwoFactorDeletionValues
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createDrizzleStablePostgresDatabase,
  createSQLiteDatabase
} from "./helpers/databases"
import { createPasskey } from "./helpers/passkey"
import { getStatement, recordSteps } from "./helpers/steps"
import {
  getTOTP,
  getTOTPKey,
  getTwoFactorMethods,
  verifyIdentityWithRecoveryCode,
  verifySecondStep,
  verifyTwoFactorRegistration
} from "./helpers/two_factor"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"
// The order everything lists them in.
const methods: TwoFactorMethod[] = ["totp", "email_code", "phone_code"]

const everything: TestAppOptions = {
  methods: ["password", "passkey", "signinCode"],
  phoneNumber: true,
  username: true,
  twoFactor: { methods },
  // Limits have their own tests.
  rateLimit: false
}

interface Account {
  browser: Browser
  userId: string
  recoveryCodes: string[]
  totpKey: string
}

let app: TestApp

afterEach(() => app.database.close())

// The code of a method that someone set up, after their password.
async function verifyIdentity(
  browser: Browser,
  method: TwoFactorMethod,
  totpKey: string
): Promise<string> {
  await expectOk(browser.run("verify_identity_verification_user_password", { password }))

  if (method === "totp") {
    return await browser.run("verify_identity_verification_totp", { totp: getTOTP(totpKey) })
  }

  if (method === "email_code") {
    await expectOk(browser.run("issue_identity_verification_email_code"))

    return await browser.run("verify_identity_verification_email_code", {
      emailCode: app.lastCode("sendIdentityVerificationEmailCode")
    })
  }

  await expectOk(browser.run("issue_identity_verification_phone_code"))

  return await browser.run("verify_identity_verification_phone_code", {
    phoneCode: app.lastCode("sendIdentityVerificationPhoneCode")
  })
}

// Sets up each method, and proves an earlier one to add the next.
async function createAccount(enrolledMethods: TwoFactorMethod[]): Promise<Account> {
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
  await expectOk(browser.run("set_username", { username: "davey" }))
  const account: Account = { browser, userId, recoveryCodes: [], totpKey: "" }

  for (const [index, method] of enrolledMethods.entries()) {
    await expectOk(browser.run("start_two_factor_registration"))

    if (index === 0) {
      await verifyIdentityWithEmailCode(app, browser)
    } else {
      await expectOk(verifyIdentity(browser, enrolledMethods[index - 1]!, account.totpKey))
    }

    const registered = await verifyTwoFactorRegistration(app, browser, method)
    // Only the first one comes with recovery codes.
    expect(registered.recoveryCodes?.length).toBe(index === 0 ? 10 : undefined)
    account.recoveryCodes.push(...(registered.recoveryCodes ?? []))
    account.totpKey ||= registered.totpKey
    advanceTime(minute)
  }

  return account
}

async function startSignin(options = {}): Promise<Browser> {
  const visitor = app.openBrowser()

  expect(await visitor.run("sign_in", { emailAddress, password, ...options })).toBe(
    "two_factor_required"
  )

  return visitor
}

async function getVerificationSession(visitor: Browser) {
  const { twoFactorVerificationSession } =
    await app.auth.validateRequestTwoFactorVerificationSessionToken(visitor.openPage())

  return twoFactorVerificationSession
}

async function startDeletion(
  { browser, totpKey }: Account,
  twoFactorMethod: TwoFactorMethod,
  verifyingMethod: TwoFactorMethod
): Promise<void> {
  await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod }))
  await expectOk(verifyIdentity(browser, verifyingMethod, totpKey))
}

// Another signed-in browser of the same account.
async function signInAgain({ totpKey }: Account, method: TwoFactorMethod): Promise<Browser> {
  const browser = await startSignin()
  await expectOk(verifySecondStep(app, browser, method, totpKey))
  advanceTime(minute)
  return browser
}

const databases = {
  SQLite: { createDatabase: createSQLiteDatabase },
  D1: { createDatabase: createDrizzleD1Database },
  Postgres: { createDatabase: createDrizzlePostgresDatabase },
  "Postgres with other names": {
    createDatabase: createDrizzleStablePostgresDatabase,
    names: { plural: true, camelCase: true }
  }
}

const combinations: TwoFactorMethod[][] = [
  ["totp"],
  ["email_code"],
  ["phone_code"],
  ["totp", "email_code"],
  ["phone_code", "totp"],
  ["email_code", "phone_code"],
  ["phone_code", "email_code", "totp"]
]

describe.each(
  Object.entries(databases).flatMap(([name, options]) =>
    combinations.map((enrolledMethods) => ({ name, options, enrolledMethods }))
  )
)("$enrolledMethods on $name", ({ options, enrolledMethods }) => {
  test("each one works on its own, and removing one keeps the others", async () => {
    app = await createTestApp({ ...everything, ...options })
    const account = await createAccount(enrolledMethods)
    const { browser, userId, totpKey } = account
    const sorted = methods.filter((method) => enrolledMethods.includes(method))
    expect(await getTwoFactorMethods(app, userId)).toEqual(sorted)
    expect(await app.database.count("two_factor")).toBe(enrolledMethods.length)

    for (const method of methods) {
      const visitor = await startSignin()
      const { twoFactorMethods, recoveryCodeRequired } = await getVerificationSession(visitor)
      expect(twoFactorMethods).toEqual(sorted)
      expect(recoveryCodeRequired).toBe(false)

      if (enrolledMethods.includes(method)) {
        expect(await verifySecondStep(app, visitor, method, totpKey)).toBe("ok")
        // The same method confirms a change.
        advanceTime(minute)
        await expectOk(visitor.run("start_account_deletion"))
        expect(await verifyIdentity(visitor, method, totpKey)).toBe("ok")
        await expectOk(visitor.run("cancel_account_deletion"))
      } else {
        // Having an email address or phone number isn't setting it up.
        const result =
          method === "totp"
            ? visitor.run("verify_two_factor_verification_totp", { totp: "123456" })
            : visitor.run(`issue_two_factor_verification_${method}`)

        expect(await result).toBe("two_factor_method_mismatch")

        expect(await browser.run("start_two_factor_deletion", { twoFactorMethod: method })).toBe(
          "two_factor_not_set"
        )
      }

      advanceTime(minute)
    }

    const left = [...enrolledMethods]

    while (left.length > 0) {
      const method = left.shift()!
      // Any of them confirms it, also the one that goes.
      await startDeletion(account, method, left[0] ?? method)

      const { twoFactorDeletionSession } =
        await app.auth.validateRequestTwoFactorDeletionSessionToken(browser.openPage())

      expect(twoFactorDeletionSession).toMatchObject({
        twoFactorMethod: method,
        lastTwoFactorMethod: left.length === 0
      })

      await expectOk(
        browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser))
      )

      expect(app.lastCode("sendTwoFactorDeletedNotificationEmail")).toBe(
        `${method} ${String(left.length > 0)}`
      )

      expect(await getTwoFactorMethods(app, userId)).toEqual(
        methods.filter((other) => left.includes(other))
      )

      // Passkey-only accounts don't exist here, so the codes end with the last method.
      expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(left.length > 0 ? 10 : 0)
      advanceTime(minute)

      if (left[0] !== undefined) {
        const visitor = await startSignin()
        expect(await verifySecondStep(app, visitor, left[0], totpKey)).toBe("ok")
        advanceTime(minute)
      }
    }

    expect(await app.openBrowser().run("sign_in", { emailAddress, password })).toBe("ok")
    expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])
  })
})

describe.each(Object.entries(databases))("changes at the same time on %s", (_, options) => {
  // Each browser has its own pending change, and all of them are verified.
  async function startChanges(account: Account, verifyingMethod: TwoFactorMethod, count: number) {
    const browsers = [account.browser]

    while (browsers.length < count) {
      browsers.push(await signInAgain(account, verifyingMethod))
    }

    return browsers
  }

  test("only one of two removals wins, and the flag stays", async () => {
    app = await createTestApp({ ...everything, ...options })
    const account = await createAccount(["email_code", "phone_code"])
    const browsers = await startChanges(account, "email_code", 2)

    for (const [index, browser] of browsers.entries()) {
      await startDeletion({ ...account, browser }, methods[index + 1]!, "phone_code")
    }

    const results = await Promise.all(
      browsers.map((browser) =>
        browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser))
      )
    )

    // The other one could have turned it off without saying so.
    expect(results.filter((result) => result === "ok")).toHaveLength(1)
    expect(await getTwoFactorMethods(app, account.userId)).toHaveLength(1)
    expect(await app.auth.getUserRecoveryCodeCount(account.userId)).toBe(10)
  })

  test("a removal can't start once its method is gone", async () => {
    app = await createTestApp({ ...everything, ...options })
    const account = await createAccount(["email_code", "phone_code"])
    const { browser } = account
    const otherBrowser = await signInAgain(account, "email_code")
    await startDeletion(account, "phone_code", "email_code")

    // The other browser has read the methods, but not saved its removal yet.
    vi.spyOn(SQLDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: SQLDatabase,
      statements
    ) {
      await expectOk(
        browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser))
      )

      return await this.transaction(statements)
    })

    expect(
      await otherBrowser.run("start_two_factor_deletion", { twoFactorMethod: "phone_code" })
    ).toBe("conflict")

    expect(await app.database.countOperations("two_factor_deletion")).toBe(0)
    expect(await getTwoFactorMethods(app, account.userId)).toEqual(["email_code"])
  })

  // Someone who just entered the code of a password reset.
  async function startVerifiedPasswordReset(): Promise<Browser> {
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_password_reset", { emailAddress }))

    await expectOk(
      visitor.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    )

    return visitor
  }

  test.each(["the same page", "another browser"])(
    "removing the password again from %s keeps what was started since",
    async (place) => {
      app = await createTestApp({ ...everything, ...options })
      const account = await createAccount(["email_code"])
      const { browser, userId } = account

      const otherBrowser =
        place === "the same page" ? browser : await signInAgain(account, "email_code")

      for (const page of new Set([browser, otherBrowser])) {
        await expectOk(page.run("start_password_update"))
        await expectOk(verifyIdentity(page, "email_code", ""))
        advanceTime(minute)
      }

      let visitor: Browser | undefined

      // The second request has read the password, but not removed it yet.
      vi.spyOn(SQLDatabase.prototype, "transaction").mockImplementationOnce(async function (
        this: SQLDatabase,
        statements
      ) {
        await expectOk(browser.run("set_password_update_new_password", { newPassword: null }))
        visitor = await startVerifiedPasswordReset()

        return await this.transaction(statements)
      })

      expect(
        await otherBrowser.run("set_password_update_new_password", { newPassword: null })
      ).toBe("conflict")

      expect(await getTwoFactorMethods(app, userId)).toEqual([])
      await expectOk(visitor!.run("set_password_reset_new_password", { newPassword }))
    }
  )

  test.each(["setup", "password reset"])(
    "a removal of a method that is already gone keeps a newer %s",
    async (kept) => {
      app = await createTestApp({ ...everything, ...options })
      const account = await createAccount(["email_code"])
      const { browser, userId } = account
      const otherBrowser = await signInAgain(account, "email_code")
      await startDeletion(account, "email_code", "email_code")

      // Someone turned it off in the database.
      await app.database.query("UPDATE user SET two_factor_enabled = FALSE")
      await app.database.query("DELETE FROM two_factor")
      await app.database.query("DELETE FROM recovery_code")

      await expectOk(otherBrowser.run("start_two_factor_registration"))
      await verifyIdentityWithEmailCode(app, otherBrowser)
      const visitor = await startVerifiedPasswordReset()

      expect(
        await browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser))
      ).toBe("conflict")

      // It can't work later either, when the method is back.
      expect(await app.database.countOperations("two_factor_deletion")).toBe(0)

      // Either one ends the other when it finishes.
      if (kept === "password reset") {
        await expectOk(visitor.run("set_password_reset_new_password", { newPassword }))
        return
      }

      await verifyTwoFactorRegistration(app, otherBrowser, "email_code")
      expect(await getTwoFactorMethods(app, userId)).toEqual(["email_code"])
    }
  )

  test("setting a first password too late keeps a newer sign-in", async () => {
    app = await createTestApp({ ...everything, ...options })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser, { password: null })
    const otherBrowser = app.openBrowser()
    await expectOk(otherBrowser.run("start_email_code_signin", { emailAddress }))

    await expectOk(
      otherBrowser.run("verify_email_code_signin_email_code", {
        emailCode: app.lastCode("sendSigninEmailCode")
      })
    )

    for (const page of [browser, otherBrowser]) {
      await expectOk(page.run("start_password_update"))
      await verifyIdentityWithEmailCode(app, page)
      advanceTime(minute)
    }

    let visitor: Browser | undefined

    // The first request has checked everything, but not saved its password yet.
    vi.spyOn(SQLDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: SQLDatabase,
      statements
    ) {
      await expectOk(
        otherBrowser.run("set_password_update_new_password", { newPassword: password })
      )

      await expectOk(otherBrowser.run("start_two_factor_registration"))
      await verifyIdentityWithEmailCode(app, otherBrowser)
      await verifyTwoFactorRegistration(app, otherBrowser, "email_code")
      visitor = await startSignin()

      return await this.transaction(statements)
    })

    expect(await browser.run("set_password_update_new_password", { newPassword })).toBe("conflict")
    expect(await getTwoFactorMethods(app, userId)).toEqual(["email_code"])
    expect(await verifySecondStep(app, visitor!, "email_code", "")).toBe("ok")
  })

  test("recovery codes can't be generated once the last method is gone", async () => {
    app = await createTestApp({ ...everything, ...options })
    const account = await createAccount(["email_code"])
    const { browser, userId } = account

    const [verifiedBrowser, startingBrowser] = (await startChanges(account, "email_code", 3)).slice(
      1
    ) as [Browser, Browser]

    await expectOk(verifiedBrowser.run("start_recovery_code_generation"))
    await expectOk(verifyIdentity(verifiedBrowser, "email_code", ""))
    await startDeletion(account, "email_code", "email_code")

    // The other browser has read that two-step verification is on, but not saved anything yet.
    vi.spyOn(SQLDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: SQLDatabase,
      statements
    ) {
      await expectOk(
        browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser))
      )

      return await this.transaction(statements)
    })

    await expectOk(startingBrowser.run("start_recovery_code_generation"))
    await verifyIdentityWithEmailCode(app, startingBrowser)

    expect(await startingBrowser.run("confirm_recovery_code_generation")).toBe("conflict")

    expect(await verifiedBrowser.run("confirm_recovery_code_generation")).toBe(
      "invalid_recovery_code_generation_session_token"
    )

    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(0)
    expect(await app.database.countOperations("recovery_code_generation")).toBe(0)
  })

  test("recovery codes aren't shared with an option that is off", async () => {
    app = await createTestApp({
      ...everything,
      ...options,
      allowPasskeyOnly: true,
      methods: ["password", "signinCode"],
      disabledMethods: ["passkey"]
    })

    const account = await createAccount(["email_code"])
    const { browser, userId } = account
    const otherBrowser = await signInAgain(account, "email_code")
    await startDeletion(account, "email_code", "email_code")

    // The other browser has read that two-step verification is on, but not saved anything yet.
    vi.spyOn(SQLDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: SQLDatabase,
      statements
    ) {
      await expectOk(
        browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser))
      )

      return await this.transaction(statements)
    })

    await expectOk(otherBrowser.run("start_recovery_code_generation"))
    await verifyIdentityWithEmailCode(app, otherBrowser)
    const before = await app.auth.getUserRecoveryCodeCount(userId)
    expect(await otherBrowser.run("confirm_recovery_code_generation")).toBe("conflict")
    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(before)
  })

  test("setting up a method keeps recovery codes from the meantime", async () => {
    app = await createTestApp({ ...everything, ...options, allowPasskeyOnly: true })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const otherBrowser = app.openBrowser()
    await expectOk(otherBrowser.run("sign_in", { emailAddress, password }))
    await expectOk(otherBrowser.run("start_recovery_code_generation"))
    await verifyIdentityWithEmailCode(app, otherBrowser)
    advanceTime(minute)
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    await expectOk(browser.run("issue_two_factor_registration_email_code"))
    let recoveryCodes: string[] = []

    // The setup has checked everything, but not saved the method yet.
    vi.spyOn(SQLDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: SQLDatabase,
      statements
    ) {
      const generated = await otherBrowser.sendAction("confirm_recovery_code_generation")
      recoveryCodes = generated.ok ? generated.values.recoveryCodes : []
      return await this.transaction(statements)
    })

    const registered = await browser.sendAction("verify_two_factor_registration_email_code", {
      emailCode: app.lastCode("sendTwoFactorEmailCode")
    })

    // Only one of the two shows codes, and those are the ones that work.
    expect(registered).toMatchObject({ ok: true, values: {} })
    expect(registered.ok && registered.values.recoveryCodes).toBeUndefined()
    expect(recoveryCodes).toHaveLength(10)
    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(10)
    const visitor = await startSignin()

    await expectOk(
      visitor.run("verify_two_factor_verification_recovery_code", {
        recoveryCode: recoveryCodes[0]!
      })
    )
  })

  // Postgres doesn't show a transaction what others save while it runs. Changing the methods would
  // miss these, so both have to change the same row. The databases here only have one connection.
  test("whatever ends with a change of the methods waits for it", async () => {
    app = await createTestApp({ ...everything, ...options })
    const account = await createAccount(["email_code", "phone_code"])
    const { browser } = account
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_password_reset", { emailAddress }))
    const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")
    const transactions = vi.spyOn(SQLDatabase.prototype, "transaction")

    const expectLock = async (
      run: () => Promise<string>,
      result: string,
      statement = createSigninMethodLockStep(account.userId)
    ) => {
      transactions.mockClear()
      expect(await run()).toBe(result)
      const step = { ...statement, optionalFlags: ["passkeyOnly"] }
      expect(transactions.mock.calls[0]![0][0]).toEqual(step)
    }

    const sessionLock = createSessionUserLockStep(getSessionId(browser))
    await expectLock(() => browser.run("start_two_factor_registration"), "ok", sessionLock)
    await expectLock(() => browser.run("start_recovery_code_generation"), "ok", sessionLock)

    await expectLock(
      () => browser.run("start_two_factor_deletion", { twoFactorMethod: "phone_code" }),
      "ok",
      sessionLock
    )

    await expectLock(
      () => visitor.run("verify_password_reset_email_code", { emailCode }),
      "two_factor_required"
    )

    // These end remembered devices too. In another order, each would wait for what the other has.
    await expectOk(browser.run("start_email_address_update"))
    await expectOk(verifyIdentity(browser, "phone_code", ""))

    await expectOk(
      browser.run("set_email_address_update_new_email_address", {
        newEmailAddress: "new@example.com"
      })
    )

    const emailAddressCode = app.lastCode(
      "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail"
    )

    await expectLock(
      () =>
        browser.run("verify_email_address_update_new_email_address_verification_code", {
          verificationCode: emailAddressCode
        }),
      "ok"
    )

    advanceTime(minute)
    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(verifyIdentity(browser, "phone_code", ""))

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: "+14155550199" })
    )

    const phoneNumberCode = app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")

    await expectLock(
      () =>
        browser.run("verify_phone_number_update_new_phone_number_verification_code", {
          verificationCode: phoneNumberCode
        }),
      "ok"
    )

    transactions.mockRestore()
  })

  test("recovery codes need the second step that was set up in the meantime", async () => {
    // Passkey-only accounts use the same codes, so nobody needs two-step verification for them.
    app = await createTestApp({ ...everything, ...options, allowPasskeyOnly: true })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const otherBrowser = app.openBrowser()
    await expectOk(otherBrowser.run("sign_in", { emailAddress, password }))
    await expectOk(otherBrowser.run("start_recovery_code_generation"))
    await verifyIdentityWithEmailCode(app, otherBrowser)
    advanceTime(minute)

    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    const { recoveryCodes } = await verifyTwoFactorRegistration(app, browser, "email_code")

    // These would replace the second step without ever having asked for it.
    expect(await otherBrowser.run("confirm_recovery_code_generation")).toBe(
      "invalid_recovery_code_generation_session_token"
    )

    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(10)
    const visitor = await startSignin()

    await expectOk(
      visitor.run("verify_two_factor_verification_recovery_code", {
        recoveryCode: recoveryCodes![0]!
      })
    )
  })

  test("adding a method while the last one goes", async () => {
    app = await createTestApp({ ...everything, ...options })
    const account = await createAccount(["email_code"])

    const [deletingBrowser, registeringBrowser] = (await startChanges(
      account,
      "email_code",
      2
    )) as [Browser, Browser]

    await startDeletion({ ...account, browser: deletingBrowser }, "email_code", "email_code")
    await expectOk(registeringBrowser.run("start_two_factor_registration"))
    await expectOk(verifyIdentity(registeringBrowser, "email_code", ""))
    await expectOk(registeringBrowser.run("issue_two_factor_registration_phone_code"))
    const phoneCode = app.lastCode("sendTwoFactorPhoneCode")

    const [deletion, registration] = await Promise.all([
      deletingBrowser.run(
        "confirm_two_factor_deletion",
        getTwoFactorDeletionValues(deletingBrowser)
      ),
      registeringBrowser.run("verify_two_factor_registration_phone_code", { phoneCode })
    ])

    expect([deletion, registration].filter((result) => result === "ok")).toHaveLength(1)

    expect(await getTwoFactorMethods(app, account.userId)).toEqual(
      deletion === "ok" ? [] : ["email_code", "phone_code"]
    )
  })

  test("two methods can't be added with the proof from before", async () => {
    app = await createTestApp({ ...everything, ...options })
    const account = await createAccount(["email_code"])
    const browsers = await startChanges(account, "email_code", 2)
    const totps: string[] = []

    for (const browser of browsers) {
      await expectOk(browser.run("start_two_factor_registration"))
      await expectOk(verifyIdentity(browser, "email_code", ""))
      totps.push(getTOTP(await getTOTPKey(browser)))
    }

    const results = await Promise.all(
      browsers.map((browser, index) =>
        browser.run("verify_two_factor_registration_totp", { totp: totps[index]! })
      )
    )

    expect(results.filter((result) => result === "ok")).toHaveLength(1)
    expect(await getTwoFactorMethods(app, account.userId)).toEqual(["totp", "email_code"])
    expect(await app.database.count("two_factor")).toBe(2)
  })

  test("a failed change leaves the methods and the flag as they were", async () => {
    app = await createTestApp({ ...everything, ...options })
    const account = await createAccount(["email_code"])
    const { browser, userId } = account
    const recoveryCodeCount = await app.auth.getUserRecoveryCodeCount(userId)

    // Runs every statement, and then one that fails.
    function failTransaction() {
      vi.spyOn(SQLDatabase.prototype, "transaction").mockImplementationOnce(async function (
        this: SQLDatabase,
        statements
      ) {
        return await this.transaction([
          ...statements,
          // There is no such user.
          {
            insert: "recoveryCode",
            values: {
              id: "a",
              userId: "nobody",
              codeHash: new Uint8Array(1),
              createdAt: new Date(0)
            }
          }
        ])
      })
    }

    await expectOk(browser.run("start_two_factor_registration"))
    await expectOk(verifyIdentity(browser, "email_code", ""))
    await expectOk(browser.run("issue_two_factor_registration_phone_code"))
    const phoneCode = app.lastCode("sendTwoFactorPhoneCode")
    failTransaction()

    expect(await browser.run("verify_two_factor_registration_phone_code", { phoneCode })).toBe(
      "unexpected_error"
    )

    expect(await getTwoFactorMethods(app, userId)).toEqual(["email_code"])

    advanceTime(minute)
    await startDeletion(account, "email_code", "email_code")
    failTransaction()

    expect(
      await browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser))
    ).toBe("unexpected_error")

    expect(await getTwoFactorMethods(app, userId)).toEqual(["email_code"])
    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(recoveryCodeCount)

    await expectOk(browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser)))
    expect(await getTwoFactorMethods(app, userId)).toEqual([])
  })
})

describe("replacing a method", () => {
  test("only an authenticator app is replaced, and the first one works until then", async () => {
    app = await createTestApp(everything)
    const account = await createAccount(["totp", "phone_code"])
    const { browser, userId, totpKey } = account
    await expectOk(browser.run("start_two_factor_registration"))
    await expectOk(verifyIdentity(browser, "phone_code", totpKey))
    const newKey = await getTOTPKey(browser)

    expect(await browser.run("verify_two_factor_registration_totp", { totp: "000000" })).toBe(
      "incorrect_totp"
    )

    await signInAgain(account, "totp")
    const pendingBrowser = await startSignin()

    await expectOk(browser.run("verify_two_factor_registration_totp", { totp: getTOTP(newKey) }))

    expect(await getTwoFactorMethods(app, userId)).toEqual(["totp", "phone_code"])

    // It was waiting for a code of the app before.
    expect(await verifySecondStep(app, pendingBrowser, "totp", newKey).catch(String)).toBe(
      "invalid_two_factor_verification_session_token"
    )

    const visitor = await startSignin()

    // The code that verified the new app was used too.
    for (const key of [totpKey, newKey]) {
      expect(await verifySecondStep(app, visitor, "totp", key)).toBe("incorrect_totp")
    }

    advanceTime(minute)
    expect(await verifySecondStep(app, visitor, "totp", newKey)).toBe("ok")
  })

  test("an authenticator code still works once for all checks", async () => {
    app = await createTestApp(everything)
    const account = await createAccount(["email_code", "totp"])
    const totp = getTOTP(account.totpKey)
    const visitor = await startSignin()
    await expectOk(visitor.run("verify_two_factor_verification_totp", { totp }))

    // Nor after another method was added or removed.
    await startDeletion(account, "email_code", "email_code")

    await expectOk(
      account.browser.run(
        "confirm_two_factor_deletion",
        getTwoFactorDeletionValues(account.browser)
      )
    )

    await expectOk(visitor.run("start_account_deletion"))
    await expectOk(visitor.run("verify_identity_verification_user_password", { password }))

    expect(await visitor.run("verify_identity_verification_totp", { totp })).toBe("incorrect_totp")
  })

  test("the password and an email code aren't enough to add one", async () => {
    app = await createTestApp(everything)
    const { browser } = await createAccount(["totp"])
    await expectOk(browser.run("start_two_factor_registration"))

    expect(await browser.run("issue_two_factor_registration_email_code")).toBe(
      "identity_not_verified"
    )

    await expectOk(browser.run("verify_identity_verification_user_password", { password }))

    expect(await browser.run("issue_identity_verification_email_code")).toBe("two_factor_required")
  })
})

describe("password sign-in", () => {
  // Every statement an action runs.
  async function getStatements(run: () => Promise<unknown>): Promise<string[]> {
    const recorded = recordSteps()
    await run()
    const steps = [...recorded.getSingleSteps(), ...recorded.getTransactions().flat()]
    recorded.restore()
    return steps.map(getStatement)
  }

  test("someone without it causes the same queries as an app without it", async () => {
    const counts: number[] = []

    for (const twoFactor of [undefined, { methods }]) {
      app = await createTestApp({ ...everything, twoFactor })
      await signUp(app, app.openBrowser())
      const visitor = app.openBrowser()

      const statements = await getStatements(() =>
        expectOk(visitor.run("sign_in", { emailAddress, password }))
      )

      expect(statements.filter((statement) => /\btwo_factor\b/.test(statement))).toEqual([])
      counts.push(statements.length)

      if (twoFactor === undefined) {
        await app.database.close()
      }
    }

    expect(counts[1]).toBe(counts[0])
  })

  test("the methods are only read for the second step", async () => {
    app = await createTestApp(everything)
    await createAccount(["totp", "email_code"])
    const visitor = app.openBrowser()

    const statements = await getStatements(() => visitor.run("sign_in", { emailAddress, password }))

    expect(statements.filter((statement) => /\btwo_factor\b/.test(statement))).toEqual([])
    const reads = await getStatements(() => getVerificationSession(visitor))
    expect(reads.filter((statement) => /\btwo_factor\b/.test(statement))).toHaveLength(1)
  })

  test("a remembered device is forgotten when any method changes", async () => {
    app = await createTestApp({ ...everything, twoFactor: { methods, allowRememberDevice: true } })
    const account = await createAccount(["email_code", "phone_code"])
    const visitor = await startSignin()

    await expectOk(verifySecondStep(app, visitor, "phone_code", "", { rememberDevice: true }))

    await expectOk(visitor.run("sign_out"))
    await expectOk(visitor.run("sign_in", { emailAddress, password }))
    await expectOk(visitor.run("sign_out"))
    advanceTime(minute)
    await startDeletion(account, "email_code", "phone_code")

    await expectOk(
      account.browser.run(
        "confirm_two_factor_deletion",
        getTwoFactorDeletionValues(account.browser)
      )
    )

    expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
  })

  test("a different account's methods don't count", async () => {
    app = await createTestApp(everything)
    await createAccount(["totp", "email_code"])
    const otherBrowser = app.openBrowser()
    const otherUserId = await signUp(app, otherBrowser, { emailAddress: "other@example.com" })
    expect(await getTwoFactorMethods(app, otherUserId)).toEqual([])

    expect(await otherBrowser.run("start_two_factor_deletion", { twoFactorMethod: "totp" })).toBe(
      "two_factor_not_set"
    )
  })
})

describe("password reset", () => {
  async function startReset(channel: "email_code" | "phone_code") {
    const visitor = app.openBrowser()

    if (channel === "email_code") {
      await expectOk(visitor.run("start_password_reset", { emailAddress }))
      const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")
      const result = await visitor.run("verify_password_reset_email_code", { emailCode })
      return { visitor, result }
    }

    await expectOk(visitor.run("start_password_reset", { phoneNumber }))
    const phoneCode = app.lastCode("sendPasswordResetPhoneCode")
    const result = await visitor.run("verify_password_reset_phone_code", { phoneCode })
    return { visitor, result }
  }

  test.each([
    ["email_code", ["email_code", "phone_code"], ["phone_code"]],
    ["email_code", ["email_code", "totp"], ["totp"]],
    ["phone_code", ["email_code", "phone_code"], ["email_code"]],
    ["phone_code", ["totp", "phone_code", "email_code"], ["totp", "email_code"]],
    ["email_code", ["totp", "phone_code"], ["totp", "phone_code"]]
  ] as ["email_code" | "phone_code", TwoFactorMethod[], TwoFactorMethod[]][])(
    "%s with %j needs one of %j",
    async (channel, enrolledMethods, usableMethods) => {
      app = await createTestApp(everything)
      const { totpKey, userId } = await createAccount(enrolledMethods)
      const { visitor, result } = await startReset(channel)
      expect(result).toBe("two_factor_required")
      const { twoFactorMethods, recoveryCodeRequired } = await getVerificationSession(visitor)
      expect(twoFactorMethods).toEqual(usableMethods)
      expect(recoveryCodeRequired).toBe(false)

      // The same address or number doesn't count twice.
      expect(await visitor.run(`issue_two_factor_verification_${channel}`)).toBe(
        "two_factor_method_mismatch"
      )

      expect(await visitor.run("set_password_reset_new_password", { newPassword })).toBe(
        "two_factor_not_verified"
      )

      expect(await verifySecondStep(app, visitor, usableMethods[0]!, totpKey)).toBe("ok")
      await expectOk(visitor.run("set_password_reset_new_password", { newPassword }))
      expect((await getTwoFactorMethods(app, userId)).length).toBe(enrolledMethods.length)
    }
  )

  test("a method the app turned off doesn't leave the reset's own channel", async () => {
    app = await createTestApp(everything)
    const { recoveryCodes } = await createAccount(["email_code", "phone_code"])

    app = await createTestApp({
      ...everything,
      twoFactor: { methods: ["email_code"] },
      createDatabase: async () => app.database
    })

    const { visitor, result } = await startReset("email_code")
    expect(result).toBe("two_factor_required")

    expect(await getVerificationSession(visitor)).toMatchObject({
      twoFactorMethods: [],
      recoveryCodeRequired: true
    })

    expect(await visitor.run("issue_two_factor_verification_email_code")).toBe(
      "recovery_code_required"
    )

    await expectOk(
      visitor.run("verify_two_factor_verification_recovery_code", {
        recoveryCode: recoveryCodes[0]!
      })
    )

    await expectOk(visitor.run("set_password_reset_new_password", { newPassword }))
  })

  test("a reset that counted as both steps ends when a method is added", async () => {
    app = await createTestApp(everything)
    const { browser } = await createAccount(["email_code"])
    const { visitor, result } = await startReset("email_code")
    expect(result).toBe("ok")
    advanceTime(minute)
    await expectOk(browser.run("start_two_factor_registration"))
    await expectOk(verifyIdentity(browser, "email_code", ""))
    await verifyTwoFactorRegistration(app, browser, "phone_code")

    expect(await visitor.run("set_password_reset_new_password", { newPassword })).toBe(
      "invalid_password_reset_session_token"
    )

    expect(await app.database.countOperations("password_reset")).toBe(0)
    advanceTime(minute)
    expect((await startReset("email_code")).result).toBe("two_factor_required")
  })
})

describe("removing a method", () => {
  test("confirming deletes the cookie of the removal, and an error keeps it", async () => {
    app = await createTestApp(everything)
    const account = await createAccount(["email_code", "phone_code"])
    const { browser } = account
    const cookie = "__Host-two_factor_deletion_session_token"
    await startDeletion(account, "email_code", "phone_code")
    const token = browser.cookies.get(cookie)
    expect(token).toMatch(/^[a-z0-9]+\../)

    expect(
      await browser.run("confirm_two_factor_deletion", { twoFactorDeletionSessionId: "a" })
    ).toBe("conflict")

    expect(browser.cookies.get(cookie)).toBe(token)
    await expectOk(browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser)))

    expect(browser.setCookies).toEqual([
      `${cookie}=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/; Secure`
    ])

    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
  })

  test("a page can only confirm or cancel the removal it shows", async () => {
    app = await createTestApp(everything)
    const account = await createAccount(["email_code", "phone_code"])
    const { browser, userId } = account
    await startDeletion(account, "email_code", "email_code")
    const firstPage = getTwoFactorDeletionValues(browser)
    advanceTime(minute)
    // In another tab of the same browser.
    await startDeletion(account, "phone_code", "email_code")

    for (const action of ["confirm_two_factor_deletion", "cancel_two_factor_deletion"] as const) {
      expect(await browser.run(action, firstPage)).toBe("conflict")
    }

    expect(await getTwoFactorMethods(app, userId)).toEqual(["email_code", "phone_code"])

    await expectOk(browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser)))

    expect(await getTwoFactorMethods(app, userId)).toEqual(["email_code"])
  })
})

describe("the options", () => {
  async function reopen(options: TestAppOptions): Promise<void> {
    const { database } = app

    app = await createTestApp({ ...everything, ...options, createDatabase: async () => database })
  }

  test("a method the app turned off is kept, but can't be used", async () => {
    app = await createTestApp(everything)
    const account = await createAccount(["totp", "email_code"])
    const { browser, userId } = account
    await reopen({ twoFactor: { methods: ["totp", "phone_code"] } })
    const visitor = await startSignin()

    expect(await getVerificationSession(visitor)).toMatchObject({
      twoFactorMethods: ["totp"],
      recoveryCodeRequired: false
    })

    expect(await verifySecondStep(app, visitor, "totp", account.totpKey)).toBe("ok")
    expect(await app.auth.getUserTwoFactorMethods(userId)).toEqual(["totp", "email_code"])

    // It can still be removed.
    advanceTime(minute)
    const laterBrowser = app.openBrowser()
    browser.cookies.forEach((value, name) => laterBrowser.cookies.set(name, value))

    await expectOk(laterBrowser.run("start_two_factor_deletion", { twoFactorMethod: "email_code" }))

    await expectOk(laterBrowser.run("verify_identity_verification_user_password", { password }))

    expect(await laterBrowser.run("issue_identity_verification_email_code")).toBe(
      "two_factor_required"
    )

    await expectOk(
      laterBrowser.run("verify_identity_verification_totp", { totp: getTOTP(account.totpKey) })
    )

    await expectOk(
      laterBrowser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(laterBrowser))
    )

    expect(await getTwoFactorMethods(app, userId)).toEqual(["totp"])
  })

  test("an authenticator app that lost its key has to be set up again", async () => {
    app = await createTestApp(everything)
    const account = await createAccount(["totp", "email_code"])
    // What removing totp from the options and the tables, and adding it again, leaves.
    await app.database.query("UPDATE two_factor SET key = NULL, last_used_time_step = NULL")
    expect(await getTwoFactorMethods(app, account.userId)).toEqual(["totp", "email_code"])
    const visitor = await startSignin()

    expect(await getVerificationSession(visitor)).toMatchObject({
      twoFactorMethods: ["email_code"],
      recoveryCodeRequired: false
    })

    expect(await visitor.run("verify_two_factor_verification_totp", { totp: "123456" })).toBe(
      "two_factor_method_mismatch"
    )

    const { browser } = account
    await expectOk(browser.run("start_two_factor_registration"))
    await expectOk(verifyIdentity(browser, "email_code", ""))
    const { totpKey } = await verifyTwoFactorRegistration(app, browser, "totp")
    advanceTime(minute)
    expect(await verifySecondStep(app, await startSignin(), "totp", totpKey)).toBe("ok")
  })

  test.each([
    ["email_code", "email_address"],
    ["phone_code", "phone_number"]
  ] as const)("%s needs the contact that was deleted with its column", async (method, column) => {
    app = await createTestApp(everything)
    const { recoveryCodes, userId } = await createAccount([method])
    await app.database.query(`UPDATE user SET ${column} = NULL`)
    const visitor = app.openBrowser()

    expect(await visitor.run("sign_in", { username: "davey", password })).toBe(
      "two_factor_required"
    )

    expect(await getVerificationSession(visitor)).toMatchObject({
      twoFactorMethods: [],
      recoveryCodeRequired: true
    })

    expect(await getTwoFactorMethods(app, userId)).toEqual([method])

    await expectOk(
      visitor.run("verify_two_factor_verification_recovery_code", {
        recoveryCode: recoveryCodes[0]!
      })
    )
  })

  test("a password alone is never enough when the flag has no methods", async () => {
    app = await createTestApp(everything)
    const { recoveryCodes } = await createAccount(["totp"])
    await app.database.query("DELETE FROM two_factor")
    const visitor = await startSignin()
    expect((await getVerificationSession(visitor)).recoveryCodeRequired).toBe(true)

    await expectOk(
      visitor.run("verify_two_factor_verification_recovery_code", {
        recoveryCode: recoveryCodes[0]!
      })
    )
  })
})

describe("changes to the account", () => {
  test("only the contacts of enrolled methods have to stay", async () => {
    app = await createTestApp(everything)
    const account = await createAccount(["totp", "phone_code"])
    const { browser, userId, totpKey } = account
    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(verifyIdentity(browser, "totp", totpKey))

    expect(
      await browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: null })
    ).toBe("used_for_two_factor")

    advanceTime(minute)
    await expectOk(browser.run("start_email_address_update"))
    await expectOk(verifyIdentity(browser, "totp", totpKey))

    await expectOk(
      browser.run("set_email_address_update_new_email_address", { newEmailAddress: null })
    )

    expect(await getTwoFactorMethods(app, userId)).toEqual(["totp", "phone_code"])

    // The number can go once its method is gone.
    advanceTime(minute)
    await startDeletion(account, "phone_code", "totp")
    await expectOk(browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser)))
    advanceTime(minute)
    await app.database.query(`UPDATE user SET email_address = '${emailAddress}'`)
    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(verifyIdentity(browser, "totp", totpKey))

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: null })
    )

    expect(await getTwoFactorMethods(app, userId)).toEqual(["totp"])
  })

  test("removing the password removes every method", async () => {
    app = await createTestApp(everything)
    const { browser, userId, recoveryCodes } = await createAccount(methods)
    await expectOk(browser.run("start_password_update"))
    await verifyIdentityWithRecoveryCode(browser, recoveryCodes[0]!)
    await expectOk(browser.run("set_password_update_new_password", { newPassword: null }))
    expect(await getTwoFactorMethods(app, userId)).toEqual([])

    for (const table of ["two_factor", "recovery_code", "verification"]) {
      expect(await app.database.count(table), table).toBe(0)
    }
  })

  test("a new password keeps every method", async () => {
    app = await createTestApp(everything)
    const { browser, userId, recoveryCodes } = await createAccount(methods)
    await expectOk(browser.run("start_password_update"))
    await verifyIdentityWithRecoveryCode(browser, recoveryCodes[0]!)
    await expectOk(browser.run("set_password_update_new_password", { newPassword }))
    expect(await getTwoFactorMethods(app, userId)).toEqual(methods)
  })

  test("a passkey-only account keeps them and can remove each with its passkey", async () => {
    app = await createTestApp({ ...everything, allowPasskeyOnly: true })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    const passkey = createPasskey()
    await registerPasskey(app, browser, passkey)

    for (const method of ["email_code", "phone_code"] as const) {
      await expectOk(browser.run("start_two_factor_registration"))
      await verifyIdentityWithPasskey(app, browser, passkey)
      await verifyTwoFactorRegistration(app, browser, method)
      advanceTime(minute)
    }

    await expectOk(browser.run("start_passkey_only_update", { passkeyOnly: true }))

    const { identityVerificationSession } =
      await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

    expect(identityVerificationSession.twoFactorMethods).toEqual([])
    await updatePasskeyOnly(app, browser, passkey, true)
    expect(await getTwoFactorMethods(app, userId)).toEqual(["email_code", "phone_code"])

    for (const twoFactorMethod of ["email_code", "phone_code"] as const) {
      await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod }))

      const { identityVerificationSession } =
        await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

      // They are set up, but only the passkey works.
      expect(identityVerificationSession.twoFactorMethods).toEqual([])
      await verifyIdentityWithPasskey(app, browser, passkey)

      await expectOk(
        browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser))
      )
    }

    expect(await getTwoFactorMethods(app, userId)).toEqual([])
    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(10)
  })
})
