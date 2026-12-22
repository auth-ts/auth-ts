import { afterEach, describe, expect, test } from "vitest"
import {
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  expectOk,
  generateRecoveryCodes,
  password,
  registerPasskey,
  signUp,
  type TestApp,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifyIdentityWithPhoneCode
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabaseWithoutForeignKeys
} from "./helpers/databases"
import { createPasskey } from "./helpers/passkey"

const databases = {
  "SQLite without foreign keys": createSQLiteDatabaseWithoutForeignKeys,
  "Cloudflare D1": createDrizzleD1Database,
  Postgres: createDrizzlePostgresDatabase
}

const senders = [
  { signinEmail: true, signinPhone: false, resetEmail: true, resetPhone: false },
  { signinEmail: false, signinPhone: true, resetEmail: false, resetPhone: true },
  { signinEmail: true, signinPhone: false, resetEmail: false, resetPhone: true },
  { signinEmail: false, signinPhone: true, resetEmail: true, resetPhone: false }
]

const emailAddress = "user@example.com"
const newEmailAddress = "new@example.com"
const phoneNumber = "+14155550123"
const newPhoneNumber = "+14155550199"
const username = "Davey"

const cases = Object.entries(databases).flatMap(([name, createDatabase], index) =>
  senders.map((channels) => ({
    name,
    createDatabase,
    channels,
    names: { plural: index === 1, camelCase: index === 2 },
    text: Object.entries(channels)
      .filter(([, on]) => on)
      .map(([channel]) => channel)
      .join(" and ")
  }))
)

let app: TestApp

afterEach(async () => {
  await app.database.close()
})

async function updateEmailAddress(browser: Browser, value: string | null): Promise<void> {
  await expectOk(browser.run("start_email_address_update"))
  await verifyIdentityWithPhoneCode(app, browser)

  await expectOk(
    browser.run("set_email_address_update_new_email_address", { newEmailAddress: value })
  )

  if (value !== null) {
    await expectOk(
      browser.run("verify_email_address_update_new_email_address_verification_code", {
        verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
      })
    )
  }
}

async function updatePhoneNumber(browser: Browser, value: string | null): Promise<void> {
  await expectOk(browser.run("start_phone_number_update"))
  await verifyIdentityWithEmailCode(app, browser)
  await expectOk(browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: value }))

  if (value !== null) {
    await expectOk(
      browser.run("verify_phone_number_update_new_phone_number_verification_code", {
        verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
      })
    )
  }
}

describe.each(cases)("$text codes on $name", ({ createDatabase, channels, names }) => {
  const signinTable = channels.signinEmail
    ? "email_code_signin_session"
    : "phone_code_signin_session"

  const options = {
    methods: allMethodsWithOAuth,
    phoneNumber: true,
    username: true,
    allowPasskeyOnly: true,
    rateLimit: false as const,
    createDatabase,
    names,
    leftOut: [
      ...(channels.signinEmail ? [] : (["sendSigninEmailCode"] as const)),
      ...(channels.signinPhone ? [] : (["sendSigninPhoneCode"] as const)),
      ...(channels.resetEmail ? [] : (["sendPasswordResetEmailCodeEmail"] as const)),
      ...(channels.resetPhone ? [] : (["sendPasswordResetPhoneCode"] as const))
    ]
  }

  async function startCodes(identifiers: {
    emailAddress: string
    phoneNumber: string
  }): Promise<void> {
    const browser = app.openBrowser()

    await expectOk(
      channels.signinEmail
        ? browser.run("start_email_code_signin", { emailAddress: identifiers.emailAddress })
        : browser.run("start_phone_code_signin", { phoneNumber: identifiers.phoneNumber })
    )

    await expectOk(
      browser.run(
        "start_password_reset",
        channels.resetEmail
          ? { emailAddress: identifiers.emailAddress }
          : { phoneNumber: identifiers.phoneNumber }
      )
    )
  }

  const countCodes = async () => [
    await app.database.count(signinTable),
    await app.database.count("password_reset_session")
  ]

  test("sign in, reset a password, and end with the address, number or account", async () => {
    app = await createTestApp(options)
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("set_username", { username }))
    await updatePhoneNumberWithPassword(browser)
    await startCodes({ emailAddress, phoneNumber })
    expect(await countCodes()).toEqual([1, 1])

    await updateEmailAddress(browser, newEmailAddress)
    const signinAfterEmail = channels.signinEmail ? 0 : 1
    expect(await countCodes()).toEqual([signinAfterEmail, channels.resetEmail ? 0 : 1])

    await updatePhoneNumber(browser, newPhoneNumber)
    expect(await countCodes()).toEqual([0, 0])

    const identifiers = { emailAddress: newEmailAddress, phoneNumber: newPhoneNumber }
    await signInAndReset(identifiers)
    const current = app.openBrowser()
    await expectOk(current.run("sign_in", { username, password: "another password" }))
    await startCodes(identifiers)
    await app.auth.cleanDatabase()
    expect(await countCodes()).toEqual([1, 1])

    // Turning a method off keeps its storage.
    await app.database.query("UPDATE password_reset_session SET created_at = 0")
    await app.database.query(`UPDATE ${signinTable} SET created_at = 0`)

    const paused = await createTestApp({
      ...options,
      methods: ["oauth"],
      disabledMethods: ["password", "signinCode", "passkey"],
      createDatabase: async () => app.database
    })

    await paused.auth.cleanDatabase()
    expect(await countCodes()).toEqual([0, 0])
    expect(paused.logs.filter(({ type }) => type.includes("error"))).toEqual([])

    await startCodes(identifiers)
    await expectOk(current.run("start_account_deletion"))
    await verifyIdentityWithEmailCode(app, current)
    await expectOk(current.run("confirm_account_deletion"))
    expect(await countCodes()).toEqual([0, 0])
    expect(await app.database.count("user")).toBe(0)
  })

  test("end when they are removed or only passkeys are allowed", async () => {
    app = await createTestApp(options)
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("set_username", { username }))
    await updatePhoneNumberWithPassword(browser)
    await startCodes({ emailAddress, phoneNumber })

    if (channels.signinEmail) {
      await updatePhoneNumber(browser, null)
      expect(await countCodes()).toEqual([1, channels.resetPhone ? 0 : 1])
    } else {
      await updateEmailAddress(browser, null)
      expect(await countCodes()).toEqual([1, channels.resetEmail ? 0 : 1])
    }

    const passkey = createPasskey()
    const other = app.openBrowser()
    const identifiers = { emailAddress: "other@example.com", phoneNumber: newPhoneNumber }
    const otherUserId = await signUp(app, other, { emailAddress: identifiers.emailAddress })

    await app.database.query(
      `UPDATE user SET phone_number = '${newPhoneNumber}' WHERE id = '${otherUserId}'`
    )

    await registerPasskey(app, other, passkey)
    await generateRecoveryCodes(app, other, passkey)
    const before = await countCodes()
    await startCodes(identifiers)
    await updatePasskeyOnly(app, other, passkey, true)
    expect(await countCodes()).toEqual(before)
  })

  async function updatePhoneNumberWithPassword(browser: Browser): Promise<void> {
    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(browser.run("verify_phone_number_update_user_password", { password }))

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: phoneNumber })
    )

    await expectOk(
      browser.run("verify_phone_number_update_new_phone_number_verification_code", {
        verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
      })
    )
  }

  async function signInAndReset(identifiers: {
    emailAddress: string
    phoneNumber: string
  }): Promise<void> {
    const browser = app.openBrowser()

    if (channels.signinEmail) {
      const { emailAddress } = identifiers
      await expectOk(browser.run("start_email_code_signin", { emailAddress }))
      const emailCode = app.lastCode("sendSigninEmailCode")
      await expectOk(browser.run("verify_email_code_signin_email_code", { emailCode }))
    } else {
      const { phoneNumber } = identifiers
      await expectOk(browser.run("start_phone_code_signin", { phoneNumber }))
      const phoneCode = app.lastCode("sendSigninPhoneCode")
      await expectOk(browser.run("verify_phone_code_signin_phone_code", { phoneCode }))
    }

    const resetBrowser = app.openBrowser()
    await expectOk(resetBrowser.run("start_password_reset", { username }))

    if (channels.resetEmail) {
      const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")
      await expectOk(resetBrowser.run("verify_password_reset_email_code", { emailCode }))
    } else {
      const phoneCode = app.lastCode("sendPasswordResetPhoneCode")
      await expectOk(resetBrowser.run("verify_password_reset_phone_code", { phoneCode }))
    }

    await expectOk(
      resetBrowser.run("set_password_reset_new_password", { newPassword: "another password" })
    )
  }
})
