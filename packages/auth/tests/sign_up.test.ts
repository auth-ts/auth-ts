import { describe, expect, test } from "vitest"
import {
  allMethodsWithOAuth,
  createSignupPasskeyCredential,
  createTestApp,
  expectOk,
  getPageSessionIds,
  getUserId,
  hour,
  advanceTime,
  leakedPassword,
  password,
  signUp,
  type TestAppOptions,
  verifySignupEmailAddress,
  verifySignupPhoneNumber
} from "./helpers/app"
import { createSQLiteDatabaseWithoutForeignKeys } from "./helpers/databases"
import { createPasskey } from "./helpers/passkey"

test("signs up with a password", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()

  expect(await browser.run("start_signup", { emailAddress: "user@example.com" })).toBe("ok")

  expect(app.emails).toEqual([
    {
      type: "sendSignupEmailAddressVerificationCodeEmail",
      emailAddress: "user@example.com",
      value: expect.stringMatching(/^\d{8}$/)
    }
  ])

  const { signupSession } = await app.auth.validateRequestSignupSessionToken(browser.openPage())

  expect(signupSession).toMatchObject({
    emailAddress: "user@example.com",
    emailAddressVerified: false
  })

  expect(
    await browser.run("verify_signup_email_address_verification_code", {
      verificationCode: app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
    })
  ).toBe("ok")

  expect(await browser.run("set_signup_password", { password })).toBe("ok")

  const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
  const user = await app.auth.getUser(session.userId)
  expect(user).toMatchObject({ emailAddress: "user@example.com", name: null, picture: null })
  expect(user).not.toHaveProperty("hasPassword")
  expect(browser.cookies.has("__Host-signup_session_token")).toBe(false)
  expect(await app.database.countOperations("signup")).toBe(0)
})

test("signs up with a passkey", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  const userId = await signUp(app, browser, { passkey: createPasskey() })

  expect(await app.auth.getUserPasskeys(userId)).toMatchObject([{ name: "My passkey", userId }])
  expect(await app.auth.getUser(userId)).not.toHaveProperty("hasPassword")

  expect(await app.database.query("SELECT password_hash, password_salt FROM user")).toEqual([
    { password_hash: null, password_salt: null }
  ])
})

test("signs up without a password or passkey", async () => {
  const app = await createTestApp()
  const userId = await signUp(app, app.openBrowser(), { password: null })

  expect(await app.auth.getUserPasskeyCount(userId)).toBe(0)
  expect(await app.auth.getUser(userId)).not.toHaveProperty("hasPassword")

  expect(await app.database.query("SELECT password_hash, password_salt FROM user")).toEqual([
    { password_hash: null, password_salt: null }
  ])
})

test.each([
  "",
  "user",
  "user@",
  "@example.com",
  "user@example",
  "user@example.com.",
  "User@example.com",
  "us er@example.com",
  "a@b@example.com",
  `${"a".repeat(89)}@example.com`
])("refuses the email address %j", async (emailAddress) => {
  const app = await createTestApp()
  const result = await app.openBrowser().run("start_signup", { emailAddress })
  expect(result).toBe("invalid_email_address")
  expect(app.emails).toEqual([])
})

test("refuses an email address that has an account", async () => {
  const app = await createTestApp()
  await signUp(app, app.openBrowser())
  const result = await app.openBrowser().run("start_signup", { emailAddress: "user@example.com" })
  expect(result).toBe("email_address_already_used")
})

test("refuses a wrong verification code", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await expectOk(browser.run("start_signup", { emailAddress: "user@example.com" }))
  const code = app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
  const verificationCode = code === "00000000" ? "00000001" : "00000000"

  expect(
    await browser.run("verify_signup_email_address_verification_code", { verificationCode })
  ).toBe("incorrect_verification_code")

  expect(await browser.run("set_signup_password", { password })).toBe("email_address_not_verified")
})

test("sends a new verification code when asked again", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await expectOk(browser.run("start_signup", { emailAddress: "user@example.com" }))
  await expectOk(browser.run("send_signup_email_address_verification_code"))
  expect(app.emails).toHaveLength(2)
  expect(app.emails[1]!.value).not.toBe(app.emails[0]!.value)

  await expectOk(
    browser.run("verify_signup_email_address_verification_code", {
      verificationCode: app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
    })
  )

  expect(await browser.run("send_signup_email_address_verification_code")).toBe(
    "email_address_already_verified"
  )
})

test("needs a verified email address before a password, passkey or neither", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await expectOk(browser.run("start_signup", { emailAddress: "user@example.com" }))

  expect(await browser.run("set_signup_password", { password })).toBe("email_address_not_verified")

  expect(await browser.run("complete_code_signup")).toBe("email_address_not_verified")

  expect(
    await browser.run(
      "set_signup_passkey_webauthn_credential",
      await createSignupPasskeyCredential(app, browser)
    )
  ).toBe("email_address_not_verified")

  expect(await browser.run("set_signup_passkey_name", { passkeyName: "My passkey" })).toBe(
    "email_address_not_verified"
  )
})

test.each([
  ["invalid_password", "short"],
  ["invalid_password", ` ${password}`],
  ["invalid_password", `${password} `],
  ["invalid_password", `${password}\u0000`],
  ["invalid_password", `${password}\n`],
  ["invalid_password", `${password}\t`],
  ["invalid_password", `${password}\u007f`],
  ["invalid_password", `${password}\u0080`],
  ["invalid_password", `${password}\u009f`],
  ["invalid_password", `${password}\uD800`],
  ["invalid_password", `${password}\uDC00`],
  ["weak_password", leakedPassword]
])("returns %s for the password %j", async (errorCode, value) => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await verifySignupEmailAddress(app, browser, "user@example.com")
  expect(await browser.run("set_signup_password", { password: value })).toBe(errorCode)
  expect(await app.database.count("user")).toBe(0)
})

test.each([`${password}é`, "日本語パスワード1234", "correct 🐴 battery"])(
  "accepts printable Unicode password %j",
  async (unicodePassword) => {
    const app = await createTestApp()
    const browser = app.openBrowser()
    await verifySignupEmailAddress(app, browser, "user@example.com")
    expect(await browser.run("set_signup_password", { password: unicodePassword })).toBe("ok")

    expect(
      await app
        .openBrowser()
        .run("sign_in", { emailAddress: "user@example.com", password: unicodePassword })
    ).toBe("ok")
  }
)

test("needs a passkey before its name, and takes only one", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await verifySignupEmailAddress(app, browser, "user@example.com")

  expect(await browser.run("set_signup_passkey_name", { passkeyName: "My passkey" })).toBe(
    "passkey_webauthn_credential_not_set"
  )

  const credential = await createSignupPasskeyCredential(app, browser)
  await expectOk(browser.run("set_signup_passkey_webauthn_credential", credential))

  expect(await browser.run("set_signup_passkey_webauthn_credential", credential)).toBe(
    "passkey_webauthn_credential_already_set"
  )

  expect(await browser.run("set_signup_password", { password })).toBe(
    "passkey_webauthn_credential_set"
  )

  expect(await browser.run("complete_code_signup")).toBe("passkey_webauthn_credential_set")
})

test("refuses a passkey that another account has", async () => {
  const app = await createTestApp()
  const passkey = createPasskey()
  await signUp(app, app.openBrowser(), { passkey })
  const browser = app.openBrowser()
  await verifySignupEmailAddress(app, browser, "other@example.com")

  expect(
    await browser.run(
      "set_signup_passkey_webauthn_credential",
      await createSignupPasskeyCredential(app, browser, passkey)
    )
  ).toBe("webauthn_credential_id_already_used")
})

test("only one of two sign-ups with the same email address succeeds", async () => {
  const app = await createTestApp()
  const first = app.openBrowser()
  const second = app.openBrowser()
  await verifySignupEmailAddress(app, first, "user@example.com")
  await verifySignupEmailAddress(app, second, "user@example.com")
  await expectOk(first.run("set_signup_password", { password }))
  expect(await second.run("set_signup_password", { password })).toBe("email_address_already_used")
  expect(await app.database.count("user")).toBe(1)
})

test("cancels a sign-up", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await expectOk(browser.run("start_signup", { emailAddress: "user@example.com" }))
  await expectOk(browser.run("cancel_signup"))
  expect(browser.cookies.size).toBe(0)
  expect(await app.database.countOperations("signup")).toBe(0)
  expect(await browser.run("cancel_signup")).toBe("invalid_signup_session_token")
})

test("a sign-up ends after an hour", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await verifySignupEmailAddress(app, browser, "user@example.com")
  advanceTime(hour)

  expect(await browser.run("set_signup_password", { password })).toBe(
    "invalid_signup_session_token"
  )

  expect(browser.cookies.size).toBe(0)
})

test("refuses passkey data that isn't valid", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await verifySignupEmailAddress(app, browser, "user@example.com")
  const passkey = createPasskey()
  const action = "set_signup_passkey_webauthn_credential"

  expect(
    await browser.run(
      action,
      await createSignupPasskeyCredential(app, browser, passkey, { relyingPartyId: "evil.com" })
    )
  ).toBe("invalid_webauthn_authenticator_data")

  const { webauthnAuthenticatorData, webauthnClientDataJSON } = await createSignupPasskeyCredential(
    app,
    browser,
    passkey
  )

  const unsupportedKey = Buffer.from(webauthnAuthenticatorData, "base64")
  unsupportedKey[75] = 0x25

  expect(
    await browser.run(action, {
      webauthnAuthenticatorData: unsupportedKey.toString("base64"),
      webauthnClientDataJSON
    })
  ).toBe("invalid_or_unsupported_public_key")
})

test("a verification code can't be used again", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await verifySignupEmailAddress(app, browser, "user@example.com")

  expect(
    await browser.run("verify_signup_email_address_verification_code", {
      verificationCode: app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
    })
  ).toBe("email_address_already_verified")
})

test("checks the email address and the passkey again when the account is made", async () => {
  const app = await createTestApp()
  const emailAddress = "user@example.com"
  const passkey = createPasskey()
  const otherBrowser = app.openBrowser()
  await verifySignupEmailAddress(app, otherBrowser, emailAddress)

  const passkeyBrowser = app.openBrowser()
  await verifySignupEmailAddress(app, passkeyBrowser, emailAddress)
  const credential = await createSignupPasskeyCredential(app, passkeyBrowser)
  await expectOk(passkeyBrowser.run("set_signup_passkey_webauthn_credential", credential))

  const samePasskeyBrowser = app.openBrowser()
  await verifySignupEmailAddress(app, samePasskeyBrowser, "other@example.com")

  await expectOk(
    samePasskeyBrowser.run(
      "set_signup_passkey_webauthn_credential",
      await createSignupPasskeyCredential(app, samePasskeyBrowser, passkey)
    )
  )

  await signUp(app, app.openBrowser(), { emailAddress, passkey })
  const passkeyName = "Laptop"

  expect(await otherBrowser.run("complete_code_signup")).toBe("email_address_already_used")

  expect(await passkeyBrowser.run("set_signup_passkey_name", { passkeyName })).toBe(
    "email_address_already_used"
  )

  expect(await samePasskeyBrowser.run("set_signup_passkey_name", { passkeyName })).toBe(
    "webauthn_credential_id_already_used"
  )

  expect(otherBrowser.cookies.size + passkeyBrowser.cookies.size).toBe(0)
})

test("doesn't use the OAuth tables when no provider is involved", async () => {
  const app = await createTestApp({
    methods: allMethodsWithOAuth,
    createDatabase: createSQLiteDatabaseWithoutForeignKeys
  })

  await app.database.query("DROP TABLE oauth_account")
  await signUp(app, app.openBrowser(), { emailAddress: "password@example.com" })
  await signUp(app, app.openBrowser(), { emailAddress: "code@example.com", password: null })
  const passkey = createPasskey()
  await signUp(app, app.openBrowser(), { emailAddress: "passkey@example.com", passkey })

  const browser = app.openBrowser()
  await expectOk(browser.run("start_signup", { emailAddress: "cancelled@example.com" }))
  await expectOk(browser.run("cancel_signup"))
  expect(await app.database.count("user")).toBe(3)
})

describe.each([
  {
    channel: "email",
    otherChannel: "text",
    identifier: { emailAddress: "user@example.com" },
    signinCode: { emailAddress: true },
    otherSigninCode: { phoneNumber: true },
    notVerified: "email_address_not_verified",
    verify: verifySignupEmailAddress
  },
  {
    channel: "text",
    otherChannel: "email",
    identifier: { phoneNumber: "+14155550123" },
    signinCode: { phoneNumber: true },
    otherSigninCode: { emailAddress: true },
    notVerified: "phone_number_not_verified",
    verify: verifySignupPhoneNumber
  }
])(
  "complete_code_signup with a code by $channel",
  ({ channel, otherChannel, identifier, signinCode, otherSigninCode, notVerified, verify }) => {
    const value = Object.values(identifier)[0]!

    test.each<[string, TestAppOptions]>([
      ["only that code", { methods: ["signinCode"], signinCode }],
      ["codes by email and text", { methods: ["signinCode"] }],
      ["every method", { methods: allMethodsWithOAuth }],
      ["every method, but codes only there", { methods: allMethodsWithOAuth, signinCode }]
    ])("creates the account with %s", async (_, options) => {
      const app = await createTestApp({
        phoneNumber: true,
        logs: { requestEvent: true },
        ...options
      })

      const browser = app.openBrowser()
      await expectOk(browser.run("start_signup", identifier))
      expect(await browser.run("complete_code_signup")).toBe(notVerified)
      expect(await app.database.count("user")).toBe(0)
      await expectOk(browser.run("cancel_signup"))

      advanceTime(hour)
      await verify(app, browser, value)
      await expectOk(browser.run("complete_code_signup"))

      expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
      expect(await app.database.countOperations("signup")).toBe(0)
      expect(await app.auth.getUser(await getUserId(app, browser))).toMatchObject(identifier)
      expect(await browser.run("complete_code_signup")).toBe("invalid_signup_session_token")

      expect(app.logs).toContainEqual(
        expect.objectContaining({
          type: "action_event",
          event: "signup_completed_without_passkey_registration"
        })
      )
    })

    test(`is refused with codes only by ${otherChannel}, and the sign-up goes on`, async () => {
      const app = await createTestApp({ phoneNumber: true, signinCode: otherSigninCode })
      const browser = app.openBrowser()
      const passkeyBrowser = app.openBrowser()
      await expectOk(browser.run("start_signup", identifier))
      expect(await browser.run("complete_code_signup")).toBe(notVerified)
      await expectOk(browser.run("cancel_signup"))

      advanceTime(hour)
      await verify(app, passkeyBrowser, value)
      await expect(passkeyBrowser.run("complete_code_signup")).rejects.toThrow("400")
      const credential = await createSignupPasskeyCredential(app, passkeyBrowser)
      await expectOk(passkeyBrowser.run("set_signup_passkey_webauthn_credential", credential))
      await expect(passkeyBrowser.run("complete_code_signup")).rejects.toThrow("400")
      expect(await app.database.count("user")).toBe(0)

      await expectOk(passkeyBrowser.run("set_signup_passkey_name", { passkeyName: "Laptop" }))
      expect([...passkeyBrowser.cookies.keys()]).toEqual(["__Host-session_token"])

      const otherIdentifier = channel === "email" ? "other@example.com" : "+14155550199"
      await verify(app, browser, otherIdentifier)
      await expect(browser.run("complete_code_signup")).rejects.toThrow("400")
      await expectOk(browser.run("set_signup_password", { password }))
      expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
      expect(await app.database.count("user")).toBe(2)
      expect(await app.database.countOperations("signup")).toBe(0)
    })

    test("can't leave out a passkey that is already saved", async () => {
      const app = await createTestApp({ phoneNumber: true })
      const browser = app.openBrowser()
      await verify(app, browser, value)
      const credential = await createSignupPasskeyCredential(app, browser)
      await expectOk(browser.run("set_signup_passkey_webauthn_credential", credential))
      expect(await browser.run("complete_code_signup")).toBe("passkey_webauthn_credential_set")
      expect(await app.database.count("user")).toBe(0)

      await expectOk(browser.run("set_signup_passkey_name", { passkeyName: "Laptop" }))
      expect(await app.auth.getUserPasskeyCount(await getUserId(app, browser))).toBe(1)
      expect(await app.database.countOperations("signup")).toBe(0)
    })
  }
)

test("Pilcrow's name for complete_code_signup is refused, and the sign-up goes on", async () => {
  const app = await createTestApp({ logs: { actionResult: true } })
  const browser = app.openBrowser()
  await verifySignupEmailAddress(app, browser, "user@example.com")
  const { headers } = browser.openPage()
  headers.set("Content-Type", "application/json")

  const send = async (action: string) =>
    await app.auth.handleRequest({
      request: new Request("https://example.com/api/auth/action", {
        method: "POST",
        headers,
        body: JSON.stringify({ action, values: getPageSessionIds(browser) })
      })
    })

  const refused = await send("complete_signup_without_passkey_registration")
  expect(refused.status).toBe(400)
  expect(refused.headers.getSetCookie()).toEqual([])

  expect(app.logs.at(-1)).toMatchObject({ type: "request_rejected", reason: "unknown_action" })
  expect(await app.database.count("user")).toBe(0)

  const accepted = await send("complete_code_signup")
  expect(await accepted.json()).toEqual({ ok: true, requestId: expect.any(String), values: {} })
  expect(await app.database.count("user")).toBe(1)
})
