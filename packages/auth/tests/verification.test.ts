import { afterEach, describe, expect, test, vi } from "vitest"
import { AuthDatabase } from "../src/database"
import * as signup from "../src/signup"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  expectOk,
  hour,
  minute,
  newPassword,
  oauthURLs,
  password,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startApplicationAction,
  startOAuthIdentityVerification,
  type TestApp,
  verifyIdentityWithEmailCode,
  verifyIdentityWithPhoneCode
} from "./helpers/app"
import {
  type CreateTestDatabase,
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys
} from "./helpers/databases"
import { setTwoFactorMethods } from "./helpers/two_factor"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"
const newEmailAddress = "new@example.com"

let app: TestApp

afterEach(() => app.database.close())

test("an email signup without phone numbers doesn't look up a phone code", async () => {
  const validate = vi.spyOn(signup, "validateRequestSignupSessionToken")
  app = await createTestApp()
  const browser = app.openBrowser()
  await expectOk(browser.run("start_signup", { emailAddress }))

  const findOne = vi.spyOn(AuthDatabase.prototype, "findOne")
  const { signupSession } = await app.auth.validateRequestSignupSessionToken(browser.openPage())
  expect(signupSession.emailAddress).toBe(emailAddress)
  expect(findOne.mock.lastCall![1].include).not.toHaveProperty("phoneCode")

  const internal = await validate.mock.results[0]!.value

  expect(internal.signupSession).toMatchObject({
    phoneNumberVerificationCodeHash: null,
    phoneNumberVerificationCodeSalt: null,
    phoneNumberVerificationCodeCreatedAt: null
  })
})

test("a pending phone signup keeps its code while new phone signups are off", async () => {
  const validate = vi.spyOn(signup, "validateRequestSignupSessionToken")
  app = await createTestApp({ phoneNumber: true })
  const browser = app.openBrowser()
  await expectOk(browser.run("start_signup", { phoneNumber }))
  const { signupSession } = await app.auth.validateRequestSignupSessionToken(browser.openPage())
  expect(signupSession.phoneNumber).toBe(phoneNumber)
  const original = await validate.mock.results[0]!.value

  expect(original.signupSession).toMatchObject({
    phoneNumberVerificationCodeHash: expect.any(Uint8Array),
    phoneNumberVerificationCodeSalt: expect.any(Uint8Array),
    phoneNumberVerificationCodeCreatedAt: expect.any(Date)
  })

  const createDatabase = async () => app.database

  const disabled = await createTestApp({
    createDatabase,
    phoneNumber: true,
    methods: ["signinCode"],
    disabledMethods: ["password", "passkey"],
    signinCode: { emailAddress: true }
  })

  const pending = await disabled.auth.validateRequestSignupSessionToken(browser.openPage())
  expect(pending.signupSession).toEqual(signupSession)
  const internal = await validate.mock.results[1]!.value
  expect(internal.signupSession).toEqual(original.signupSession)

  const removed = await createTestApp({ createDatabase })

  await expect(removed.auth.validateRequestSignupSessionToken(browser.openPage())).rejects.toThrow(
    signup.InvalidSignupSessionTokenError
  )

  const resumed = disabled.openBrowser()
  browser.cookies.forEach((value, name) => resumed.cookies.set(name, value))

  await expectOk(
    resumed.run("verify_signup_phone_number_verification_code", {
      verificationCode: app.lastCode("sendSignupPhoneNumberVerificationCode")
    })
  )
})

test("a reset without two-step verification still looks up the user when setting the password", async () => {
  app = await createTestApp()
  await signUp(app, app.openBrowser())
  const visitor = app.openBrowser()
  await expectOk(visitor.run("start_password_reset", { emailAddress }))

  await expectOk(
    visitor.run("verify_password_reset_email_code", {
      emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
    })
  )

  const findOne = vi.spyOn(AuthDatabase.prototype, "findOne")

  const { passwordResetSession } = await app.auth.validateRequestPasswordResetToken(
    visitor.openPage()
  )

  expect(passwordResetSession.twoFactorVerified).toBe(false)
  expect(findOne.mock.lastCall![1].include).not.toHaveProperty("twoFactor")

  findOne.mockClear()
  await expectOk(visitor.run("set_password_reset_new_password", { newPassword }))
  const reset = findOne.mock.calls.find(([table]) => table === "verification")
  expect(Object.keys(reset![1].include!)).toEqual(["user"])
})

test("removing two-step verification hides the reset proof but keeps the identity check's password proof", async () => {
  app = await createTestApp({ twoFactor: { methods: ["email_code"] } })
  const browser = app.openBrowser()
  await signUp(app, browser)
  await setTwoFactorMethods(app, ["email_code"])
  await expectOk(browser.run("start_account_deletion"))
  const visitor = app.openBrowser()
  await expectOk(visitor.run("start_password_reset", { emailAddress }))

  async function proofs({ auth }: TestApp) {
    const { identityVerificationSession } =
      await auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

    const { passwordResetSession } = await auth.validateRequestPasswordResetToken(
      visitor.openPage()
    )

    return {
      password: identityVerificationSession.userPasswordVerified,
      secondStep: passwordResetSession.twoFactorVerified
    }
  }

  expect(await proofs(app)).toEqual({ password: false, secondStep: false })
  await expectOk(browser.run("verify_identity_verification_user_password", { password }))

  await expectOk(
    visitor.run("verify_password_reset_email_code", {
      emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
    })
  )

  expect(await proofs(app)).toEqual({ password: true, secondStep: true })

  const createDatabase = async () => app.database

  const disabled = await createTestApp({
    createDatabase,
    twoFactor: { methods: ["email_code"], enabled: false }
  })

  expect(await proofs(disabled)).toEqual({ password: true, secondStep: true })

  const passwordsOff = await createTestApp({
    createDatabase,
    methods: ["signinCode", "passkey"],
    disabledMethods: ["password"],
    twoFactor: { methods: ["email_code"] }
  })

  expect(await proofs(passwordsOff)).toEqual({ password: true, secondStep: true })

  await setTwoFactorMethods(app, [])
  const removed = await createTestApp({ createDatabase })
  expect(await proofs(removed)).toEqual({ password: true, secondStep: false })
})

const databases: Record<string, CreateTestDatabase> = {
  SQLite: createSQLiteDatabase,
  "SQLite without foreign keys": createSQLiteDatabaseWithoutForeignKeys,
  D1: createDrizzleD1Database,
  Postgres: createDrizzlePostgresDatabase
}

describe.each(Object.entries(databases))("on %s", (_, createDatabase) => {
  async function setup(options = {}): Promise<{ browser: Browser; userId: string }> {
    app = await createTestApp({
      methods: allMethodsWithOAuth,
      phoneNumber: true,
      username: true,
      applicationActions: ["export_data"],
      rateLimit: false,
      createDatabase,
      ...options
    })

    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    await expectOk(signInWithOAuth(app, app.openBrowser()))
    return { browser, userId }
  }

  const getActions = async (condition = "1 = 1") => {
    const rows = await app.database.query(
      `SELECT action FROM verification WHERE ${condition} ORDER BY action`
    )

    return rows.map(({ action }) => action)
  }

  test("an emailed and a texted code don't replace each other", async () => {
    const { browser } = await setup()
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("issue_identity_verification_email_code"))
    const emailCode = app.lastCode("sendIdentityVerificationEmailCode")
    await expectOk(browser.run("issue_identity_verification_phone_code"))
    await startOAuthIdentityVerification(browser)

    expect(await getActions()).toEqual([
      "account_deletion",
      "identity_verification",
      "identity_verification_email_code",
      "identity_verification_oauth",
      "identity_verification_phone_code"
    ])

    advanceTime(minute)
    await expectOk(browser.run("issue_identity_verification_phone_code"))
    expect(await app.database.count("verification")).toBe(5)
    await expectOk(browser.run("verify_identity_verification_email_code", { emailCode }))
    expect(await getActions()).toEqual(["account_deletion"])
    await expectOk(browser.run("confirm_account_deletion"))
    expect(await app.database.count("verification")).toBe(0)
  })

  test("a new code doesn't give the operation more time", async () => {
    const { browser } = await setup()
    await expectOk(browser.run("start_account_deletion"))
    advanceTime(50 * minute)
    await expectOk(browser.run("issue_identity_verification_email_code"))
    await expectOk(browser.run("issue_identity_verification_phone_code"))

    const rows = await app.database.query("SELECT DISTINCT expires_at FROM verification")
    expect(rows).toHaveLength(1)
    advanceTime(10 * minute)

    expect(
      await browser.run("verify_identity_verification_email_code", {
        emailCode: app.lastCode("sendIdentityVerificationEmailCode")
      })
    ).toMatch(/^invalid_/)

    await app.auth.cleanDatabase()
    expect(await app.database.count("verification")).toBe(0)
  })

  test("a phone number signup keeps its hour when the code is sent again", async () => {
    await setup()
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_signup", { phoneNumber: "+14155550199" }))
    expect(await getActions()).toEqual(["phone_number_signup", "phone_number_verification_code"])

    const getExpirations = () =>
      app.database.query("SELECT action, expires_at FROM verification ORDER BY action")

    const before = await getExpirations()
    const firstCode = app.lastCode("sendSignupPhoneNumberVerificationCode")
    advanceTime(11 * minute)
    await expectOk(visitor.run("send_signup_phone_number_verification_code"))
    expect(await getExpirations()).toEqual(before)
    expect(app.lastCode("sendSignupPhoneNumberVerificationCode")).not.toBe(firstCode)
    await expectOk(visitor.run("cancel_signup"))
    expect(await app.database.count("verification")).toBe(0)
  })

  test("operations end on their own, each after an hour", async () => {
    const { browser } = await setup()
    await expectOk(browser.run("start_email_address_update"))
    advanceTime(30 * minute)
    await expectOk(browser.run("start_account_deletion"))
    advanceTime(30 * minute)
    await app.auth.cleanDatabase()
    expect(await getActions()).toEqual(["account_deletion", "identity_verification"])
    await verifyIdentityWithEmailCode(app, browser)

    expect(await browser.run("cancel_email_address_update")).toBe(
      "invalid_email_address_update_session_token"
    )

    await expectOk(browser.run("confirm_account_deletion"))
    expect(await app.database.count("verification")).toBe(0)
  })

  test("the same operation can be unfinished on two devices", async () => {
    const { browser } = await setup()
    const phone = app.openBrowser()
    await expectOk(phone.run("sign_in", { emailAddress, password }))
    await expectOk(browser.run("start_email_address_update"))
    await expectOk(phone.run("start_email_address_update"))
    expect(await app.database.countOperations("email_address_update")).toBe(2)
    await verifyIdentityWithEmailCode(app, browser)

    const rows = await app.database.query(
      "SELECT identity_verified FROM verification WHERE action = 'email_address_update' ORDER BY identity_verified"
    )

    expect(rows.map(({ identity_verified }) => Number(identity_verified))).toEqual([0, 1])

    const newValue = { newEmailAddress }

    expect(await phone.run("set_email_address_update_new_email_address", newValue)).toBe(
      "identity_not_verified"
    )

    await expectOk(phone.run("sign_out"))
    expect(await getActions()).toEqual(["email_address_update"])
    await expectOk(browser.run("set_email_address_update_new_email_address", newValue))
  })

  test("an operation of the app can have the ID of anything", async () => {
    const { browser } = await setup()
    await expectOk(browser.run("start_account_deletion"))

    const [{ id }] = (await app.database.query(
      "SELECT id FROM verification WHERE action = 'account_deletion'"
    )) as [{ id: string }]

    const identityCookie = browser.cookies.get("__Host-identity_verification_session_token")!
    await startApplicationAction(app, browser, id)

    const applicationIdentityCookie = browser.cookies.get(
      "__Host-identity_verification_session_token"
    )!

    expect(await getActions(`target_id = '${id}'`)).toEqual([
      "application",
      "identity_verification"
    ])

    // Confirming one of them leaves the other alone.
    browser.cookies.set("__Host-identity_verification_session_token", applicationIdentityCookie)
    await verifyIdentityWithEmailCode(app, browser)
    expect(await getActions("identity_verified = TRUE")).toEqual(["application"])

    browser.cookies.set("__Host-identity_verification_session_token", identityCookie)
    await expectOk(browser.run("cancel_identity_verification"))
    expect(await getActions()).toEqual(["application"])

    await app.auth.completeApplicationAction(browser.submitPage(), {
      action: "export_data",
      operationId: id
    })

    expect(await app.database.count("verification")).toBe(0)
  })

  test("an update keeps the sign-ins and resets of the phone number", async () => {
    const { browser } = await setup()
    const visitor = app.openBrowser()
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("issue_identity_verification_email_code"))
    await expectOk(browser.run("issue_identity_verification_phone_code"))
    await expectOk(visitor.run("start_email_code_signin", { emailAddress }))
    await expectOk(visitor.run("start_phone_code_signin", { phoneNumber }))
    await expectOk(visitor.run("start_password_reset", { emailAddress }))
    await expectOk(app.openBrowser().run("start_password_reset", { phoneNumber }))

    await expectOk(browser.run("start_email_address_update"))
    await verifyIdentityWithPhoneCode(app, browser)

    await expectOk(browser.run("set_email_address_update_new_email_address", { newEmailAddress }))

    await expectOk(
      browser.run("verify_email_address_update_new_email_address_verification_code", {
        verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
      })
    )

    expect(await getActions()).toEqual(["phone_code_signin", "phone_number_password_reset"])
  })

  test("related rows end with the account", async () => {
    const { browser } = await setup()
    await registerPasskey(app, browser)
    await expectOk(browser.run("start_phone_number_update"))
    await verifyIdentityWithEmailCode(app, browser)

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: "+14155550198" })
    )

    await expectOk(
      browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs })
    )

    await startOAuthIdentityVerification(browser)
    await expectOk(browser.run("start_account_deletion"))
    await verifyIdentityWithEmailCode(app, browser)
    await expectOk(browser.run("confirm_account_deletion"))
    expect(await app.database.count("verification")).toBe(0)
  })

  test("the second step of a reset is separate from the first", async () => {
    const { userId } = await setup({
      twoFactor: { methods: ["email_code", "phone_code"] }
    })

    await setTwoFactorMethods(app, ["phone_code"])
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_password_reset", { emailAddress }))

    expect(
      await visitor.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    ).toBe("two_factor_required")

    expect(await getActions("identity_verified = TRUE")).toEqual(["password_reset"])
    await expectOk(visitor.run("issue_two_factor_verification_phone_code"))

    expect(await getActions()).toEqual([
      "password_reset",
      "two_factor_verification",
      "two_factor_verification_phone_code"
    ])

    await visitor.run("verify_two_factor_verification_phone_code", {
      phoneCode: app.lastCode("sendTwoFactorPhoneCode")
    })

    expect(await getActions("identity_verified = TRUE")).toEqual([
      "password_reset",
      "password_reset_two_factor"
    ])

    await expectOk(visitor.run("set_password_reset_new_password", { newPassword }))
    expect(await app.database.count("verification")).toBe(0)
    expect(await app.auth.getUserSessions(userId)).toHaveLength(3)
  })

  test("changing or removing a contact ends setting up two steps", async () => {
    const { browser } = await setup({ twoFactor: { methods: ["email_code", "phone_code"] } })

    const startRegistration = async () => {
      await expectOk(browser.run("start_two_factor_registration"))
      await verifyIdentityWithEmailCode(app, browser)
      await expectOk(browser.run("issue_two_factor_registration_email_code"))
      advanceTime(minute)
      await expectOk(browser.run("issue_two_factor_registration_phone_code"))
    }

    await startRegistration()
    const emailCode = app.lastCode("sendTwoFactorEmailCode")
    await expectOk(browser.run("start_email_address_update"))
    await verifyIdentityWithEmailCode(app, browser)

    await expectOk(browser.run("set_email_address_update_new_email_address", { newEmailAddress }))

    await expectOk(
      browser.run("verify_email_address_update_new_email_address_verification_code", {
        verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
      })
    )

    expect(await getActions()).toEqual([])

    expect(await browser.run("verify_two_factor_registration_email_code", { emailCode })).toBe(
      "invalid_two_factor_registration_session_token"
    )

    await startRegistration()
    const phoneCode = app.lastCode("sendTwoFactorPhoneCode")
    await expectOk(browser.run("start_phone_number_update"))
    await verifyIdentityWithEmailCode(app, browser)

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: null })
    )

    expect(await getActions()).toEqual([])

    expect(await browser.run("verify_two_factor_registration_phone_code", { phoneCode })).toBe(
      "invalid_two_factor_registration_session_token"
    )
  })

  test("a reset and its second step end together", async () => {
    await setup({ twoFactor: { methods: ["phone_code"] } })
    await setTwoFactorMethods(app, ["phone_code"])
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_password_reset", { emailAddress }))
    advanceTime(30 * minute)

    expect(
      await visitor.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    ).toBe("two_factor_required")

    await expectOk(visitor.run("issue_two_factor_verification_phone_code"))

    const rows = await app.database.query("SELECT DISTINCT expires_at FROM verification")
    expect(rows).toHaveLength(1)

    advanceTime(29 * minute)
    await app.auth.validateRequestPasswordResetToken(visitor.openPage())
    await app.auth.validateRequestTwoFactorVerificationSessionToken(visitor.openPage())

    advanceTime(2 * minute)

    await expect(app.auth.validateRequestPasswordResetToken(visitor.openPage())).rejects.toThrow(
      "invalid"
    )

    await expect(
      app.auth.validateRequestTwoFactorVerificationSessionToken(visitor.openPage())
    ).rejects.toThrow("invalid")

    expect(
      await visitor.run("verify_two_factor_verification_phone_code", {
        phoneCode: app.lastCode("sendTwoFactorPhoneCode")
      })
    ).toBe("invalid_two_factor_verification_session_token")

    expect(await app.database.count("verification")).toBe(3)
    await app.auth.cleanDatabase()
    expect(await app.database.count("verification")).toBe(0)
  })

  test("the second step of a sign-in has its own hour", async () => {
    await setup({ twoFactor: { methods: ["phone_code"] } })
    await setTwoFactorMethods(app, ["phone_code"])
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_password_reset", { emailAddress }))
    advanceTime(30 * minute)
    expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
    advanceTime(59 * minute)
    await app.auth.validateRequestTwoFactorVerificationSessionToken(visitor.openPage())
    advanceTime(minute)

    await expect(
      app.auth.validateRequestTwoFactorVerificationSessionToken(visitor.openPage())
    ).rejects.toThrow("invalid")
  })

  test("deleting many rows doesn't count them", async () => {
    const { browser } = await setup()
    const expiresAt = Math.floor(Date.now() / 1000) + 60 * 60

    const values = Array.from({ length: 500 }, (_, index) => [
      `('reset${index}', 'password_reset', NULL, 0, ${expiresAt})`,
      `('step${index}', 'password_reset_two_factor', 'reset${index}', 0, ${expiresAt})`
    ]).flat()

    await app.database.query(
      `INSERT INTO verification (id, action, target_id, created_at, expires_at) VALUES ${values.join(", ")}`
    )

    const transaction = vi.spyOn(AuthDatabase.prototype, "transaction")

    const getResults = async () =>
      (await Promise.all(transaction.mock.results.map(({ value }) => value))).flat()

    try {
      advanceTime(hour)
      await expectOk(browser.run("start_account_deletion"))
      await expectOk(browser.run("start_email_address_update"))
      transaction.mockClear()
      await app.auth.cleanDatabase()
      expect(transaction).toHaveBeenCalledTimes(1)
      expect(await getResults()).toStrictEqual([undefined, undefined])
      expect(await app.database.count("verification")).toBe(4)

      transaction.mockClear()
      await expectOk(browser.run("sign_out"))
      expect(transaction).toHaveBeenCalledTimes(1)
      // Only the session, not the user and the four verifications.
      expect(await getResults()).toStrictEqual([undefined, undefined, 1])
      expect(await app.database.count("verification")).toBe(0)
    } finally {
      transaction.mockRestore()
    }
  })
})
