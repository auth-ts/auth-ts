import { describe, expect, test } from "vitest"
import { InvalidPhoneCodeSigninSessionTokenError } from "../src/index"
import {
  advanceTime,
  type Browser,
  createPasskeyRegistrationCredential,
  createSignupPasskeyCredential,
  createTestApp,
  expectOk,
  getUserId,
  hour,
  minute,
  newPassword,
  password,
  registerPasskey,
  signInWithOAuth,
  signIdentityVerification,
  signUp,
  type TestApp,
  type TestAppOptions,
  verifyIdentityWithEmailCode,
  verifyIdentityWithPhoneCode,
  verifySignupPhoneNumber
} from "./helpers/app"
import { createDrizzlePostgresDatabase, createSQLiteDatabase } from "./helpers/databases"
import { createPasskey } from "./helpers/passkey"

const phoneNumber = "+14155550123"
const newPhoneNumber = "+14155550199"
const emailAddress = "user@example.com"
const second = 1000

async function createPhoneApp(options: TestAppOptions = {}): Promise<TestApp> {
  return await createTestApp({ emailAddress: false, phoneNumber: true, ...options })
}

async function signUpWithPhoneNumber(
  app: TestApp,
  browser: Browser,
  number = phoneNumber
): Promise<string> {
  await verifySignupPhoneNumber(app, browser, number)
  await expectOk(browser.run("set_signup_password", { password }))
  return await getUserId(app, browser)
}

async function addPhoneNumber(app: TestApp, browser: Browser, number = phoneNumber): Promise<void> {
  await expectOk(browser.run("start_phone_number_update"))
  await expectOk(browser.run("verify_phone_number_update_user_password", { password }))

  await expectOk(
    browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: number })
  )

  await expectOk(
    browser.run("verify_phone_number_update_new_phone_number_verification_code", {
      verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
    })
  )
}

describe.each([
  ["SQLite", createSQLiteDatabase],
  ["Postgres", createDrizzlePostgresDatabase]
])("without email addresses, on %s", (_, createDatabase) => {
  test("signs up and in with a code", async () => {
    const app = await createPhoneApp({ methods: ["signinCode"], createDatabase })
    const browser = app.openBrowser()
    await expectOk(browser.run("start_signup", { phoneNumber }))

    expect(app.texts).toEqual([
      {
        type: "sendSignupPhoneNumberVerificationCode",
        phoneNumber,
        value: expect.stringMatching(/^\d{6}$/)
      }
    ])

    expect(await browser.run("complete_signup_without_passkey_registration")).toBe(
      "phone_number_not_verified"
    )

    expect(
      await browser.run("verify_signup_phone_number_verification_code", { verificationCode: "x" })
    ).toBe("incorrect_verification_code")

    await expectOk(
      browser.run("verify_signup_phone_number_verification_code", {
        verificationCode: app.lastCode("sendSignupPhoneNumberVerificationCode")
      })
    )

    await expectOk(browser.run("complete_signup_without_passkey_registration"))
    const userId = await getUserId(app, browser)
    expect(await app.auth.getUser(userId)).toMatchObject({ emailAddress: null, phoneNumber })
    expect(await browser.run("start_signup", { phoneNumber })).toBe("phone_number_already_used")

    advanceTime(minute)
    const otherBrowser = app.openBrowser()

    expect(await otherBrowser.run("start_phone_code_signin", { phoneNumber: newPhoneNumber })).toBe(
      "user_not_found"
    )

    await expectOk(otherBrowser.run("start_phone_code_signin", { phoneNumber }))

    expect(app.texts.at(-1)).toEqual({
      type: "sendSigninPhoneCode",
      phoneNumber,
      value: expect.stringMatching(/^\d{6}$/)
    })

    const { phoneCodeSigninSession } = await app.auth.validateRequestPhoneCodeSigninSessionToken(
      otherBrowser.openPage()
    )

    expect(await app.auth.getPhoneCodeSigninSessionUserPhoneNumber(phoneCodeSigninSession.id)).toBe(
      phoneNumber
    )

    expect(await otherBrowser.run("verify_phone_code_signin_phone_code", { phoneCode: "x" })).toBe(
      "incorrect_phone_code"
    )

    await expectOk(
      otherBrowser.run("verify_phone_code_signin_phone_code", {
        phoneCode: app.lastCode("sendSigninPhoneCode")
      })
    )

    expect(await getUserId(app, otherBrowser)).toBe(userId)
    expect([...otherBrowser.cookies.keys()]).toEqual(["__Host-auth_session_token"])
    expect(app.emails).toEqual([])
    expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])
  })

  test("signs in with a password and resets it", async () => {
    const app = await createPhoneApp({ methods: ["password"], createDatabase })
    const userId = await signUpWithPhoneNumber(app, app.openBrowser())
    const browser = app.openBrowser()

    expect(await browser.run("sign_in", { phoneNumber, password: "wrong password" })).toBe(
      "incorrect_password"
    )

    await expectOk(browser.run("sign_in", { phoneNumber, password }))
    expect(await getUserId(app, browser)).toBe(userId)

    advanceTime(minute)
    await expectOk(browser.run("start_password_reset", { phoneNumber }))

    const { passwordResetSession } = await app.auth.validateRequestPasswordResetToken(
      browser.openPage()
    )

    expect(await app.auth.getPasswordResetUserPhoneNumber(passwordResetSession.id)).toBe(
      phoneNumber
    )

    expect(await browser.run("verify_password_reset_phone_code", { phoneCode: "x" })).toBe(
      "incorrect_phone_code"
    )

    await expectOk(
      browser.run("verify_password_reset_phone_code", {
        phoneCode: app.lastCode("sendPasswordResetPhoneCode")
      })
    )

    await expectOk(browser.run("set_password_reset_new_password", { newPassword }))
    expect(await browser.run("sign_in", { phoneNumber, password })).toBe("incorrect_password")
    await expectOk(browser.run("sign_in", { phoneNumber, password: newPassword }))
    expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])
  })

  test("signs up with a passkey", async () => {
    const app = await createPhoneApp({ methods: ["passkey", "signinCode"], createDatabase })
    const browser = app.openBrowser()
    const passkey = createPasskey()
    await verifySignupPhoneNumber(app, browser, phoneNumber)

    await expectOk(
      browser.run(
        "set_signup_passkey_webauthn_credential",
        await createSignupPasskeyCredential(app, browser, passkey)
      )
    )

    await expectOk(browser.run("set_signup_passkey_name", { passkeyName: "My passkey" }))
    const userId = await getUserId(app, browser)
    expect(await app.auth.getUserPasskeyCount(userId)).toBe(1)

    await expectOk(browser.run("start_account_deletion"))

    await expectOk(
      browser.run(
        "verify_identity_verification_passkey_webauthn_signature",
        await signIdentityVerification(app, browser, passkey)
      )
    )
  })

  test("changes the phone number and deletes the account", async () => {
    const app = await createPhoneApp({ createDatabase })
    const browser = app.openBrowser()
    const userId = await signUpWithPhoneNumber(app, browser)
    const action = "set_phone_number_update_new_phone_number"
    const verify = "verify_phone_number_update_new_phone_number_verification_code"

    await expectOk(browser.run("start_phone_number_update"))
    expect(await browser.run(action, { newPhoneNumber })).toBe("identity_not_verified")
    await verifyIdentityWithPhoneCode(app, browser)
    expect(await browser.run(verify, { verificationCode: "x" })).toBe("new_phone_number_not_set")
    expect(await browser.run(action, { newPhoneNumber: "4155550199" })).toBe("invalid_phone_number")

    expect(await browser.run(action, { newPhoneNumber: phoneNumber })).toBe(
      "phone_number_already_used"
    )

    await expectOk(browser.run(action, { newPhoneNumber }))
    expect(app.texts.at(-1)!.phoneNumber).toBe(newPhoneNumber)

    expect(await browser.run(action, { newPhoneNumber })).toBe("new_phone_number_already_set")
    expect(await browser.run(verify, { verificationCode: "x" })).toBe("incorrect_verification_code")

    await expectOk(
      browser.run(verify, {
        verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
      })
    )

    expect((await app.auth.getUser(userId)).phoneNumber).toBe(newPhoneNumber)
    expect([...browser.cookies.keys()]).toEqual(["__Host-auth_session_token"])
    expect(await app.database.countOperations("phone_number_update")).toBe(0)

    advanceTime(minute)

    await expectOk(
      app.openBrowser().run("start_phone_code_signin", { phoneNumber: newPhoneNumber })
    )

    await expectOk(browser.run("start_account_deletion"))
    await verifyIdentityWithPhoneCode(app, browser)
    await expectOk(browser.run("confirm_account_deletion"))

    for (const table of await app.database.tables()) {
      if (table !== "rate_limit" && table !== "verification") {
        expect(await app.database.count(table), table).toBe(0)
      }
    }

    expect(
      await app.database.query("SELECT id FROM verification WHERE user_id IS NOT NULL")
    ).toEqual([])

    expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])
  })
})

test.each([
  "4155550123",
  "+1 415 555 0123",
  "+1(415)5550123",
  "+04155550123",
  "+141555",
  "+1415555012345678",
  "+1415555012a",
  ` ${phoneNumber}`,
  `${phoneNumber}\n`,
  ""
])("refuses %j as a phone number", async (value) => {
  const app = await createPhoneApp()
  const browser = app.openBrowser()
  const values = { phoneNumber: value }
  expect(await browser.run("start_signup", values)).toBe("invalid_phone_number")
  expect(await browser.run("sign_in", { ...values, password })).toBe("invalid_phone_number")
  expect(await browser.run("start_phone_code_signin", values)).toBe("invalid_phone_number")
  expect(await browser.run("start_password_reset", values)).toBe("invalid_phone_number")
})

test("takes an email address or a phone number, not both", async () => {
  const app = await createTestApp({ phoneNumber: true })
  const browser = app.openBrowser()

  for (const action of ["start_signup", "sign_in", "start_password_reset"] as const) {
    for (const values of [{}, { emailAddress, phoneNumber }, { phoneNumber: 1 }]) {
      await expect(browser.run(action, { password, ...values } as any)).rejects.toThrow("400")
    }
  }
})

describe("an account with an email address and a phone number", () => {
  test("signs in with either", async () => {
    const app = await createTestApp({ phoneNumber: true })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await addPhoneNumber(app, browser)
    expect(await app.auth.getUser(userId)).toMatchObject({ emailAddress, phoneNumber })
    advanceTime(minute)

    const otherBrowser = app.openBrowser()
    await expectOk(otherBrowser.run("sign_in", { phoneNumber, password }))
    expect(app.emails.at(-1)).toEqual({ type: "sendSignedInNotificationEmail", emailAddress })
    await expectOk(otherBrowser.run("sign_in", { emailAddress, password }))
    expect(await getUserId(app, otherBrowser)).toBe(userId)

    await expectOk(otherBrowser.run("start_password_reset", { phoneNumber }))

    await expectOk(
      otherBrowser.run("verify_password_reset_phone_code", {
        phoneCode: app.lastCode("sendPasswordResetPhoneCode")
      })
    )

    await expectOk(otherBrowser.run("set_password_reset_new_password", { newPassword }))
    expect(app.emails.at(-1)).toEqual({ type: "sendPasswordUpdatedEmail", emailAddress })
  })

  test("can start with the phone number", async () => {
    const app = await createTestApp({ phoneNumber: true })
    const browser = app.openBrowser()
    const userId = await signUpWithPhoneNumber(app, browser)
    await expectOk(browser.run("start_email_address_update"))

    expect(await browser.run("issue_identity_verification_email_code")).toBe(
      "email_address_not_set"
    )

    await verifyIdentityWithPhoneCode(app, browser)

    await expectOk(
      browser.run("set_email_address_update_new_email_address", { newEmailAddress: emailAddress })
    )

    await expectOk(
      browser.run("verify_email_address_update_new_email_address_verification_code", {
        verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
      })
    )

    expect(await app.auth.getUser(userId)).toMatchObject({ emailAddress, phoneNumber })
  })

  test("can't take a phone number from someone else", async () => {
    const app = await createTestApp({ phoneNumber: true })
    await signUpWithPhoneNumber(app, app.openBrowser())
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("start_phone_number_update"))

    expect(await browser.run("issue_identity_verification_phone_code")).toBe("phone_number_not_set")

    await verifyIdentityWithEmailCode(app, browser)

    expect(
      await browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: phoneNumber })
    ).toBe("phone_number_already_used")
  })

  test("a code only works where it was sent", async () => {
    const app = await createTestApp({ phoneNumber: true })
    const browser = app.openBrowser()
    await signUp(app, browser)
    await addPhoneNumber(app, browser)
    advanceTime(minute)

    await expectOk(browser.run("start_password_reset", { phoneNumber }))

    expect(await browser.run("verify_password_reset_email_code", { emailCode: "AAAAAAAA" })).toBe(
      "email_code_not_issued"
    )

    await expectOk(browser.run("start_password_reset", { emailAddress }))

    expect(await browser.run("verify_password_reset_phone_code", { phoneCode: "000000" })).toBe(
      "phone_code_not_issued"
    )

    await expectOk(browser.run("start_signup", { emailAddress: "other@example.com" }))

    expect(await browser.run("send_signup_phone_number_verification_code")).toBe(
      "phone_number_not_set"
    )

    await expectOk(browser.run("start_signup", { phoneNumber: newPhoneNumber }))

    expect(await browser.run("send_signup_email_address_verification_code")).toBe(
      "email_address_not_set"
    )

    expect(
      await browser.run("verify_signup_email_address_verification_code", { verificationCode: "" })
    ).toBe("email_address_not_set")
  })

  test("changing one keeps the sign-in codes sent to the other", async () => {
    const app = await createTestApp({ phoneNumber: true })
    const browser = app.openBrowser()
    await signUp(app, browser)
    await addPhoneNumber(app, browser)
    advanceTime(minute)

    const phoneBrowser = app.openBrowser()
    await expectOk(phoneBrowser.run("start_phone_code_signin", { phoneNumber }))
    advanceTime(minute)
    await expectOk(phoneBrowser.run("start_password_reset", { phoneNumber }))
    const emailBrowser = app.openBrowser()
    await expectOk(emailBrowser.run("start_email_code_signin", { emailAddress }))
    await expectOk(emailBrowser.run("start_password_reset", { emailAddress }))
    const identityBrowser = app.openBrowser()
    await expectOk(identityBrowser.run("sign_in", { phoneNumber, password }))
    await expectOk(identityBrowser.run("start_account_deletion"))
    await expectOk(identityBrowser.run("issue_identity_verification_phone_code"))

    await addPhoneNumber(app, browser, newPhoneNumber)

    await expect(
      app.auth.validateRequestPhoneCodeSigninSessionToken(phoneBrowser.openPage())
    ).rejects.toThrow(InvalidPhoneCodeSigninSessionTokenError)

    expect(
      await phoneBrowser.run("verify_password_reset_phone_code", {
        phoneCode: app.lastCode("sendPasswordResetPhoneCode")
      })
    ).toBe("invalid_password_reset_session_token")

    expect(
      await identityBrowser.run("verify_identity_verification_phone_code", {
        phoneCode: app.lastCode("sendIdentityVerificationPhoneCode")
      })
    ).toBe("invalid_identity_verification_session_token")

    await expectOk(
      emailBrowser.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    )

    await expectOk(
      emailBrowser.run("verify_email_code_signin_email_code", {
        emailCode: app.lastCode("sendSigninEmailCode")
      })
    )
  })

  test("changing the email address keeps the codes sent by text", async () => {
    const app = await createTestApp({ phoneNumber: true })
    const browser = app.openBrowser()
    await signUp(app, browser)
    await addPhoneNumber(app, browser)
    advanceTime(minute)

    const phoneBrowser = app.openBrowser()
    await expectOk(phoneBrowser.run("start_password_reset", { phoneNumber }))
    await expectOk(browser.run("start_email_address_update"))
    await expectOk(browser.run("verify_email_address_update_user_password", { password }))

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

    await expectOk(
      phoneBrowser.run("verify_password_reset_phone_code", {
        phoneCode: app.lastCode("sendPasswordResetPhoneCode")
      })
    )
  })
})

describe("codes last 10 minutes", () => {
  test("to sign up, and sending one again doesn't make it last longer", async () => {
    advanceTime(0)
    const app = await createPhoneApp()
    const browser = app.openBrowser()
    const verify = "verify_signup_phone_number_verification_code"
    await expectOk(browser.run("start_signup", { phoneNumber }))
    const [text] = app.texts
    advanceTime(9 * minute)
    await expectOk(browser.run("send_signup_phone_number_verification_code"))
    expect(app.texts[1]!.value).not.toBe(text!.value)

    advanceTime(10 * minute)

    expect(await browser.run(verify, { verificationCode: app.texts[1]!.value })).toBe(
      "incorrect_verification_code"
    )

    await expectOk(browser.run("send_signup_phone_number_verification_code"))
    expect(app.texts).toHaveLength(3)

    await expectOk(
      browser.run(verify, {
        verificationCode: app.lastCode("sendSignupPhoneNumberVerificationCode")
      })
    )
  })

  test("to change a phone number", async () => {
    advanceTime(0)
    const app = await createPhoneApp()
    const browser = app.openBrowser()
    const verify = "verify_phone_number_update_new_phone_number_verification_code"
    const resend = "send_phone_number_update_new_phone_number_verification_code"
    const type = "sendPhoneNumberUpdateNewPhoneNumberVerificationCode"
    await signUpWithPhoneNumber(app, browser)
    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(browser.run("verify_phone_number_update_user_password", { password }))
    await expectOk(browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber }))
    advanceTime(9 * minute)
    await expectOk(browser.run(resend))
    const verificationCode = app.lastCode(type)
    advanceTime(10 * minute)
    expect(await browser.run(verify, { verificationCode })).toBe("incorrect_verification_code")
    await expectOk(browser.run(resend))
    await expectOk(browser.run(verify, { verificationCode: app.lastCode(type) }))
  })

  test("to sign in, reset a password and confirm it's you", async () => {
    advanceTime(0)
    const app = await createPhoneApp()
    const browser = app.openBrowser()
    await signUpWithPhoneNumber(app, browser)
    advanceTime(minute)
    await expectOk(browser.run("start_phone_code_signin", { phoneNumber }))
    advanceTime(minute)
    await expectOk(browser.run("start_password_reset", { phoneNumber }))
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("issue_identity_verification_phone_code"))
    advanceTime(10 * minute)

    expect(
      await browser.run("verify_phone_code_signin_phone_code", {
        phoneCode: app.lastCode("sendSigninPhoneCode")
      })
    ).toBe("incorrect_phone_code")

    expect(
      await browser.run("verify_password_reset_phone_code", {
        phoneCode: app.lastCode("sendPasswordResetPhoneCode")
      })
    ).toBe("incorrect_phone_code")

    expect(
      await browser.run("verify_identity_verification_phone_code", {
        phoneCode: app.lastCode("sendIdentityVerificationPhoneCode")
      })
    ).toBe("incorrect_phone_code")

    await verifyIdentityWithPhoneCode(app, browser)
  })

  test("a sign-up still lasts an hour", async () => {
    advanceTime(0)
    const app = await createPhoneApp()
    const browser = app.openBrowser()
    await verifySignupPhoneNumber(app, browser, phoneNumber)
    advanceTime(hour - second)
    await expectOk(browser.run("set_signup_password", { password }))
  })
})

test("a code to confirm it's you can be revoked", async () => {
  const app = await createPhoneApp()
  const browser = app.openBrowser()
  await signUpWithPhoneNumber(app, browser)
  await expectOk(browser.run("start_account_deletion"))
  const revoke = "revoke_identity_verification_phone_code"
  expect(await browser.run(revoke)).toBe("phone_code_not_issued")
  await expectOk(browser.run("issue_identity_verification_phone_code"))
  await expectOk(browser.run(revoke))

  expect(
    await browser.run("verify_identity_verification_phone_code", {
      phoneCode: app.lastCode("sendIdentityVerificationPhoneCode")
    })
  ).toBe("phone_code_not_issued")
})

test("cancelling an identity check cancels the phone number change", async () => {
  const app = await createPhoneApp()
  const browser = app.openBrowser()
  await signUpWithPhoneNumber(app, browser)
  await expectOk(browser.run("start_phone_number_update"))

  expect(await browser.sendAction("cancel_identity_verification")).toMatchObject({
    values: { cancelledAction: "phone_number_update" }
  })

  expect([...browser.cookies.keys()]).toEqual(["__Host-auth_session_token"])
  expect(await app.database.countOperations("phone_number_update")).toBe(0)
})

describe.each(["database", "memory"] as const)("limits texts (%s)", (rateLimit) => {
  test("30 seconds apart for each phone number, whatever they are for", async () => {
    advanceTime(0)
    const app = await createPhoneApp({ rateLimit })
    const browser = app.openBrowser()
    await signUpWithPhoneNumber(app, browser)
    const start = () => app.openBrowser().run("start_phone_code_signin", { phoneNumber })
    expect(await start()).toBe("rate_limited")
    advanceTime(29 * second)
    expect(await start()).toBe("rate_limited")
    advanceTime(second)
    expect(await start()).toBe("ok")
    expect(await browser.run("start_password_reset", { phoneNumber })).toBe("rate_limited")

    expect(await app.openBrowser().run("start_signup", { phoneNumber: newPhoneNumber })).toBe("ok")

    // Someone who is signed in can't be held up by someone who isn't.
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("issue_identity_verification_phone_code"))
    expect(await browser.run("issue_identity_verification_phone_code")).toBe("rate_limited")
    expect(app.texts).toHaveLength(4)
  })

  test("3 for a phone number without an account, until there were none for an hour", async () => {
    advanceTime(0)
    const app = await createPhoneApp({ rateLimit })
    const start = () => app.openBrowser().run("start_signup", { phoneNumber })

    for (let index = 0; index < 3; index++) {
      await expectOk(start())
      advanceTime(30 * second)
    }

    expect(await start()).toBe("rate_limited")
    advanceTime(hour - minute)
    expect(await start()).toBe("rate_limited")
    advanceTime(30 * second)

    for (let index = 0; index < 3; index++) {
      await expectOk(start())
      advanceTime(30 * second)
    }

    expect(await start()).toBe("rate_limited")
  })

  test("6 for each IP address, until there were none for 45 minutes", async () => {
    advanceTime(0)
    const app = await createPhoneApp({ rateLimit })
    const browser = app.openBrowser({ headers: { "X-Real-IP": "203.0.113.1" } })

    const start = (index: number) =>
      browser.run("start_signup", { phoneNumber: `+1415555020${index}` })

    for (let index = 0; index < 6; index++) {
      expect(await start(index)).toBe("ok")
    }

    expect(await start(6)).toBe("rate_limited")

    expect(
      await app
        .openBrowser({ headers: { "X-Real-IP": "203.0.113.2" } })
        .run("start_signup", { phoneNumber: "+14155550206" })
    ).toBe("ok")

    advanceTime(45 * minute - second)
    expect(await start(7)).toBe("rate_limited")
    advanceTime(second)

    for (let index = 0; index < 6; index++) {
      expect(await start(index)).toBe("ok")
    }

    expect(await start(7)).toBe("rate_limited")
  })

  test("6 for each IPv6 network", async () => {
    const app = await createPhoneApp({ rateLimit })

    const start = (index: number, clientIPAddress: string) =>
      app
        .openBrowser({ headers: { "X-Real-IP": clientIPAddress } })
        .run("start_signup", { phoneNumber: `+1415555020${index}` })

    for (let index = 0; index < 6; index++) {
      expect(await start(index, `2001:db8:1:2::${index}`)).toBe("ok")
    }

    expect(await start(6, "2001:db8:1:2:3:4:5:6")).toBe("rate_limited")
    expect(await start(6, "2001:db8:1:3::1")).toBe("ok")
  })

  test("30 seconds apart, even after a longer wait", async () => {
    advanceTime(0)
    const app = await createPhoneApp({ rateLimit })
    await signUpWithPhoneNumber(app, app.openBrowser())
    const start = () => app.openBrowser().run("start_phone_code_signin", { phoneNumber })
    advanceTime(59 * second)
    expect(await start()).toBe("ok")
    advanceTime(second)
    expect(await start()).toBe("rate_limited")
    advanceTime(28 * second)
    expect(await start()).toBe("rate_limited")
    advanceTime(second)
    expect(await start()).toBe("ok")
    expect(app.texts).toHaveLength(3)
  })

  test("without counting refused texts for the IP address", async () => {
    advanceTime(0)
    const app = await createPhoneApp({ rateLimit })
    const browser = app.openBrowser({ headers: { "X-Real-IP": "203.0.113.1" } })

    const start = (index: number) =>
      browser.run("start_signup", { phoneNumber: `+1415555020${index}` })

    for (let index = 0; index < 6; index++) {
      expect(await start(index)).toBe("ok")
      expect(await start(index)).toBe("rate_limited")
    }

    expect(await start(6)).toBe("rate_limited")
    expect(app.texts).toHaveLength(6)

    // The blocked IP address didn't use up the number's own limit.
    expect(
      await app
        .openBrowser({ headers: { "X-Real-IP": "203.0.113.2" } })
        .run("start_signup", { phoneNumber: "+14155550206" })
    ).toBe("ok")
  })

  test("without counting an identity check before there is a phone number", async () => {
    advanceTime(0)
    const app = await createTestApp({ phoneNumber: true, rateLimit })
    const browser = app.openBrowser()
    const issue = () => browser.run("issue_identity_verification_phone_code")
    await signUp(app, browser)
    await expectOk(browser.run("start_account_deletion"))
    expect(await issue()).toBe("phone_number_not_set")
    await addPhoneNumber(app, browser)
    await expectOk(browser.run("start_account_deletion"))
    expect(await issue()).toBe("ok")
  })

  test("3 attempts at a code, even if it is sent again", async () => {
    advanceTime(0)
    const app = await createPhoneApp({ rateLimit })
    const browser = app.openBrowser()
    const verify = "verify_signup_phone_number_verification_code"
    await expectOk(browser.run("start_signup", { phoneNumber }))

    for (let index = 0; index < 3; index++) {
      expect(await browser.run(verify, { verificationCode: "x" })).toBe(
        "incorrect_verification_code"
      )
    }

    advanceTime(30 * second)
    await expectOk(browser.run("send_signup_phone_number_verification_code"))
    const verificationCode = app.lastCode("sendSignupPhoneNumberVerificationCode")
    expect(await browser.run(verify, { verificationCode })).toBe("rate_limited")
    advanceTime(hour - 31 * second)
    expect(await browser.run(verify, { verificationCode })).toBe("rate_limited")
    advanceTime(second)

    const nextBrowser = app.openBrowser()
    await expectOk(nextBrowser.run("start_signup", { phoneNumber }))

    expect(
      await nextBrowser.run(verify, {
        verificationCode: app.lastCode("sendSignupPhoneNumberVerificationCode")
      })
    ).toBe("ok")
  })
})

test("your own rateLimit function gets the IP address first, once", async () => {
  const blocked = new Set<string>()
  const keys: string[] = []

  const app = await createPhoneApp({
    rateLimit: (key) => {
      keys.push(key)
      return !blocked.has(key)
    }
  })

  const browser = app.openBrowser({ headers: { "X-Real-IP": "203.0.113.1" } })
  const clientIPAddressKey = "phoneMessageClientIPAddressRateLimit:203.0.113.1"
  await expectOk(browser.run("start_signup", { phoneNumber }))

  expect(keys).toEqual([
    clientIPAddressKey,
    `phoneMessageIntervalRateLimit:${phoneNumber}`,
    `unverifiedPhoneNumberMessageRateLimit:${phoneNumber}`
  ])

  keys.length = 0
  blocked.add(clientIPAddressKey)
  expect(await browser.run("start_signup", { phoneNumber })).toBe("rate_limited")
  expect(keys).toEqual([clientIPAddressKey])
})

describe("a function that is left out turns off what needs it", () => {
  test("codes by email only", async () => {
    const app = await createTestApp({
      phoneNumber: true,
      leftOut: ["sendSigninPhoneCode", "sendPasswordResetPhoneCode"]
    })

    const browser = app.openBrowser()
    await verifySignupPhoneNumber(app, browser, phoneNumber)

    await expect(browser.run("complete_signup_without_passkey_registration")).rejects.toThrow("400")
    await expectOk(browser.run("set_signup_password", { password }))
    await expectOk(app.openBrowser().run("sign_in", { phoneNumber, password }))
    await expect(browser.run("start_phone_code_signin", { phoneNumber })).rejects.toThrow("400")
    await expect(browser.run("start_password_reset", { phoneNumber })).rejects.toThrow("400")

    await signUp(app, app.openBrowser(), { password: null })
    await expectOk(browser.run("start_email_code_signin", { emailAddress }))
    await expectOk(browser.run("start_password_reset", { emailAddress }))
  })

  test("codes by text only", async () => {
    const app = await createTestApp({
      phoneNumber: true,
      methods: ["signinCode"],
      leftOut: ["sendSigninEmailCode"]
    })

    const browser = app.openBrowser()

    // Nobody could sign in to this account later.
    await expect(browser.run("start_signup", { emailAddress })).rejects.toThrow("400")
    await expect(browser.run("start_email_code_signin", { emailAddress })).rejects.toThrow("400")
    await verifySignupPhoneNumber(app, browser, phoneNumber)
    await expectOk(browser.run("complete_signup_without_passkey_registration"))
  })
})

describe("a phone number counts as a way to sign in", () => {
  test.each<[string, TestAppOptions, string]>([
    ["with a sign-in code", { methods: ["signinCode", "oauth"] }, "ok"],
    ["with a password that can be reset", { methods: ["password", "oauth"] }, "ok"],
    ["not with only a passkey", { methods: ["passkey", "oauth"] }, "last_signin_method"],
    [
      "not with a password that can't be set",
      { methods: ["password", "oauth"], leftOut: ["sendPasswordResetPhoneCode"] },
      "last_signin_method"
    ],
    [
      "not when codes only go to email addresses",
      { methods: ["signinCode", "oauth"], emailAddress: true, leftOut: ["sendSigninPhoneCode"] },
      "last_signin_method"
    ]
  ])("%s", async (_, options, result) => {
    const app = await createPhoneApp(options)
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser, { emailAddress: null })).toBe("ok")
    const [account] = await app.auth.getUserOAuthAccounts(await getUserId(app, browser))
    const disconnect = { oauthAccountId: account!.id }

    expect(await browser.run("start_oauth_account_disconnection", disconnect)).toBe(
      "last_signin_method"
    )

    await app.database.query(`UPDATE "user" SET phone_number = '${phoneNumber}'`)
    expect(await browser.run("start_oauth_account_disconnection", disconnect)).toBe(result)
  })

  test("with a password someone already has, even if it can't be reset", async () => {
    const app = await createPhoneApp({ leftOut: ["sendPasswordResetPhoneCode"] })
    const browser = app.openBrowser()
    await signUpWithPhoneNumber(app, browser)
    await expectOk(browser.run("start_passkey_registration"))
    await verifyIdentityWithPhoneCode(app, browser)

    await expectOk(
      browser.run(
        "set_passkey_registration_passkey_webauthn_credential",
        await createPasskeyRegistrationCredential(app, browser)
      )
    )

    await expectOk(browser.run("set_passkey_registration_passkey_name", { passkeyName: "Laptop" }))
    const [passkey] = await app.auth.getUserPasskeys(await getUserId(app, browser))

    const laterApp = await createPhoneApp({
      methods: ["password", "passkey"],
      disabledMethods: ["signinCode"],
      leftOut: ["sendPasswordResetPhoneCode"],
      createDatabase: async () => app.database
    })

    const laterBrowser = laterApp.openBrowser()
    browser.cookies.forEach((value, name) => laterBrowser.cookies.set(name, value))
    await expectOk(laterBrowser.run("start_passkey_deletion", { passkeyId: passkey!.id }))
    await expectOk(laterBrowser.run("cancel_identity_verification"))

    await app.database.query(`UPDATE "user" SET password_hash = NULL, password_salt = NULL`)

    expect(await laterBrowser.run("start_passkey_deletion", { passkeyId: passkey!.id })).toBe(
      "last_signin_method"
    )
  })
})

test("a phone number someone else signs up with first is refused at the end", async () => {
  const app = await createPhoneApp({ rateLimit: false })
  const browser = app.openBrowser()
  await verifySignupPhoneNumber(app, browser, phoneNumber)
  const otherBrowser = app.openBrowser()
  await verifySignupPhoneNumber(app, otherBrowser, phoneNumber)
  await expectOk(otherBrowser.run("set_signup_password", { password }))

  expect(await browser.run("set_signup_password", { password })).toBe("phone_number_already_used")
})

test("logs texts and events without the code", async () => {
  const app = await createPhoneApp({
    logs: { actionResult: true, requestPhoneMessage: true, requestEvent: true }
  })

  const browser = app.openBrowser()
  await signUpWithPhoneNumber(app, browser)

  expect(app.logs).toContainEqual(
    expect.objectContaining({
      type: "request_phone_message",
      phoneNumber,
      phoneMessageType: "signup_phone_number_verification_code"
    })
  )

  expect(app.logs.filter(({ type }) => type === "action_event")).toMatchObject([
    { event: "signup_started", tags: { phoneNumber } },
    { event: "signup_phone_number_verified", tags: { phoneNumber } },
    { event: "signup_completed", tags: { phoneNumber } }
  ])

  expect(JSON.stringify(app.logs)).not.toContain(
    `"${app.lastCode("sendSignupPhoneNumberVerificationCode")}"`
  )
})

test("an email address keeps working when phone numbers are added later", async () => {
  const app = await createTestApp({ phoneNumber: true })
  const browser = app.openBrowser()
  await signUp(app, browser)
  await registerPasskey(app, browser)
  await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
  expect(app.texts).toEqual([])
})
