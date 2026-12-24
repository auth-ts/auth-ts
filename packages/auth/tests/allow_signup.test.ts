import { afterEach, describe, expect, expectTypeOf, test, vi } from "vitest"
import type { ActionErrorCode } from "../src/client"
import {
  type AuthDatabase,
  type AuthOptions,
  createAuth,
  type OAuthCallbackErrorCode,
  type SignupInfo
} from "../src/index"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  connectOAuthAccount,
  createSignupPasskeyCredential,
  createTestApp,
  expectOk,
  getUserId,
  hour,
  minute,
  newPassword,
  oauthURLs,
  openCallback,
  origin,
  password,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startOAuthSignin,
  type TestApp,
  type TestAppOptions,
  verifyIdentityWithEmailCode,
  verifyIdentityWithOAuth,
  verifySignupEmailAddress,
  verifySignupPhoneNumber
} from "./helpers/app"
import { createDrizzlePostgresDatabase, createSQLiteDatabase } from "./helpers/databases"
import { createPasskey } from "./helpers/passkey"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"
const passkeyName = "Laptop"
const apps: TestApp[] = []

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.database.close()))
})

describe.each([
  ["SQLite", createSQLiteDatabase],
  ["Postgres", createDrizzlePostgresDatabase]
])("on %s", (_, createDatabase) => {
  async function createApp(options: TestAppOptions = {}): Promise<TestApp> {
    const app = await createTestApp({
      methods: allMethodsWithOAuth,
      phoneNumber: true,
      createDatabase,
      ...options
    })

    apps.push(app)
    return app
  }

  async function expectNoAccount(app: TestApp): Promise<void> {
    expect(await app.database.count("user")).toBe(0)
    expect(await app.database.count("oauth_account")).toBe(0)
    expect(await app.database.count("session")).toBe(0)
  }

  test.each<[string, TestAppOptions["allowSignup"]]>([
    ["left out", undefined],
    ["true", true],
    ["a function that returns true", () => true],
    ["a function that resolves to true", async () => true]
  ])("anyone can sign up when it's %s", async (_, allowSignup) => {
    const app = await createApp({ allowSignup })
    await signUp(app, app.openBrowser())
    const browser = app.openBrowser()
    await verifySignupPhoneNumber(app, browser, phoneNumber)
    await expectOk(browser.run("complete_signup_without_passkey_registration"))
    const user = { emailAddress: "other@example.com" }
    expect(await signInWithOAuth(app, app.openBrowser(), user)).toBe("ok")
    expect(await app.database.count("user")).toBe(3)
  })

  test.each<[string, TestAppOptions["allowSignup"]]>([
    ["false", false],
    ["a function that returns false", () => false],
    ["a function that resolves to false", async () => false]
  ])("nobody can sign up when it's %s", async (_, allowSignup) => {
    const app = await createApp({ allowSignup })
    const browser = app.openBrowser()

    expect(await browser.sendAction("start_signup", { emailAddress })).toEqual({
      ok: false,
      requestId: expect.any(String),
      errorCode: "signup_not_allowed"
    })

    expect(await browser.run("start_signup", { phoneNumber })).toBe("signup_not_allowed")
    expect(await app.database.countOperations("signup")).toBe(0)

    expect(await signInWithOAuth(app, browser)).toBe("signup_not_allowed")
    expect(await app.database.countOperations("oauth_signin")).toBe(0)

    expect(browser.cookies.size).toBe(0)
    expect([...app.emails, ...app.texts, ...app.logs]).toEqual([])
    await expectNoAccount(app)
  })

  test.each<[string, TestAppOptions["allowSignup"]]>([
    [
      "throws",
      () => {
        throw new Error("the invitations are down")
      }
    ],
    ["rejects", () => Promise.reject(new Error("the invitations are down"))]
  ])("nobody can sign up when it %s", async (_, allowSignup) => {
    const app = await createApp({ allowSignup })
    const browser = app.openBrowser()
    const result = await browser.sendAction("start_signup", { emailAddress })
    expect(result).toMatchObject({ ok: false, errorCode: "unexpected_error" })
    expect(JSON.stringify(result)).not.toContain("invitations")
    expect(await browser.run("start_signup", { phoneNumber })).toBe("unexpected_error")

    const callbackURL = app.provider.authorize(await startOAuthSignin(browser))
    const response = await browser.visit(callbackURL)
    expect(response.headers.get("Location")).toBe(`${origin}/sign-in?error=unexpected_error`)

    expect(app.logs).toHaveLength(3)

    for (const log of app.logs) {
      expect(log).toMatchObject({
        type: "action_internal_error",
        message: "failed to check if signup is allowed: Error: the invitations are down"
      })
    }

    expect(browser.cookies.size).toBe(0)
    expect([...app.emails, ...app.texts]).toEqual([])
    expect(await app.database.countOperations("signup")).toBe(0)
    expect(await app.database.countOperations("oauth_signin")).toBe(0)
    await expectNoAccount(app)
  })

  test("an error of ours thrown by the function is unexpected too", async () => {
    let app: TestApp

    app = await createApp({
      allowSignup: async () => Boolean(await app.auth.getUser("missing"))
    })

    expect(await app.openBrowser().run("start_signup", { emailAddress })).toBe("unexpected_error")
    expect(await signInWithOAuth(app, app.openBrowser())).toBe("unexpected_error")
    await expectNoAccount(app)
  })

  test("only passes what identifies the new account", async () => {
    const allowSignup = vi.fn<(info: SignupInfo) => boolean>(() => true)
    const app = await createApp({ allowSignup })
    const none = { emailAddress: null, phoneNumber: null, provider: null, providerUserId: null }

    const getCalls = () => {
      const calls = allowSignup.mock.calls.map(([{ request, ...info }]) => {
        expect(request).toBeInstanceOf(Request)
        expect(request.headers.get("Sec-Fetch-Site")).not.toBeNull()
        expect(request.bodyUsed).toBe(request.method === "POST")
        return info
      })

      allowSignup.mockClear()
      return calls
    }

    const browser = app.openBrowser()
    await expectOk(browser.run("start_signup", { emailAddress }))
    await expectOk(browser.run("send_signup_email_address_verification_code"))

    await expectOk(
      browser.run("verify_signup_email_address_verification_code", {
        verificationCode: app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
      })
    )

    await expectOk(browser.run("set_signup_password", { password }))
    expect(getCalls()).toEqual(Array(3).fill({ ...none, emailAddress }))

    const phone = app.openBrowser()
    await expectOk(phone.run("start_signup", { phoneNumber }))
    advanceTime(minute)
    await expectOk(phone.run("send_signup_phone_number_verification_code"))

    await expectOk(
      phone.run("verify_signup_phone_number_verification_code", {
        verificationCode: app.lastCode("sendSignupPhoneNumberVerificationCode")
      })
    )

    await expectOk(phone.run("complete_signup_without_passkey_registration"))
    expect(getCalls()).toEqual(Array(3).fill({ ...none, phoneNumber }))

    const oauth = { ...none, provider: "acme" }

    for (const [id, user, expected] of [
      ["1", { emailAddress: "oauth@example.com" }, "oauth@example.com"],
      ["2", { emailAddress: "other@example.com", emailAddressVerified: false }, null],
      ["3", { emailAddress: "Other@Example.com" }, null],
      ["4", { emailAddress: null }, null]
    ] as const) {
      expect(await signInWithOAuth(app, app.openBrowser(), { id, ...user })).toBe("ok")
      expect(getCalls()).toEqual([{ ...oauth, providerUserId: id, emailAddress: expected }])
    }
  })

  test.each<[string, TestAppOptions["allowSignup"], boolean[]]>([
    [
      "one email domain",
      ({ emailAddress }) => emailAddress?.endsWith("@example.com") ?? false,
      [true, false, false, false, true]
    ],
    ["one provider", ({ provider }) => provider === "acme", [false, false, false, true, true]],
    [
      "only phone numbers",
      ({ phoneNumber }) => phoneNumber !== null,
      [false, false, true, false, false]
    ]
  ])("can allow %s", async (_, allowSignup, expected) => {
    const app = await createApp({ allowSignup })

    const results = [
      await app.openBrowser().run("start_signup", { emailAddress }),
      await app.openBrowser().run("start_signup", { emailAddress: "user@example.org" }),
      await app.openBrowser().run("start_signup", { phoneNumber }),
      await signInWithOAuth(app, app.openBrowser(), { emailAddressVerified: false }),
      await signInWithOAuth(app, app.openBrowser(), { id: "2" })
    ]

    expect(results).toEqual(expected.map((allowed) => (allowed ? "ok" : "signup_not_allowed")))
  })

  test("starting a sign-up that is refused doesn't count towards the limits", async () => {
    let allowed = false
    const app = await createApp({ allowSignup: () => allowed })

    for (let index = 0; index < 6; index++) {
      const browser = app.openBrowser()
      expect(await browser.run("start_signup", { emailAddress })).toBe("signup_not_allowed")
      expect(await browser.run("start_signup", { phoneNumber })).toBe("signup_not_allowed")
    }

    allowed = true
    await expectOk(app.openBrowser().run("start_signup", { emailAddress }))
    await expectOk(app.openBrowser().run("start_signup", { phoneNumber }))
  })

  test("setting a password that is refused counts towards its limit", async () => {
    let allowed = true
    const app = await createApp({ allowSignup: () => allowed })
    const browser = app.openBrowser()
    await verifySignupEmailAddress(app, browser, emailAddress)
    allowed = false

    for (let index = 0; index < 5; index++) {
      expect(await browser.run("set_signup_password", { password })).toBe("signup_not_allowed")
    }

    allowed = true
    expect(await browser.run("set_signup_password", { password })).toBe("rate_limited")
    advanceTime(5 * minute)
    await expectOk(browser.run("set_signup_password", { password }))
  })

  describe("when signing up closes halfway", () => {
    async function createClosingApp(): Promise<{ app: TestApp; close: () => void }> {
      let allowed = true
      const app = await createApp({ allowSignup: async () => allowed })

      return {
        app,
        close: () => {
          allowed = false
        }
      }
    }

    async function expectCancelled(app: TestApp, browser: Browser): Promise<void> {
      expect([...browser.cookies.keys()]).toEqual(["__Host-signup_session_token"])
      await expectNoAccount(app)
      await expectOk(browser.run("cancel_signup"))
      expect(browser.cookies.size).toBe(0)
      expect(await app.database.countOperations("signup")).toBe(0)
    }

    test("doesn't send another email", async () => {
      const { app, close } = await createClosingApp()
      const browser = app.openBrowser()
      await expectOk(browser.run("start_signup", { emailAddress }))
      close()

      expect(await browser.run("send_signup_email_address_verification_code")).toBe(
        "signup_not_allowed"
      )

      expect(app.emails).toHaveLength(1)
      await expectCancelled(app, browser)
    })

    test("doesn't send another text", async () => {
      const { app, close } = await createClosingApp()
      const browser = app.openBrowser()
      await expectOk(browser.run("start_signup", { phoneNumber }))
      close()
      advanceTime(minute)

      expect(await browser.run("send_signup_phone_number_verification_code")).toBe(
        "signup_not_allowed"
      )

      expect(app.texts).toHaveLength(1)
      await expectCancelled(app, browser)
    })

    test.each([
      ["an email address", verifySignupEmailAddress, emailAddress],
      ["a phone number", verifySignupPhoneNumber, phoneNumber]
    ])("doesn't create an account with %s", async (_, verify, identifier) => {
      const { app, close } = await createClosingApp()
      const browser = app.openBrowser()
      const passkeyBrowser = app.openBrowser()
      await verify(app, browser, identifier)
      advanceTime(minute)
      await verify(app, passkeyBrowser, identifier)

      await expectOk(
        passkeyBrowser.run(
          "set_signup_passkey_webauthn_credential",
          await createSignupPasskeyCredential(app, passkeyBrowser)
        )
      )

      close()

      expect(await browser.run("set_signup_password", { password })).toBe("signup_not_allowed")

      expect(await browser.run("complete_signup_without_passkey_registration")).toBe(
        "signup_not_allowed"
      )

      expect(await passkeyBrowser.run("set_signup_passkey_name", { passkeyName })).toBe(
        "signup_not_allowed"
      )

      await expectOk(passkeyBrowser.run("cancel_signup"))
      await expectCancelled(app, browser)
    })

    test("doesn't create an account when the check fails", async () => {
      let failing = false

      const app = await createApp({
        allowSignup: async () => {
          if (failing) {
            throw new Error("the invitations are down")
          }

          return true
        }
      })

      const browser = app.openBrowser()
      await expectOk(browser.run("start_signup", { emailAddress }))
      failing = true

      expect(await browser.run("send_signup_email_address_verification_code")).toBe(
        "unexpected_error"
      )

      failing = false

      await expectOk(
        browser.run("verify_signup_email_address_verification_code", {
          verificationCode: app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
        })
      )

      failing = true
      expect(await browser.run("set_signup_password", { password })).toBe("unexpected_error")

      expect(await browser.run("complete_signup_without_passkey_registration")).toBe(
        "unexpected_error"
      )

      await expectCancelled(app, browser)
    })

    test("doesn't create an account when they return from the provider", async () => {
      const { app, close } = await createClosingApp()
      const browser = app.openBrowser()
      const callbackURL = app.provider.authorize(await startOAuthSignin(browser))
      close()
      const response = await browser.visit(callbackURL)
      expect(response.headers.get("Location")).toBe(`${origin}/sign-in?error=signup_not_allowed`)
      expect(browser.cookies.size).toBe(0)
      expect(await openCallback(browser, callbackURL)).toBe("invalid_state")
      expect(await app.database.countOperations("oauth_signin")).toBe(0)
      await expectNoAccount(app)
    })
  })

  test("an app with only OAuth can close signing up", async () => {
    let allowed = true

    const app = await createApp({
      methods: ["oauth"],
      emailAddress: false,
      phoneNumber: false,
      allowSignup: () => allowed
    })

    expect(await signInWithOAuth(app, app.openBrowser(), { emailAddress: null })).toBe("ok")
    allowed = false
    const browser = app.openBrowser()

    expect(await signInWithOAuth(app, browser, { id: "2", emailAddress: null })).toBe(
      "signup_not_allowed"
    )

    expect(await signInWithOAuth(app, browser, { id: "2" })).toBe("signup_not_allowed")
    expect(browser.cookies.size).toBe(0)
    expect(await signInWithOAuth(app, browser, { emailAddress: null })).toBe("ok")
    expect(await app.database.count("user")).toBe(1)
    expect(await app.database.count("oauth_account")).toBe(1)
  })

  test("existing accounts keep working", async () => {
    const options = { username: true, rateLimit: false } as const
    const openApp = await createApp(options)
    const passkey = createPasskey()
    const userId = await signUp(openApp, openApp.openBrowser())

    const app = await createApp({
      ...options,
      allowSignup: false,
      createDatabase: async () => ({ ...openApp.database, close: async () => {} })
    })

    const browser = app.openBrowser()
    await expectOk(browser.run("sign_in", { emailAddress, password }))

    // Same verified email address, so it connects.
    expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")
    expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")

    expect(await signInWithOAuth(app, app.openBrowser(), { emailAddressVerified: false })).toBe(
      "ok"
    )

    const unverified = { id: "2", emailAddressVerified: false }

    expect(await signInWithOAuth(app, app.openBrowser(), unverified)).toBe(
      "email_address_already_used"
    )

    const other = { id: "3", emailAddress: "other@example.org" }
    expect(await connectOAuthAccount(app, browser, other)).toBe("ok")
    const accounts = await app.auth.getUserOAuthAccounts(userId)
    expect(accounts).toHaveLength(2)

    await expectOk(
      browser.run("start_oauth_account_disconnection", {
        oauthAccountId: accounts.find(({ providerUserId }) => providerUserId === "3")!.id
      })
    )

    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    await expectOk(browser.run("confirm_oauth_account_disconnection"))

    await registerPasskey(app, browser, passkey)
    const { id, challenge } = await app.auth.createPasskeySigninAttempt()

    await expectOk(
      app.openBrowser().run("verify_passkey_signin_webauthn_signature", {
        passkeySigninAttemptId: id,
        ...passkey.sign(challenge)
      })
    )

    await expectOk(browser.run("set_username", { username: "Ada" }))

    await expectOk(browser.run("start_password_update"))
    await expectOk(browser.run("verify_password_update_user_password", { password }))
    await expectOk(browser.run("set_password_update_new_password", { newPassword }))

    await expectOk(browser.run("start_phone_number_update"))

    await expectOk(
      browser.run("verify_phone_number_update_user_password", { password: newPassword })
    )

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: phoneNumber })
    )

    await expectOk(
      browser.run("verify_phone_number_update_new_phone_number_verification_code", {
        verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
      })
    )

    const newEmailAddress = "user@example.org"
    await expectOk(browser.run("start_email_address_update"))

    await expectOk(
      browser.run("verify_email_address_update_user_password", { password: newPassword })
    )

    await expectOk(browser.run("set_email_address_update_new_email_address", { newEmailAddress }))

    await expectOk(
      browser.run("verify_email_address_update_new_email_address_verification_code", {
        verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
      })
    )

    const resetBrowser = app.openBrowser()
    await expectOk(resetBrowser.run("start_password_reset", { emailAddress: newEmailAddress }))

    await expectOk(
      resetBrowser.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    )

    await expectOk(resetBrowser.run("set_password_reset_new_password", { newPassword: password }))

    const codeBrowser = app.openBrowser()

    await expectOk(codeBrowser.run("start_email_code_signin", { emailAddress: newEmailAddress }))

    await expectOk(
      codeBrowser.run("verify_email_code_signin_email_code", {
        emailCode: app.lastCode("sendSigninEmailCode")
      })
    )

    const phone = app.openBrowser()
    await expectOk(phone.run("start_phone_code_signin", { phoneNumber }))

    await expectOk(
      phone.run("verify_phone_code_signin_phone_code", {
        phoneCode: app.lastCode("sendSigninPhoneCode")
      })
    )

    advanceTime(25 * hour)
    expect(await getUserId(app, phone)).toBe(userId)
    await expectOk(phone.run("sign_out_all_devices"))
    await expectOk(phone.run("sign_in", { username: "Ada", password }))
    await expectOk(phone.run("start_account_deletion"))
    await verifyIdentityWithEmailCode(app, phone)
    await expectOk(phone.run("confirm_account_deletion"))
    expect(await app.database.count("user")).toBe(0)
  })
})

test("start_oauth_signin works when nobody can sign up", async () => {
  const app = await createTestApp({ methods: allMethodsWithOAuth, allowSignup: false })
  const values = { provider: "acme", ...oauthURLs }
  expect(await app.openBrowser().run("start_oauth_signin", values)).toBe("ok")
})

test("has types", () => {
  const check = (database: AuthDatabase, allowSignup: AuthOptions["allowSignup"]) => {
    const send = async () => {}

    const options = {
      database,
      emailAddress: {
        sendSignupEmailAddressVerificationCodeEmail: send,
        sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
        sendIdentityVerificationEmailCode: send
      },
      signinCode: { sendSigninEmailCode: send }
    }

    createAuth({ ...options, allowSignup })
    createAuth({ ...options, allowSignup: false })

    createAuth({
      ...options,
      allowSignup: (info) => {
        expectTypeOf(info).toEqualTypeOf<SignupInfo>()
        return true
      }
    })

    createAuth({
      ...options,
      allowSignup: async ({ emailAddress }) => emailAddress?.endsWith("@example.com") ?? false
    })

    // @ts-expect-error has to return a boolean
    createAuth({ ...options, allowSignup: ({ emailAddress }) => emailAddress })
    // @ts-expect-error has to be a boolean or a function
    createAuth({ ...options, allowSignup: "google" })
  }

  expect(check).toBeTypeOf("function")

  expectTypeOf<"signup_not_allowed">().toExtend<OAuthCallbackErrorCode>()
  expectTypeOf<"signup_not_allowed">().toExtend<ActionErrorCode<"start_signup">>()
  expectTypeOf<"signup_not_allowed">().not.toExtend<ActionErrorCode<"start_oauth_signin">>()
  expectTypeOf<"signup_not_allowed">().not.toExtend<ActionErrorCode<"cancel_signup">>()
})
