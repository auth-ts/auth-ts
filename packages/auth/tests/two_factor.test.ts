import { afterEach, describe, expect, test, vi } from "vitest"
import { argon2idKey } from "../src/hashing"
import { IdentityNotVerifiedError, type TOTPAlgorithm, type TwoFactorMethod } from "../src/index"
import { generateHOTP } from "../src/totp"
import {
  advanceTime,
  type Browser,
  connectOAuthAccount,
  copyBrowser,
  createPasskeyRegistrationCredential,
  createTestApp,
  day,
  expectOk,
  generateRecoveryCodes,
  hour,
  minute,
  newPassword,
  openCallback,
  password,
  registerPasskey,
  startApplicationAction,
  startOAuthIdentityVerification,
  signInWithOAuth,
  signUp,
  type TestApp,
  type TestAppOptions,
  totpEncryptionKey,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifyIdentityWithOAuth,
  verifyIdentityWithPasskey,
  getTwoFactorDeletionValues,
  signInWithPasskey
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createDrizzleStablePostgresDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys
} from "./helpers/databases"
import { createDocumentDatabase } from "./helpers/document_database"
import { createPasskey } from "./helpers/passkey"
import { runBefore } from "./helpers/steps"
import {
  decodeTOTPKey,
  getTOTP,
  getTOTPKey,
  getTwoFactorMethods,
  setTwoFactorMethods,
  type TwoFactorAccount,
  verifyIdentityWithRecoveryCode,
  verifySecondStep,
  verifyTwoFactorRegistration
} from "./helpers/two_factor"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"
const methods: TwoFactorMethod[] = ["email_code", "phone_code", "totp"]

const everything: TestAppOptions = {
  methods: ["password", "passkey", "signinCode", "oauth"],
  phoneNumber: true,
  username: true,
  twoFactor: { methods }
}

interface Account extends TwoFactorAccount {
  browser: Browser
  userId: string
  recoveryCodes: string[]
}

async function createUser(app: TestApp): Promise<{ browser: Browser; userId: string }> {
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await app.database.database.update("user", { where: {}, set: { phoneNumber } })
  await expectOk(browser.run("set_username", { username: "Davey" }))
  return { browser, userId }
}

async function createAccount(app: TestApp, method: TwoFactorMethod): Promise<Account> {
  const { browser, userId } = await createUser(app)
  await expectOk(browser.run("start_two_factor_registration"))
  await verifyIdentityWithEmailCode(app, browser)
  const { recoveryCodes, totpKey } = await verifyTwoFactorRegistration(app, browser, method)
  advanceTime(minute)
  return { browser, userId, recoveryCodes: recoveryCodes!, totpKey }
}

async function verifyIdentity(
  app: TestApp,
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

let app: TestApp

afterEach(() => app.database.close())

const databases = {
  SQLite: { createDatabase: createSQLiteDatabase },
  "SQLite without foreign keys": { createDatabase: createSQLiteDatabaseWithoutForeignKeys },
  D1: { createDatabase: createDrizzleD1Database },
  Postgres: { createDatabase: createDrizzlePostgresDatabase },
  "Postgres with other names": {
    createDatabase: createDrizzleStablePostgresDatabase,
    names: { plural: true, camelCase: true }
  },
  "documents in memory": { createDatabase: createDocumentDatabase }
}

describe.each(
  Object.entries(databases).flatMap(([name, options]) =>
    methods.map((method) => ({ name, method, options }))
  )
)("$method on $name", ({ method, options }) => {
  test("runs every flow", async () => {
    app = await createTestApp({ ...everything, allowPasskeyOnly: true, ...options })
    const { browser, userId, recoveryCodes, totpKey } = await createAccount(app, method)
    expect(recoveryCodes).toHaveLength(10)
    expect(await getTwoFactorMethods(app, userId)).toEqual([method])
    expect(browser.cookies.has("__Host-two_factor_registration_session_token")).toBe(false)
    expect(app.lastCode("sendTwoFactorRegisteredNotificationEmail")).toBe(method)

    // Signs in with each identifier.
    for (const identifier of [{ emailAddress }, { phoneNumber }, { username: "davey" }]) {
      advanceTime(5 * minute)
      const visitor = app.openBrowser()
      app.emails.length = 0
      expect(await visitor.run("sign_in", { ...identifier, password })).toBe("two_factor_required")
      expect([...visitor.cookies.keys()]).toEqual(["__Host-two_factor_verification_session_token"])
      expect(app.emails).toEqual([])
      expect(await verifySecondStep(app, visitor, method, totpKey)).toBe("ok")
      expect([...visitor.cookies.keys()]).toEqual(["__Host-session_token"])
      expect(app.emails.at(-1)!.type).toBe("sendSignedInNotificationEmail")
    }

    // With a recovery code.
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })
    const values = { recoveryCode: recoveryCodes[0]! }
    expect(await visitor.run("verify_two_factor_verification_recovery_code", values)).toBe("ok")
    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(9)
    expect(app.lastCode("sendRecoveryCodeUsedNotificationEmail")).toBe("9")
    expect(await getTwoFactorMethods(app, userId)).toEqual([method])

    // Resets the password with the address or number that isn't the second step.
    advanceTime(5 * minute)
    const resetBrowser = app.openBrowser()

    if (method === "email_code") {
      await expectOk(resetBrowser.run("start_password_reset", { phoneNumber }))

      expect(
        await resetBrowser.run("verify_password_reset_phone_code", {
          phoneCode: app.lastCode("sendPasswordResetPhoneCode")
        })
      ).toBe("two_factor_required")
    } else {
      await expectOk(resetBrowser.run("start_password_reset", { emailAddress }))

      expect(
        await resetBrowser.run("verify_password_reset_email_code", {
          emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
        })
      ).toBe("two_factor_required")
    }

    expect(await resetBrowser.run("set_password_reset_new_password", { newPassword })).toBe(
      "two_factor_not_verified"
    )

    expect(await verifySecondStep(app, resetBrowser, method, totpKey)).toBe("ok")

    expect([...resetBrowser.cookies.keys()]).toEqual(["__Host-password_reset_session_token"])

    await expectOk(resetBrowser.run("set_password_reset_new_password", { newPassword }))
    expect([...resetBrowser.cookies.keys()]).toEqual(["__Host-session_token"])

    // Changes the password back.
    advanceTime(5 * minute)
    await expectOk(resetBrowser.run("start_password_update"))

    expect(await resetBrowser.run("verify_password_update_user_password", { password })).toBe(
      "two_factor_required"
    )

    await verifyIdentityWithRecoveryCode(resetBrowser, recoveryCodes[1]!, newPassword)

    await expectOk(resetBrowser.run("set_password_update_new_password", { newPassword: password }))

    // Turns it off.
    advanceTime(5 * minute)
    await expectOk(resetBrowser.run("start_two_factor_deletion", { twoFactorMethod: method }))
    expect(await verifyIdentity(app, resetBrowser, method, totpKey)).toBe("ok")

    await expectOk(
      resetBrowser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(resetBrowser))
    )

    expect(await getTwoFactorMethods(app, userId)).toEqual([])
    expect(app.emails.at(-1)!.type).toBe("sendTwoFactorDeletedNotificationEmail")
    expect(await app.database.count("two_factor")).toBe(0)
    expect(await app.openBrowser().run("sign_in", { emailAddress, password })).toBe("ok")

    // Turns it on again, and deletes the account.
    advanceTime(5 * minute)
    await expectOk(resetBrowser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, resetBrowser)
    const later = await verifyTwoFactorRegistration(app, resetBrowser, method)
    // Passkey-only accounts could still use the first ones.
    expect(later.recoveryCodes).toBeUndefined()
    await app.openBrowser().run("sign_in", { emailAddress, password })
    advanceTime(5 * minute)
    await expectOk(resetBrowser.run("start_account_deletion"))

    expect(await resetBrowser.run("verify_account_deletion_user_password", { password })).toBe(
      "two_factor_required"
    )

    expect(await verifyIdentity(app, resetBrowser, method, later.totpKey)).toBe("ok")
    await expectOk(resetBrowser.run("confirm_account_deletion"))
    await app.auth.cleanDatabase()

    for (const table of ["user", "session", "verification", "recovery_code", "two_factor"]) {
      expect(await app.database.count(table), table).toBe(0)
    }

    expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])
  })
})

describe("registration", () => {
  test("needs a password, an identity check and a verified code", async () => {
    app = await createTestApp(everything)
    const browser = app.openBrowser()
    const userId = await signUp(app, browser, { password: null })
    expect(await browser.run("start_two_factor_registration")).toBe("password_not_set")

    const otherBrowser = app.openBrowser()
    await signUp(app, otherBrowser, { emailAddress: "other@example.com" })
    await expectOk(otherBrowser.run("start_two_factor_registration"))

    expect(await otherBrowser.run("issue_two_factor_registration_totp_key")).toBe(
      "identity_not_verified"
    )

    // A stolen password isn't enough to lock out the user.
    expect(await otherBrowser.run("verify_identity_verification_user_password", { password })).toBe(
      "two_factor_not_set"
    )

    await verifyIdentityWithEmailCode(app, otherBrowser)

    expect(await otherBrowser.run("verify_two_factor_registration_totp", { totp: "000000" })).toBe(
      "totp_key_not_issued"
    )

    expect(
      await otherBrowser.run("verify_two_factor_registration_email_code", { emailCode: "A" })
    ).toBe("email_code_not_issued")

    expect(await otherBrowser.run("issue_two_factor_registration_phone_code")).toBe(
      "phone_number_not_set"
    )

    const totpKey = await getTOTPKey(otherBrowser)

    expect(
      await otherBrowser.run("verify_two_factor_registration_totp", {
        totp: getTOTP(totpKey, hour)
      })
    ).toBe("incorrect_totp")

    // A new key replaces the first one.
    const nextTOTPKey = await getTOTPKey(otherBrowser)

    expect(
      await otherBrowser.run("verify_two_factor_registration_totp", { totp: getTOTP(totpKey) })
    ).toBe("incorrect_totp")

    expect(
      await otherBrowser.run("verify_two_factor_registration_totp", { totp: getTOTP(nextTOTPKey) })
    ).toBe("ok")

    expect(await getTwoFactorMethods(app, userId)).toEqual([])
  })

  test("the key in the database is encrypted, and nothing secret is logged", async () => {
    app = await createTestApp({
      ...everything,
      logs: {
        actionResult: true,
        requestEmail: true,
        requestEvent: true,
        requestPhoneMessage: true
      }
    })

    const { browser, recoveryCodes, totpKey } = await createAccount(app, "totp")
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })
    await expectOk(visitor.run("verify_two_factor_verification_totp", { totp: getTOTP(totpKey) }))
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithRecoveryCode(browser, recoveryCodes[0]!)
    await verifyTwoFactorRegistration(app, browser, "email_code")
    const logs = JSON.stringify(app.logs)

    for (const secret of [
      totpKey,
      "otpauth",
      password,
      ...recoveryCodes,
      app.lastCode("sendTwoFactorEmailCode"),
      ...visitor.cookies.values()
    ]) {
      expect(logs).not.toContain(secret)
    }

    for (const event of [
      "two_factor_registration_started",
      "two_factor_registration_completed",
      "two_factor_verification_started",
      "two_factor_verification_completed",
      "identity_verification_user_password_verified",
      "identity_verification_recovery_code_verification_completed"
    ]) {
      expect(logs).toContain(event)
    }
  })

  test("the current method works until another one is verified", async () => {
    app = await createTestApp(everything)
    const { browser, userId, totpKey, recoveryCodes } = await createAccount(app, "totp")
    await expectOk(browser.run("start_two_factor_registration"))
    expect(await browser.run("issue_identity_verification_email_code")).toBe("two_factor_required")
    expect(await verifyIdentity(app, browser, "totp", totpKey)).toBe("ok")
    await getTOTPKey(browser)

    advanceTime(minute)
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })
    expect(await verifySecondStep(app, visitor, "totp", totpKey)).toBe("ok")
    await expectOk(browser.run("cancel_two_factor_registration"))
    expect(await getTwoFactorMethods(app, userId)).toEqual(["totp"])

    const pendingBrowser = app.openBrowser()
    await pendingBrowser.run("sign_in", { emailAddress, password })
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithRecoveryCode(browser, recoveryCodes[0]!)
    const next = await verifyTwoFactorRegistration(app, browser, "phone_code")
    expect(next.recoveryCodes).toBeUndefined()
    expect(await getTwoFactorMethods(app, userId)).toEqual(["totp", "phone_code"])
    expect(await app.database.count("two_factor")).toBe(2)

    // Second steps from before the change end.
    expect(
      await pendingBrowser.run("verify_two_factor_verification_totp", {
        totp: getTOTP(totpKey)
      })
    ).toBe("invalid_two_factor_verification_session_token")
  })

  test("new recovery codes come with it when none are left", async () => {
    app = await createTestApp(everything)
    const { browser, recoveryCodes, userId } = await createAccount(app, "email_code")

    await app.database.query("DELETE FROM recovery_code")
    await expectOk(browser.run("start_two_factor_registration"))
    expect(await verifyIdentity(app, browser, "email_code", "")).toBe("ok")
    const next = await verifyTwoFactorRegistration(app, browser, "totp")
    expect(next.recoveryCodes).toHaveLength(10)
    expect(next.recoveryCodes).not.toEqual(recoveryCodes)
    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(10)
  })

  test("guesses are limited", async () => {
    app = await createTestApp(everything)
    const { browser } = await createUser(app)
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    const totpKey = await getTOTPKey(browser)

    for (let index = 0; index < 3; index++) {
      expect(await browser.run("verify_two_factor_registration_totp", { totp: "" })).toBe(
        "incorrect_totp"
      )
    }

    expect(
      await browser.run("verify_two_factor_registration_totp", { totp: getTOTP(totpKey) })
    ).toBe("rate_limited")
  })

  test("a session ends after an hour", async () => {
    app = await createTestApp(everything)
    const { browser } = await createUser(app)
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    advanceTime(hour)

    expect(await browser.run("issue_two_factor_registration_totp_key")).toBe(
      "invalid_two_factor_registration_session_token"
    )

    await app.auth.cleanDatabase()
    expect(await app.database.countOperations("two_factor_registration")).toBe(0)
  })
})

describe("the second step", () => {
  test("a TOTP code works once, also for requests at the same time", async () => {
    app = await createTestApp(everything)
    const { totpKey } = await createAccount(app, "totp")

    const visitors = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const visitor = app.openBrowser()
        await visitor.run("sign_in", { emailAddress, password })
        return visitor
      })
    )

    const totp = getTOTP(totpKey)

    const results = await Promise.all(
      visitors.map((visitor) => visitor.run("verify_two_factor_verification_totp", { totp }))
    )

    expect(results.filter((result) => result === "ok")).toHaveLength(1)
    const loser = visitors[results.findIndex((result) => result !== "ok")]!

    expect(await loser.run("verify_two_factor_verification_totp", { totp })).toBe("incorrect_totp")
    advanceTime(minute)
    expect(await verifySecondStep(app, loser, "totp", totpKey)).toBe("ok")
  })

  test("the code that registered the app can't sign in", async () => {
    app = await createTestApp(everything)
    const { browser } = await createUser(app)
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    advanceTime(minute)
    const totpKey = await getTOTPKey(browser)
    const totp = getTOTP(totpKey)
    await expectOk(browser.run("verify_two_factor_registration_totp", { totp }))
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })

    expect(await visitor.run("verify_two_factor_verification_totp", { totp })).toBe(
      "incorrect_totp"
    )
  })

  test.each(["email_code", "phone_code"] as const)(
    "a sent %s and a recovery code complete one session once",
    async (method) => {
      app = await createTestApp(everything)
      const { recoveryCodes, userId } = await createAccount(app, method)
      const before = await app.database.count("session")

      for (const useRecoveryCode of [false, true]) {
        advanceTime(minute)
        const visitor = app.openBrowser()
        await visitor.run("sign_in", { emailAddress, password })
        const cookies = new Map(visitor.cookies)

        if (!useRecoveryCode) {
          await expectOk(
            visitor.run(
              method === "email_code"
                ? "issue_two_factor_verification_email_code"
                : "issue_two_factor_verification_phone_code"
            )
          )
        }

        const results = await Promise.all(
          Array.from({ length: 4 }, () => {
            const tab = app.openBrowser()
            cookies.forEach((value, name) => tab.cookies.set(name, value))

            if (useRecoveryCode) {
              return tab.run("verify_two_factor_verification_recovery_code", {
                recoveryCode: recoveryCodes[0]!
              })
            }

            return method === "email_code"
              ? tab.run("verify_two_factor_verification_email_code", {
                  emailCode: app.lastCode("sendTwoFactorEmailCode")
                })
              : tab.run("verify_two_factor_verification_phone_code", {
                  phoneCode: app.lastCode("sendTwoFactorPhoneCode")
                })
          })
        )

        expect(results.filter((result) => result === "ok")).toHaveLength(1)
        expect(results).not.toContain("unexpected_error")
      }

      expect(await app.database.count("session")).toBe(before + 2)
      expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(9)
    }
  )

  test("a recovery code can't be used again", async () => {
    app = await createTestApp(everything)
    const { recoveryCodes } = await createAccount(app, "totp")
    const recoveryCode = recoveryCodes[0]!
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })

    await expectOk(visitor.run("verify_two_factor_verification_recovery_code", { recoveryCode }))

    const nextVisitor = app.openBrowser()
    await nextVisitor.run("sign_in", { emailAddress, password })

    expect(
      await nextVisitor.run("verify_two_factor_verification_recovery_code", { recoveryCode })
    ).toBe("incorrect_recovery_code")
  })

  test("the codes are sent and logged, and a failed one isn't", async () => {
    app = await createTestApp({
      ...everything,
      logs: { requestEmail: true, requestPhoneMessage: true }
    })

    const getLogs = () =>
      app.logs.filter(({ emailType, phoneMessageType }) =>
        ["two_factor_email_code", "two_factor_phone_code"].includes(emailType ?? phoneMessageType)
      )

    const { browser } = await createAccount(app, "phone_code")

    expect(getLogs()).toMatchObject([
      { type: "request_phone_message", phoneNumber, phoneMessageType: "two_factor_phone_code" }
    ])

    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })
    expect(await verifySecondStep(app, visitor, "phone_code", "")).toBe("ok")
    expect(getLogs()).toHaveLength(2)

    await expectOk(browser.run("start_two_factor_registration"))
    expect(await verifyIdentity(app, browser, "phone_code", "")).toBe("ok")
    app.failingMessages.add("sendTwoFactorEmailCode")
    expect(await browser.run("issue_two_factor_registration_email_code")).toBe("unexpected_error")
    expect(getLogs()).toHaveLength(2)

    app.failingMessages.clear()
    advanceTime(minute)
    await verifyTwoFactorRegistration(app, browser, "email_code")
    const nextVisitor = app.openBrowser()
    await nextVisitor.run("sign_in", { emailAddress, password })
    expect(await verifySecondStep(app, nextVisitor, "email_code", "")).toBe("ok")

    const emailLog = {
      type: "request_email",
      emailAddress,
      emailType: "two_factor_email_code"
    }

    expect(getLogs().slice(2)).toMatchObject([emailLog, emailLog])
    expect(JSON.stringify(app.logs)).not.toContain(app.lastCode("sendTwoFactorEmailCode"))
    expect(JSON.stringify(app.logs)).not.toContain(app.lastCode("sendTwoFactorPhoneCode"))
  })

  test("a malformed recovery code is refused", async () => {
    app = await createTestApp(everything)
    const { browser } = await createAccount(app, "email_code")
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })
    await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod: "email_code" }))
    await expectOk(browser.run("verify_identity_verification_user_password", { password }))
    const values = { recoveryCode: "a" }

    expect(await visitor.run("verify_two_factor_verification_recovery_code", values)).toBe(
      "incorrect_recovery_code"
    )

    expect(await browser.run("verify_identity_verification_recovery_code", values)).toBe(
      "incorrect_recovery_code"
    )
  })

  test("another user's recovery code is refused", async () => {
    app = await createTestApp(everything)
    const { recoveryCodes } = await createAccount(app, "email_code")
    const browser = app.openBrowser()
    await signUp(app, browser, { emailAddress: "other@example.com" })
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    await verifyTwoFactorRegistration(app, browser, "email_code")
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress: "other@example.com", password })

    expect(
      await visitor.run("verify_two_factor_verification_recovery_code", {
        recoveryCode: recoveryCodes[0]!
      })
    ).toBe("incorrect_recovery_code")
  })

  test("only the account's method works", async () => {
    app = await createTestApp(everything)
    await createAccount(app, "email_code")
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })

    expect(await visitor.run("issue_two_factor_verification_phone_code")).toBe(
      "two_factor_method_mismatch"
    )

    expect(await visitor.run("verify_two_factor_verification_totp", { totp: "000000" })).toBe(
      "two_factor_method_mismatch"
    )

    expect(await visitor.run("verify_two_factor_verification_email_code", { emailCode: "A" })).toBe(
      "email_code_not_issued"
    )
  })

  test("the pending session isn't a signed-in session", async () => {
    app = await createTestApp(everything)
    await createAccount(app, "email_code")
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })
    await expect(app.auth.validateRequestSessionToken(visitor.openPage())).rejects.toThrow()

    const { twoFactorVerificationSession } =
      await app.auth.validateRequestTwoFactorVerificationSessionToken(visitor.openPage())

    expect(twoFactorVerificationSession).toMatchObject({
      verifyingAction: "signin",
      twoFactorMethods: ["email_code"],
      recoveryCodeRequired: false
    })

    visitor.cookies.set(
      "__Host-session_token",
      visitor.cookies.get("__Host-two_factor_verification_session_token")!
    )

    expect(await visitor.run("start_account_deletion")).toBe("invalid_session_token")
  })

  test("cancelling, expiry and cleanup end it", async () => {
    app = await createTestApp(everything)
    await createAccount(app, "email_code")
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })
    expect(visitor.setCookies[0]).toMatch(/HttpOnly; .*SameSite=Lax/)
    await expectOk(visitor.run("cancel_two_factor_verification"))
    expect(visitor.cookies.size).toBe(0)
    expect(await app.database.countOperations("two_factor_verification")).toBe(0)

    await visitor.run("sign_in", { emailAddress, password })
    advanceTime(hour)

    expect(await visitor.run("issue_two_factor_verification_email_code")).toBe(
      "invalid_two_factor_verification_session_token"
    )

    expect(visitor.cookies.size).toBe(0)
    await app.auth.cleanDatabase()
    expect(await app.database.countOperations("two_factor_verification")).toBe(0)
  })

  test("a texted code expires, and a new one replaces it", async () => {
    app = await createTestApp(everything)
    await createAccount(app, "phone_code")
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })
    await expectOk(visitor.run("issue_two_factor_verification_phone_code"))
    const phoneCode = app.lastCode("sendTwoFactorPhoneCode")
    expect(await visitor.run("issue_two_factor_verification_phone_code")).toBe("rate_limited")
    advanceTime(10 * minute)

    expect(await visitor.run("verify_two_factor_verification_phone_code", { phoneCode })).toBe(
      "incorrect_phone_code"
    )

    expect(await verifySecondStep(app, visitor, "phone_code", "")).toBe("ok")
  })

  test("sending and guessing are limited, and signing in resets the guesses", async () => {
    app = await createTestApp(everything)
    const { browser, totpKey } = await createAccount(app, "totp")

    async function guess(count: number): Promise<Browser> {
      const visitor = app.openBrowser()
      await visitor.run("sign_in", { emailAddress, password })

      for (let index = 0; index < count; index++) {
        expect(await visitor.run("verify_two_factor_verification_totp", { totp: "" })).toBe(
          "incorrect_totp"
        )
      }

      return visitor
    }

    const visitor = await guess(2)
    expect(await verifySecondStep(app, visitor, "totp", totpKey)).toBe("ok")
    advanceTime(minute)
    const nextVisitor = await guess(3)

    expect(
      await nextVisitor.run("verify_two_factor_verification_totp", { totp: getTOTP(totpKey) })
    ).toBe("rate_limited")

    advanceTime(10 * minute)

    expect(
      await nextVisitor.run("verify_two_factor_verification_totp", { totp: getTOTP(totpKey) })
    ).toBe("rate_limited")

    // Identity checks share the limit.
    await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod: "totp" }))
    expect(await verifyIdentity(app, browser, "totp", totpKey)).toBe("rate_limited")
    advanceTime(50 * minute)
    expect(await verifySecondStep(app, await guess(0), "totp", totpKey)).toBe("ok")
  })

  test("only a text code after the password resets the shared second-step limit", async () => {
    app = await createTestApp(everything)
    const { browser, recoveryCodes } = await createAccount(app, "totp")
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithRecoveryCode(browser, recoveryCodes[0]!)
    await verifyTwoFactorRegistration(app, browser, "phone_code")
    advanceTime(minute)

    const visitor = app.openBrowser()
    expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
    const guess = () => visitor.run("verify_two_factor_verification_totp", { totp: "" })
    expect(await guess()).toBe("incorrect_totp")
    expect(await guess()).toBe("incorrect_totp")

    await expectOk(browser.run("start_password_update"))
    expect(await browser.run("issue_identity_verification_phone_code")).toBe("two_factor_required")

    expect(
      await browser.run("verify_identity_verification_phone_code", { phoneCode: "000000" })
    ).toBe("two_factor_required")

    // The rejected phone check left the last attempt available. A real second step
    // can use it, and restores all three attempts for the pending sign-in.
    await expectOk(verifyIdentity(app, browser, "phone_code", ""))

    for (let i = 0; i < 3; i++) {
      expect(await guess()).toBe("incorrect_totp")
    }

    expect(await guess()).toBe("rate_limited")
  })

  test("emails before signing in don't use up the limit of the account settings", async () => {
    app = await createTestApp(everything)
    const { browser } = await createAccount(app, "email_code")
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })
    let result: string = "ok"

    for (let index = 0; result === "ok"; index++) {
      result = await visitor.run("issue_two_factor_verification_email_code")
      expect(index).toBeLessThan(10)
    }

    expect(result).toBe("rate_limited")
    await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod: "email_code" }))
    expect(await verifyIdentity(app, browser, "email_code", "")).toBe("ok")
  })
})

test("signing in without a password needs no second step", async () => {
  app = await createTestApp(everything)
  const { browser, recoveryCodes } = await createAccount(app, "totp")
  const passkey = createPasskey()
  await expectOk(browser.run("start_passkey_registration"))
  expect(await browser.run("issue_identity_verification_email_code")).toBe("two_factor_required")
  await verifyIdentityWithRecoveryCode(browser, recoveryCodes[0]!)

  await expectOk(
    browser.run(
      "set_passkey_registration_passkey_webauthn_credential",
      await createPasskeyRegistrationCredential(app, browser, passkey)
    )
  )

  await expectOk(
    browser.run("set_passkey_registration_passkey_name", { passkeyName: "My passkey" })
  )

  await expectOk(signInWithPasskey(app, app.openBrowser(), passkey))

  const emailBrowser = app.openBrowser()
  await expectOk(emailBrowser.run("start_email_code_signin", { emailAddress }))

  await expectOk(
    emailBrowser.run("verify_email_code_signin_email_code", {
      emailCode: app.lastCode("sendSigninEmailCode")
    })
  )

  const phoneBrowser = app.openBrowser()
  await expectOk(phoneBrowser.run("start_phone_code_signin", { phoneNumber }))

  await expectOk(
    phoneBrowser.run("verify_phone_code_signin_phone_code", {
      phoneCode: app.lastCode("sendSigninPhoneCode")
    })
  )

  expect(await signInWithOAuth(app, app.openBrowser(), { id: "1", emailAddress })).toBe("ok")

  // A passkey can also verify a password update on its own.
  await expectOk(browser.run("start_username_update"))
  await verifyIdentityWithPasskey(app, browser, passkey)
  await expectOk(browser.run("start_password_update"))

  await verifyIdentityWithPasskey(app, browser, passkey)
  await expectOk(browser.run("set_password_update_new_password", { newPassword }))
})

describe("password reset", () => {
  async function startReset(identifier: { emailAddress: string } | { username: string }) {
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_password_reset", identifier))

    expect(
      await visitor.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    ).toBe("two_factor_required")

    return visitor
  }

  test.each([
    ["email_code", "SQLite", createSQLiteDatabase],
    ["phone_code", "SQLite", createSQLiteDatabase],
    ["email_code", "Postgres", createDrizzleStablePostgresDatabase],
    ["phone_code", "Postgres", createDrizzleStablePostgresDatabase]
  ] as const)("the code is enough for %s on %s", async (method, _, createDatabase) => {
    app = await createTestApp({
      ...everything,
      createDatabase,
      ...(createDatabase === createDrizzleStablePostgresDatabase && {
        names: { plural: true, camelCase: true }
      })
    })

    const { userId } = await createAccount(app, method)
    const visitor = app.openBrowser()

    if (method === "email_code") {
      await expectOk(visitor.run("start_password_reset", { emailAddress }))
      const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")
      await expectOk(visitor.run("verify_password_reset_email_code", { emailCode }))
    } else {
      await expectOk(visitor.run("start_password_reset", { phoneNumber }))
      const phoneCode = app.lastCode("sendPasswordResetPhoneCode")
      await expectOk(visitor.run("verify_password_reset_phone_code", { phoneCode }))
    }

    expect([...visitor.cookies.keys()]).toEqual(["__Host-password_reset_session_token"])

    const { passwordResetSession } = await app.auth.validateRequestPasswordResetToken(
      visitor.openPage()
    )

    expect(passwordResetSession.twoFactorVerified).toBe(true)
    await expectOk(visitor.run("set_password_reset_new_password", { newPassword }))
    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(10)
    advanceTime(minute)

    // Signing in still takes both steps.
    expect(await app.openBrowser().run("sign_in", { emailAddress, password: newPassword })).toBe(
      "two_factor_required"
    )
  })

  test("a username resets by email, also when that is the second step", async () => {
    app = await createTestApp(everything)
    await createAccount(app, "email_code")
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_password_reset", { username: "Davey" }))

    await expectOk(
      visitor.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    )

    await expectOk(visitor.run("set_password_reset_new_password", { newPassword }))
  })

  test("cancelling either step ends both", async () => {
    app = await createTestApp(everything)
    await createAccount(app, "totp")

    for (const action of ["cancel_two_factor_verification", "cancel_password_reset"] as const) {
      const visitor = await startReset({ emailAddress })
      await expectOk(visitor.run(action))
      expect(visitor.cookies.has("__Host-password_reset_session_token")).toBe(false)
      expect(await app.database.countOperations("password_reset")).toBe(0)
      expect(await app.database.countOperations("two_factor_verification")).toBe(0)
      advanceTime(minute)
    }
  })

  test("a reset that lost its session can't sign in", async () => {
    app = await createTestApp(everything)
    const { totpKey } = await createAccount(app, "totp")
    const visitor = await startReset({ emailAddress })
    const sessions = await app.database.count("session")

    await app.database.query(
      "UPDATE verification SET target_id = NULL WHERE action = 'two_factor_verification'"
    )

    expect(await verifySecondStep(app, visitor, "totp", totpKey)).toBe("conflict")
    expect(visitor.cookies.has("__Host-session_token")).toBe(false)
    expect(await app.database.count("session")).toBe(sessions)
  })

  test("the second step of a sign-in doesn't count", async () => {
    app = await createTestApp(everything)
    const { totpKey } = await createAccount(app, "totp")
    const visitor = await startReset({ emailAddress })
    const signinBrowser = app.openBrowser()
    await signinBrowser.run("sign_in", { emailAddress, password })
    expect(await verifySecondStep(app, signinBrowser, "totp", totpKey)).toBe("ok")

    expect(await visitor.run("set_password_reset_new_password", { newPassword })).toBe(
      "two_factor_not_verified"
    )
  })

  test("a reset that started before registration has to start over", async () => {
    app = await createTestApp(everything)
    const { browser } = await createUser(app)
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_password_reset", { emailAddress }))

    await expectOk(
      visitor.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    )

    advanceTime(minute)
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    await verifyTwoFactorRegistration(app, browser, "totp")

    expect(await visitor.run("set_password_reset_new_password", { newPassword })).toBe(
      "invalid_password_reset_session_token"
    )

    advanceTime(minute)
    await startReset({ emailAddress })
  })
})

describe("identity checks", () => {
  test("choosing the password route needs both steps", async () => {
    app = await createTestApp(everything)
    const { browser, recoveryCodes } = await createAccount(app, "email_code")

    const flows = [
      ["start_email_address_update", "cancel_email_address_update"],
      ["start_phone_number_update", "cancel_phone_number_update"],
      ["start_username_update", "cancel_username_update"],
      ["start_passkey_registration", "cancel_passkey_registration"],
      ["start_account_deletion", "cancel_account_deletion"],
      ["start_password_update", "cancel_password_update"],
      ["start_two_factor_registration", "cancel_two_factor_registration"],
      ["start_two_factor_deletion", "cancel_two_factor_deletion"],
      ["start_recovery_code_generation", "cancel_recovery_code_generation"]
    ] as const

    for (const [index, [start, cancel]] of flows.entries()) {
      advanceTime(5 * minute)

      await expectOk(
        start === "start_two_factor_deletion"
          ? browser.run(start, { twoFactorMethod: "email_code" })
          : browser.run(start)
      )

      expect(await browser.run("issue_identity_verification_email_code")).toBe(
        "two_factor_required"
      )

      expect(await verifyIdentityWithOAuthError(browser)).toBe("two_factor_required")

      expect(
        await browser.run("verify_identity_verification_recovery_code", {
          recoveryCode: recoveryCodes[index]!
        })
      ).toBe("two_factor_required")

      await verifyIdentityWithRecoveryCode(browser, recoveryCodes[index]!)

      await expectOk(
        cancel === "cancel_two_factor_deletion"
          ? browser.run(cancel, getTwoFactorDeletionValues(browser))
          : browser.run(cancel)
      )
    }

    expect(await app.auth.getUserRecoveryCodeCount(await getOnlyUserId())).toBe(1)
  })

  async function getOnlyUserId(): Promise<string> {
    const [user] = await app.database.query("SELECT id FROM user")
    return user!.id as string
  }

  async function verifyIdentityWithOAuthError(browser: Browser): Promise<string> {
    return await browser.run("issue_identity_verification_oauth_authorization_url", {
      provider: "acme",
      redirectURL: "/",
      errorURL: "/"
    })
  }

  test.each(methods)("%s confirms the app's own actions", async (method) => {
    app = await createTestApp({ ...everything, applicationActions: ["export_data"] })
    const { browser, recoveryCodes, totpKey } = await createAccount(app, method)
    const operation = { action: "export_data", operationId: "a" }
    await startApplicationAction(app, browser, "a")

    expect(
      await browser.run("verify_application_action_user_password", { operationId: "a", password })
    ).toBe("two_factor_required")

    expect(await browser.run("issue_identity_verification_email_code")).toBe("two_factor_required")
    await expectOk(browser.run("verify_identity_verification_user_password", { password }))

    await expect(
      app.auth.completeApplicationAction(browser.submitPage(), operation)
    ).rejects.toThrow(IdentityNotVerifiedError)

    // Starting again needs the password again.
    await startApplicationAction(app, browser, "a")

    expect(
      await browser.run("verify_identity_verification_recovery_code", {
        recoveryCode: recoveryCodes[0]!
      })
    ).toBe("two_factor_required")

    expect(await verifyIdentity(app, browser, method, totpKey)).toBe("ok")
    await app.auth.completeApplicationAction(browser.submitPage(), operation)
    await startApplicationAction(app, browser, "b")
    await verifyIdentityWithRecoveryCode(browser, recoveryCodes[0]!)

    await app.auth.completeApplicationAction(browser.submitPage(), {
      ...operation,
      operationId: "b"
    })
  })

  test("an OAuth check that started before registration is refused", async () => {
    app = await createTestApp(everything)
    const { browser } = await createUser(app)
    expect(await connectOAuthAccount(app, browser, { id: "1" })).toBe("ok")
    await expectOk(browser.run("start_account_deletion"))
    const authorizationURL = await startOAuthIdentityVerification(browser)
    await setTwoFactorMethods(app, ["email_code"])

    expect(await openCallback(browser, app.provider.authorize(authorizationURL, { id: "1" }))).toBe(
      "two_factor_required"
    )

    await setTwoFactorMethods(app, [])
    expect(await verifyIdentityWithOAuth(app, browser, { id: "1" })).toBe("ok")
  })

  test("a wrong password or code is refused", async () => {
    app = await createTestApp(everything)
    const { browser } = await createAccount(app, "totp")
    await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod: "totp" }))

    expect(
      await browser.run("verify_identity_verification_user_password", { password: newPassword })
    ).toBe("incorrect_password")

    await expectOk(browser.run("verify_identity_verification_user_password", { password }))

    expect(await browser.run("verify_identity_verification_totp", { totp: "" })).toBe(
      "incorrect_totp"
    )

    expect(
      await browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser))
    ).toBe("identity_not_verified")

    await expectOk(browser.run("cancel_identity_verification"))
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
    expect(await app.database.countOperations("two_factor_deletion")).toBe(0)
  })
})

describe("changes to the account", () => {
  test.each([
    ["email_code", "email_address_update", { newEmailAddress: null }],
    ["phone_code", "phone_number_update", { newPhoneNumber: null }]
  ] as const)("the contact of %s can change but not go", async (method, flow, values) => {
    app = await createTestApp(everything)
    const { browser, userId } = await createAccount(app, method)
    await expectOk(browser.run(`start_${flow}`))
    expect(await verifyIdentity(app, browser, method, "")).toBe("ok")

    const removal =
      flow === "email_address_update"
        ? browser.run("set_email_address_update_new_email_address", values as never)
        : browser.run("set_phone_number_update_new_phone_number", values as never)

    expect(await removal).toBe("used_for_two_factor")
    expect(await getTwoFactorMethods(app, userId)).toEqual([method])

    // A pending code went to the previous contact.
    advanceTime(minute)
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { username: "davey", password })

    await expectOk(
      visitor.run(
        method === "email_code"
          ? "issue_two_factor_verification_email_code"
          : "issue_two_factor_verification_phone_code"
      )
    )

    await expectOk(browser.run(`start_${flow}`))
    advanceTime(minute)
    expect(await verifyIdentity(app, browser, method, "")).toBe("ok")

    if (method === "email_code") {
      const newEmailAddress = "new@example.com"
      await expectOk(browser.run("set_email_address_update_new_email_address", { newEmailAddress }))

      await expectOk(
        browser.run("verify_email_address_update_new_email_address_verification_code", {
          verificationCode: app.lastCode(
            "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail"
          )
        })
      )

      expect(
        await visitor.run("verify_two_factor_verification_email_code", {
          emailCode: app.lastCode("sendTwoFactorEmailCode")
        })
      ).toBe("email_code_not_issued")
    } else {
      const newPhoneNumber = "+14155550199"
      advanceTime(minute)
      await expectOk(browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber }))

      await expectOk(
        browser.run("verify_phone_number_update_new_phone_number_verification_code", {
          verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
        })
      )

      expect(
        await visitor.run("verify_two_factor_verification_phone_code", {
          phoneCode: app.lastCode("sendTwoFactorPhoneCode")
        })
      ).toBe("phone_code_not_issued")
    }

    advanceTime(minute)
    expect(await verifySecondStep(app, visitor, method, "")).toBe("ok")
  })

  test("a new password ends pending second steps", async () => {
    app = await createTestApp(everything)
    const { browser, recoveryCodes, totpKey } = await createAccount(app, "totp")
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })
    await expectOk(browser.run("start_password_update"))
    await verifyIdentityWithRecoveryCode(browser, recoveryCodes[0]!)
    await expectOk(browser.run("set_password_update_new_password", { newPassword }))

    expect(
      await visitor.run("verify_two_factor_verification_totp", { totp: getTOTP(totpKey) })
    ).toBe("invalid_two_factor_verification_session_token")
  })

  test("removing the password turns it off", async () => {
    app = await createTestApp(everything)
    const { browser, userId, recoveryCodes } = await createAccount(app, "totp")
    await expectOk(browser.run("start_two_factor_registration"))
    await expectOk(browser.run("start_password_update"))
    await verifyIdentityWithRecoveryCode(browser, recoveryCodes[0]!)
    await expectOk(browser.run("set_password_update_new_password", { newPassword: null }))
    expect(await getTwoFactorMethods(app, userId)).toEqual([])

    for (const table of ["two_factor", "recovery_code", "verification"]) {
      expect(await app.database.count(table)).toBe(0)
    }
  })

  test("a passkey-only account needs only its passkey", async () => {
    app = await createTestApp({ ...everything, allowPasskeyOnly: true })
    const { browser, userId, recoveryCodes } = await createAccount(app, "email_code")
    const passkey = createPasskey()
    await expectOk(browser.run("start_passkey_registration"))
    await verifyIdentityWithRecoveryCode(browser, recoveryCodes[0]!)

    await expectOk(
      browser.run(
        "set_passkey_registration_passkey_webauthn_credential",
        await createPasskeyRegistrationCredential(app, browser, passkey)
      )
    )

    await expectOk(browser.run("set_passkey_registration_passkey_name", { passkeyName: "Key" }))
    const pending = app.openBrowser()
    await pending.run("sign_in", { emailAddress, password })
    await updatePasskeyOnly(app, browser, passkey, true)
    expect(await app.database.countOperations("two_factor_verification")).toBe(0)

    expect(await app.openBrowser().run("sign_in", { emailAddress, password })).toBe(
      "passkey_required"
    )

    expect(await browser.run("start_two_factor_registration")).toBe("passkey_required")
    await expectOk(browser.run("start_account_deletion"))

    expect(await browser.run("verify_identity_verification_user_password", { password })).toBe(
      "passkey_required"
    )

    await expectOk(browser.run("cancel_identity_verification"))
    await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod: "email_code" }))
    await verifyIdentityWithPasskey(app, browser, passkey)
    await expectOk(browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser)))
    expect(await getTwoFactorMethods(app, userId)).toEqual([])
    // They recover the account.
    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(9)
  })
})

describe("recovery codes", () => {
  test("without passkeys, they come with two-step verification", async () => {
    app = await createTestApp({ methods: ["password"], twoFactor: { methods: ["email_code"] } })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    expect(await browser.run("start_recovery_code_generation")).toBe("two_factor_not_set")
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    const { recoveryCodes } = await verifyTwoFactorRegistration(app, browser, "email_code")
    await expectOk(browser.run("start_recovery_code_generation"))
    await verifyIdentityWithRecoveryCode(browser, recoveryCodes![0]!)
    const result = await browser.sendAction("confirm_recovery_code_generation")
    expect(result.ok && result.values.recoveryCodes).toHaveLength(10)

    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })

    expect(
      await visitor.run("verify_two_factor_verification_recovery_code", {
        recoveryCode: recoveryCodes![1]!
      })
    ).toBe("incorrect_recovery_code")

    await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod: "email_code" }))
    advanceTime(minute)
    expect(await verifyIdentity(app, browser, "email_code", "")).toBe("ok")
    await expectOk(browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser)))
    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(0)
  })

  test("they can't open an account with two-step verification on their own", async () => {
    app = await createTestApp({ ...everything, allowPasskeyOnly: true })
    const { recoveryCodes, userId } = await createAccount(app, "totp")

    expect(
      await app.openBrowser().run("start_account_recovery", { recoveryCode: recoveryCodes[0]! })
    ).toBe("account_recovery_not_available")

    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(10)
  })

  test("the ones for passkeys are kept", async () => {
    app = await createTestApp({ ...everything, allowPasskeyOnly: true })
    const { browser } = await createUser(app)
    const passkey = createPasskey()
    await registerPasskey(app, browser, passkey)
    const recoveryCodes = await generateRecoveryCodes(app, browser, passkey)
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithPasskey(app, browser, passkey)
    const registered = await verifyTwoFactorRegistration(app, browser, "totp")
    expect(registered.recoveryCodes).toBeUndefined()
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })

    await expectOk(
      visitor.run("verify_two_factor_verification_recovery_code", {
        recoveryCode: recoveryCodes[0]!
      })
    )
  })
})

describe("the options", () => {
  async function reopen(options: TestAppOptions): Promise<TestApp> {
    return await createTestApp({
      ...everything,
      ...options,
      createDatabase: async () => app.database
    })
  }

  test("enabled: false stops new registrations and keeps the second step", async () => {
    app = await createTestApp(everything)
    const { browser, totpKey } = await createAccount(app, "totp")
    const laterApp = await reopen({ twoFactor: { methods, enabled: false } })
    const visitor = laterApp.openBrowser()

    expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
    expect(await verifySecondStep(laterApp, visitor, "totp", totpKey)).toBe("ok")

    await expect(visitor.run("start_two_factor_registration")).rejects.toThrow("400")
    advanceTime(minute)
    browser.cookies.forEach((value, name) => visitor.cookies.set(name, value))
    await expectOk(visitor.run("start_two_factor_deletion", { twoFactorMethod: "totp" }))
    expect(await verifyIdentity(laterApp, visitor, "totp", totpKey)).toBe("ok")
    await expectOk(visitor.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(visitor)))
  })

  test.each(methods)("a recovery code replaces %s when it's removed", async (method) => {
    app = await createTestApp(everything)
    const { recoveryCodes } = await createAccount(app, method)

    const laterApp = await reopen({
      twoFactor: { methods: methods.filter((other) => other !== method) }
    })

    const visitor = laterApp.openBrowser()
    expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")

    const { twoFactorVerificationSession } =
      await laterApp.auth.validateRequestTwoFactorVerificationSessionToken(visitor.openPage())

    expect(twoFactorVerificationSession.recoveryCodeRequired).toBe(true)

    await expectOk(
      visitor.run("verify_two_factor_verification_recovery_code", {
        recoveryCode: recoveryCodes[0]!
      })
    )
  })

  test("removing it still asks the accounts that have it, and says why", async () => {
    app = await createTestApp(everything)
    await createAccount(app, "totp")
    const otherEmailAddress = "other@example.com"
    await signUp(app, app.openBrowser(), { emailAddress: otherEmailAddress })
    const laterApp = await reopen({ twoFactor: undefined })
    const other = { emailAddress: otherEmailAddress, password }
    expect(await laterApp.openBrowser().run("sign_in", other)).toBe("ok")

    expect(await laterApp.openBrowser().run("sign_in", { emailAddress, password })).toBe(
      "two_factor_required"
    )

    expect(laterApp.logs.map(({ type, message }) => [type, message])).toEqual([
      [
        "action_internal_error",
        expect.stringContaining("createAuth doesn't have password: { twoFactor }")
      ]
    ])

    await app.database.query("UPDATE user SET two_factor_enabled = FALSE")
    expect(await laterApp.openBrowser().run("sign_in", { emailAddress, password })).toBe("ok")
  })

  test("each sign-in checks for it, also in an app that found nobody before", async () => {
    app = await createTestApp(everything)
    // Nobody has it yet, so this one works.
    const without = await reopen({ twoFactor: undefined })
    const visitor = without.openBrowser()

    expect(await visitor.run("sign_in", { emailAddress, password })).toBe("user_not_found")

    await createAccount(app, "totp")
    const laterApp = await reopen({ twoFactor: undefined })
    expect(laterApp.database.database).toBe(without.database.database)

    for (const { openBrowser } of [without, laterApp]) {
      expect(await openBrowser().run("sign_in", { emailAddress, password })).toBe(
        "two_factor_required"
      )
    }
  })

  test("a new encryption key takes over as codes are used", async () => {
    const newKey = "another key with at least 32 characters"
    app = await createTestApp(everything)
    const { totpKey } = await createAccount(app, "totp")

    const rotatingApp = await reopen({
      twoFactor: { methods, encryptionKey: [newKey, totpEncryptionKey] }
    })

    const visitor = rotatingApp.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })
    expect(await verifySecondStep(rotatingApp, visitor, "totp", totpKey)).toBe("ok")

    const laterApp = await reopen({ twoFactor: { methods, encryptionKey: newKey } })
    advanceTime(minute)
    const laterVisitor = laterApp.openBrowser()
    await laterVisitor.run("sign_in", { emailAddress, password })
    expect(await verifySecondStep(laterApp, laterVisitor, "totp", totpKey)).toBe("ok")
  })

  test("a wrong encryption key is an error, and a recovery code still works", async () => {
    app = await createTestApp(everything)
    const { totpKey, recoveryCodes } = await createAccount(app, "totp")

    const laterApp = await reopen({
      twoFactor: { methods, encryptionKey: "a wrong key with at least 32 characters" }
    })

    const visitor = laterApp.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })
    expect(await verifySecondStep(laterApp, visitor, "totp", totpKey)).toBe("unexpected_error")

    await expectOk(
      visitor.run("verify_two_factor_verification_recovery_code", {
        recoveryCode: recoveryCodes[0]!
      })
    )
  })

  test("passwords can be off while the account settings still need both steps", async () => {
    app = await createTestApp(everything)
    const { browser, totpKey } = await createAccount(app, "totp")

    const laterApp = await reopen({
      methods: ["passkey", "signinCode", "oauth"],
      disabledMethods: ["password"]
    })

    const laterBrowser = laterApp.openBrowser()
    browser.cookies.forEach((value, name) => laterBrowser.cookies.set(name, value))
    await expectOk(laterBrowser.run("start_account_deletion"))

    expect(await laterBrowser.run("issue_identity_verification_email_code")).toBe(
      "two_factor_required"
    )

    expect(await verifyIdentity(laterApp, laterBrowser, "totp", totpKey)).toBe("ok")
  })

  test.each([
    [
      "no method",
      { twoFactor: { methods: [] } },
      "needs emailAddress or phoneNumber set to true, or totp"
    ],
    [
      "a short encryption key",
      { twoFactor: { methods: ["totp"], encryptionKey: "short" } },
      "32 characters"
    ],
    [
      "texts without phone numbers",
      { phoneNumber: false, twoFactor: { methods: ["phone_code"] } },
      "password.twoFactor.phoneNumber needs phoneNumber"
    ],
    [
      "only totp without identity codes",
      {
        methods: ["password"],
        phoneNumber: false,
        twoFactor: { methods: ["totp"], identityVerification: false }
      },
      "identityVerification can't be off when totp is the only method"
    ]
  ] satisfies [string, TestAppOptions, string][])("refuses %s", async (_, options, message) => {
    await expect(createTestApp({ ...everything, ...options })).rejects.toThrow(message)
    app = await createTestApp()
  })
})

describe("password-only apps", () => {
  test.each([
    [
      "email addresses",
      { emailAddress: true, phoneNumber: false },
      "email_code",
      createDrizzleD1Database
    ],
    [
      "phone numbers",
      { emailAddress: false, phoneNumber: true },
      "phone_code",
      createDrizzleD1Database
    ],
    [
      "email addresses",
      { emailAddress: true, phoneNumber: false },
      "email_code",
      createDrizzlePostgresDatabase
    ],
    [
      "phone numbers",
      { emailAddress: false, phoneNumber: true },
      "phone_code",
      createDrizzlePostgresDatabase
    ]
  ] as const)("%s need no identityVerification", async (_, identifiers, method, createDatabase) => {
    app = await createTestApp({
      methods: ["password"],
      ...identifiers,
      twoFactor: { methods: [method, "totp"], identityVerification: false },
      createDatabase
    })

    const browser = app.openBrowser()
    const identifier = identifiers.emailAddress ? { emailAddress } : { phoneNumber }
    await expectOk(browser.run("start_signup", identifier))

    await expectOk(
      identifiers.emailAddress
        ? browser.run("verify_signup_email_address_verification_code", {
            verificationCode: app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
          })
        : browser.run("verify_signup_phone_number_verification_code", {
            verificationCode: app.lastCode("sendSignupPhoneNumberVerificationCode")
          })
    )

    await expectOk(browser.run("set_signup_password", { password }))
    advanceTime(minute)
    await expectOk(browser.run("start_two_factor_registration"))

    if (identifiers.emailAddress) {
      await expectOk(browser.run("issue_identity_verification_email_code"))

      await expectOk(
        browser.run("verify_identity_verification_email_code", {
          emailCode: app.lastCode("sendIdentityVerificationEmailCode")
        })
      )
    } else {
      await expectOk(browser.run("issue_identity_verification_phone_code"))

      await expectOk(
        browser.run("verify_identity_verification_phone_code", {
          phoneCode: app.lastCode("sendIdentityVerificationPhoneCode")
        })
      )
    }

    advanceTime(minute)
    await verifyTwoFactorRegistration(app, browser, method)
    advanceTime(minute)
    const visitor = app.openBrowser()
    expect(await visitor.run("sign_in", { ...identifier, password })).toBe("two_factor_required")
    expect(await verifySecondStep(app, visitor, method, "")).toBe("ok")

    // The only contact is also the second step, so one code is enough.
    advanceTime(minute)
    const resetBrowser = app.openBrowser()
    await expectOk(resetBrowser.run("start_password_reset", identifier))

    await expectOk(
      identifiers.emailAddress
        ? resetBrowser.run("verify_password_reset_email_code", {
            emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
          })
        : resetBrowser.run("verify_password_reset_phone_code", {
            phoneCode: app.lastCode("sendPasswordResetPhoneCode")
          })
    )

    await expectOk(resetBrowser.run("set_password_reset_new_password", { newPassword }))
    advanceTime(day)
    await app.auth.cleanDatabase()
    expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])
  })

  test.each(
    methods.flatMap((method) => [
      [method, "SQLite", createSQLiteDatabase] as const,
      [method, "Postgres", createDrizzlePostgresDatabase] as const
    ])
  )("only offering %s works on %s", async (method, _, createDatabase) => {
    app = await createTestApp({ ...everything, twoFactor: { methods: [method] }, createDatabase })
    const { browser, userId, totpKey } = await createAccount(app, method)
    const visitor = app.openBrowser()

    expect(await visitor.run("sign_in", { username: "davey", password })).toBe(
      "two_factor_required"
    )

    // Both changes also end the codes that were sent to the old ones.
    await expectOk(browser.run("start_email_address_update"))
    expect(await verifyIdentity(app, browser, method, totpKey)).toBe("ok")

    await expectOk(
      browser.run("set_email_address_update_new_email_address", {
        newEmailAddress: "new@example.com"
      })
    )

    await expectOk(
      browser.run("verify_email_address_update_new_email_address_verification_code", {
        verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
      })
    )

    advanceTime(minute)
    await expectOk(browser.run("start_phone_number_update"))
    expect(await verifyIdentity(app, browser, method, totpKey)).toBe("ok")

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: "+14155550199" })
    )

    await expectOk(
      browser.run("verify_phone_number_update_new_phone_number_verification_code", {
        verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
      })
    )

    advanceTime(minute)
    expect(await verifySecondStep(app, visitor, method, totpKey)).toBe("ok")

    expect(await app.auth.getUser(userId)).toMatchObject({
      emailAddress: "new@example.com",
      phoneNumber: "+14155550199"
    })

    expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])
  })

  test("without it, an account has the same actions and tables as before", async () => {
    app = await createTestApp({ methods: ["password"] })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    expect(await getTwoFactorMethods(app, userId)).toEqual([])
    await expectOk(browser.run("start_password_update"))
    expect([...browser.cookies.keys()]).not.toContain("__Host-identity_verification_session_token")
    await expectOk(browser.run("verify_password_update_user_password", { password }))
    await expectOk(browser.run("set_password_update_new_password", { newPassword }))
    expect((await app.database.tables()).join()).not.toMatch(/two_factor|totp|recovery|identity/)
  })
})

describe("2FA code storage and mid-flight reissue CAS", () => {
  test("stores issued 2FA email and phone codes as Argon2id hashes, not plaintext", async () => {
    app = await createTestApp({ ...everything, rateLimit: false })
    const { browser } = await createAccount(app, "email_code")

    await expectOk(browser.run("start_two_factor_registration"))
    expect(await verifyIdentity(app, browser, "email_code", "")).toBe("ok")
    await expectOk(browser.run("issue_two_factor_registration_phone_code"))
    const phoneRegCode = app.lastCode("sendTwoFactorPhoneCode")

    const [phoneRegRow] = await app.database.query(
      "SELECT code_hash, code_salt FROM verification WHERE action = 'two_factor_registration_phone_code'"
    )

    const expectedPhoneRegHash = await argon2idKey(
      phoneRegCode,
      new Uint8Array(phoneRegRow!.code_salt as Uint8Array)
    )

    expect(Buffer.from(phoneRegRow!.code_hash as Uint8Array)).toEqual(
      Buffer.from(expectedPhoneRegHash)
    )

    expect(Buffer.from(phoneRegRow!.code_hash as Uint8Array).toString("utf8")).not.toContain(
      phoneRegCode
    )

    await expectOk(
      browser.run("verify_two_factor_registration_phone_code", { phoneCode: phoneRegCode })
    )

    const visitor = app.openBrowser()
    expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
    await expectOk(visitor.run("issue_two_factor_verification_email_code"))
    const emailSignInCode = app.lastCode("sendTwoFactorEmailCode")

    const [emailVerRow] = await app.database.query(
      "SELECT code_hash, code_salt FROM verification WHERE action = 'two_factor_verification_email_code'"
    )

    const expectedEmailHash = await argon2idKey(
      emailSignInCode,
      new Uint8Array(emailVerRow!.code_salt as Uint8Array)
    )

    expect(Buffer.from(emailVerRow!.code_hash as Uint8Array)).toEqual(
      Buffer.from(expectedEmailHash)
    )
  })

  test("2FA email and phone verification return conflict if code is reissued mid-flight", async () => {
    app = await createTestApp({ ...everything, rateLimit: false })
    const { browser } = await createAccount(app, "email_code")
    await expectOk(browser.run("start_two_factor_registration"))
    expect(await verifyIdentity(app, browser, "email_code", "")).toBe("ok")
    await verifyTwoFactorRegistration(app, browser, "phone_code")

    // 1. Email code mid-flight reissue during sign-in 2FA.
    const emailVisitor = app.openBrowser()

    expect(await emailVisitor.run("sign_in", { emailAddress, password })).toBe(
      "two_factor_required"
    )

    await expectOk(emailVisitor.run("issue_two_factor_verification_email_code"))
    const firstEmailCode = app.lastCode("sendTwoFactorEmailCode")

    const emailRace = runBefore(
      (step) => "insert" in step && step.insert === "session",
      () => expectOk(emailVisitor.run("issue_two_factor_verification_email_code"))
    )

    expect(
      await emailVisitor.run("verify_two_factor_verification_email_code", {
        emailCode: firstEmailCode
      })
    ).toBe("conflict")

    vi.restoreAllMocks()
    expect(emailRace.hasRun()).toBe(true)
    expect(emailVisitor.cookies.has("__Host-session_token")).toBe(false)

    const secondEmailCode = app.lastCode("sendTwoFactorEmailCode")

    await expectOk(
      emailVisitor.run("verify_two_factor_verification_email_code", {
        emailCode: secondEmailCode
      })
    )

    // 2. Phone code mid-flight reissue during sign-in 2FA.
    const phoneVisitor = app.openBrowser()

    expect(await phoneVisitor.run("sign_in", { emailAddress, password })).toBe(
      "two_factor_required"
    )

    await expectOk(phoneVisitor.run("issue_two_factor_verification_phone_code"))
    const firstPhoneCode = app.lastCode("sendTwoFactorPhoneCode")

    const phoneRace = runBefore(
      (step) => "insert" in step && step.insert === "session",
      () => expectOk(phoneVisitor.run("issue_two_factor_verification_phone_code"))
    )

    expect(
      await phoneVisitor.run("verify_two_factor_verification_phone_code", {
        phoneCode: firstPhoneCode
      })
    ).toBe("conflict")

    vi.restoreAllMocks()
    expect(phoneRace.hasRun()).toBe(true)
    expect(phoneVisitor.cookies.has("__Host-session_token")).toBe(false)

    const secondPhoneCode = app.lastCode("sendTwoFactorPhoneCode")

    await expectOk(
      phoneVisitor.run("verify_two_factor_verification_phone_code", {
        phoneCode: secondPhoneCode
      })
    )

    // 3. Phone code mid-flight reissue during password reset 2FA.
    const resetBrowser = app.openBrowser()
    await expectOk(resetBrowser.run("start_password_reset", { emailAddress }))

    expect(
      await resetBrowser.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    ).toBe("two_factor_required")

    await expectOk(resetBrowser.run("issue_two_factor_verification_phone_code"))
    const firstResetPhoneCode = app.lastCode("sendTwoFactorPhoneCode")

    const resetRace = runBefore(
      (step) =>
        "insert" in step &&
        step.insert === "verification" &&
        step.values.action === "password_reset_two_factor",
      () => expectOk(resetBrowser.run("issue_two_factor_verification_phone_code"))
    )

    expect(
      await resetBrowser.run("verify_two_factor_verification_phone_code", {
        phoneCode: firstResetPhoneCode
      })
    ).toBe("conflict")

    vi.restoreAllMocks()
    expect(resetRace.hasRun()).toBe(true)

    const secondResetPhoneCode = app.lastCode("sendTwoFactorPhoneCode")

    await expectOk(
      resetBrowser.run("verify_two_factor_verification_phone_code", {
        phoneCode: secondResetPhoneCode
      })
    )
  })

  test("2FA registration email, phone, and TOTP return conflict if reissued mid-flight", async () => {
    app = await createTestApp({ ...everything, rateLimit: false })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)

    // 1. Registration email code mid-flight reissue.
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    await expectOk(browser.run("issue_two_factor_registration_email_code"))
    const firstEmailCode = app.lastCode("sendTwoFactorEmailCode")

    const emailRace = runBefore(
      (step) => "insert" in step && step.insert === "twoFactor",
      () => expectOk(browser.run("issue_two_factor_registration_email_code"))
    )

    expect(
      await browser.run("verify_two_factor_registration_email_code", {
        emailCode: firstEmailCode
      })
    ).toBe("conflict")

    vi.restoreAllMocks()
    expect(emailRace.hasRun()).toBe(true)
    expect(await getTwoFactorMethods(app, userId)).toEqual([])

    // 2. Registration phone code mid-flight reissue.
    await expectOk(browser.run("issue_two_factor_registration_phone_code"))
    const firstPhoneCode = app.lastCode("sendTwoFactorPhoneCode")

    const phoneRace = runBefore(
      (step) => "insert" in step && step.insert === "twoFactor",
      () => expectOk(browser.run("issue_two_factor_registration_phone_code"))
    )

    expect(
      await browser.run("verify_two_factor_registration_phone_code", {
        phoneCode: firstPhoneCode
      })
    ).toBe("conflict")

    vi.restoreAllMocks()
    expect(phoneRace.hasRun()).toBe(true)
    expect(await getTwoFactorMethods(app, userId)).toEqual([])

    // 3. Registration TOTP key mid-flight reissue.
    const firstTotpResult = await browser.sendAction("issue_two_factor_registration_totp_key")
    expect(firstTotpResult.ok).toBe(true)
    const firstTotpKey = firstTotpResult.ok ? firstTotpResult.values.totpKey : ""
    let secondTotpKey = ""

    const totpRace = runBefore(
      (step) => "insert" in step && step.insert === "twoFactor",
      async () => {
        const reissued = await browser.sendAction("issue_two_factor_registration_totp_key")
        expect(reissued.ok).toBe(true)
        secondTotpKey = reissued.ok ? reissued.values.totpKey : ""
      }
    )

    expect(
      await browser.run("verify_two_factor_registration_totp", {
        totp: getTOTP(firstTotpKey)
      })
    ).toBe("conflict")

    vi.restoreAllMocks()
    expect(totpRace.hasRun()).toBe(true)
    expect(secondTotpKey).not.toBe("")
    expect(await getTwoFactorMethods(app, userId)).toEqual([])

    // The newly reissued TOTP key completes registration cleanly.
    await expectOk(
      browser.run("verify_two_factor_registration_totp", {
        totp: getTOTP(secondTotpKey)
      })
    )

    expect(await getTwoFactorMethods(app, userId)).toEqual(["totp"])
  })
})

describe("the TOTP algorithm", () => {
  const other = { SHA1: "SHA256", SHA256: "SHA1" } as const

  // The same users, after a deploy with another default or another encryption key.
  async function redeploy(algorithm?: TOTPAlgorithm, encryptionKey?: string[]): Promise<TestApp> {
    return await createTestApp({
      ...everything,
      twoFactor: { methods, algorithm, encryptionKey },
      createDatabase: async () => app.database
    })
  }

  async function issueKey(browser: Browser) {
    const result = await browser.sendAction("issue_two_factor_registration_totp_key")

    if (!result.ok) {
      throw new Error(result.errorCode)
    }

    return result.values
  }

  async function startSignin(app: TestApp): Promise<Browser> {
    const visitor = app.openBrowser()
    await visitor.run("sign_in", { emailAddress, password })
    return visitor
  }

  test("is SHA1 by default, and has to be one that exists", async () => {
    app = await createTestApp(everything)
    const { browser } = await createUser(app)
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    expect((await issueKey(browser)).totpAlgorithm).toBe("SHA1")

    await expect(redeploy("SHA512" as TOTPAlgorithm)).rejects.toThrow(
      "password.twoFactor.totp.algorithm must be SHA1 or SHA256"
    )
  })

  describe.each(["SHA1", "SHA256"] as const)("%s", (algorithm) => {
    test("stays the one of the key, whatever the app uses later", async () => {
      app = await createTestApp({ ...everything, twoFactor: { methods, algorithm } })
      const { browser } = await createUser(app)
      await expectOk(browser.run("start_two_factor_registration"))
      await verifyIdentityWithEmailCode(app, browser)
      const { totpKey, totpAlgorithm, totpKeyURI } = await issueKey(browser)
      const { searchParams } = new URL(totpKeyURI)

      expect([totpAlgorithm, totpKey.length]).toEqual([algorithm, algorithm === "SHA1" ? 32 : 52])
      expect(searchParams.get("algorithm")).toBe(algorithm)
      expect(searchParams.get("secret")).toBe(totpKey)

      // During the setup.
      const later = await redeploy(other[algorithm])

      await expectOk(
        copyBrowser(later, browser).run("verify_two_factor_registration_totp", {
          totp: getTOTP(totpKey)
        })
      )

      // And afterwards, where a code still works once.
      advanceTime(minute)
      const visitor = await startSignin(later)
      const lateVisitor = await startSignin(later)
      expect(await verifySecondStep(later, visitor, "totp", totpKey)).toBe("ok")
      expect(await verifySecondStep(later, lateVisitor, "totp", totpKey)).toBe("incorrect_totp")
    })

    test("stays when the key is encrypted again", async () => {
      app = await createTestApp({ ...everything, twoFactor: { methods, algorithm } })
      const { totpKey } = await createAccount(app, "totp")
      const newKey = "another key with at least 32 characters"
      const rotating = await redeploy(other[algorithm], [newKey, totpEncryptionKey])

      expect(await verifySecondStep(rotating, await startSignin(rotating), "totp", totpKey)).toBe(
        "ok"
      )

      advanceTime(minute)
      const rotated = await redeploy(other[algorithm], [newKey])

      expect(await verifySecondStep(rotated, await startSignin(rotated), "totp", totpKey)).toBe(
        "ok"
      )
    })

    test("a replacement uses the current one, only once its first code works", async () => {
      app = await createTestApp({ ...everything, twoFactor: { methods, algorithm } })
      const { browser, totpKey, recoveryCodes } = await createAccount(app, "totp")
      const later = await redeploy(other[algorithm])
      const laterBrowser = copyBrowser(later, browser)
      await expectOk(laterBrowser.run("start_two_factor_registration"))
      await verifyIdentityWithRecoveryCode(laterBrowser, recoveryCodes[0]!)
      const replacement = await issueKey(laterBrowser)
      expect(replacement.totpAlgorithm).toBe(other[algorithm])

      // An authenticator app that ignores the algorithm shows another code.
      const key = decodeTOTPKey(replacement.totpKey)
      const wrongTOTP = generateHOTP({ algorithm, key }, Math.floor(Date.now() / 30_000), 6)

      expect(
        await laterBrowser.run("verify_two_factor_registration_totp", { totp: wrongTOTP })
      ).toBe("incorrect_totp")

      expect(await verifySecondStep(later, await startSignin(later), "totp", totpKey)).toBe("ok")

      await expectOk(
        laterBrowser.run("verify_two_factor_registration_totp", {
          totp: getTOTP(replacement.totpKey)
        })
      )

      advanceTime(minute)
      const visitor = await startSignin(later)
      expect(await verifySecondStep(later, visitor, "totp", totpKey)).toBe("incorrect_totp")
      expect(await verifySecondStep(later, visitor, "totp", replacement.totpKey)).toBe("ok")
    })
  })
})
