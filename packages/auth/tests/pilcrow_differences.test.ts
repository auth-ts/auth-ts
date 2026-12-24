import { describe, expect, test, vi } from "vitest"
import {
  advanceTime,
  type Browser,
  createPasskeyRegistrationCredential,
  createSignupPasskeyCredential,
  createTestApp,
  type EmailType,
  expectOk,
  getAuthSessionDeletionValues,
  hour,
  newPassword,
  password,
  registerPasskey,
  signUp,
  type TestApp,
  verifyIdentityWithEmailCode,
  verifySignupEmailAddress
} from "./helpers/app"
import { createPasskey } from "./helpers/passkey"

// Covers the lines of PILCROW_DIFFERENCES.md that the other files don't.

const emailAddress = "user@example.com"

describe("bugs fixed", () => {
  test("another user's passkey can't be deleted", async () => {
    const app = await createTestApp()
    const victimId = await signUp(app, app.openBrowser(), { passkey: createPasskey() })
    const [passkey] = await app.auth.getUserPasskeys(victimId)
    const browser = app.openBrowser()
    await signUp(app, browser, { emailAddress: "attacker@example.com" })

    expect(await browser.run("start_passkey_deletion", { passkeyId: passkey!.id })).toBe(
      "passkey_not_found"
    )

    expect(await app.auth.getUserPasskeyCount(victimId)).toBe(1)
  })

  test.each([
    ["", "invalid_password"],
    ["a".repeat(9), "invalid_password"],
    ["Abcdefgh1!", "ok"],
    ["Ab1!".repeat(25), "ok"],
    ["a".repeat(101), "invalid_password"]
  ])("a password has 10 to 100 characters: %j", async (value, result) => {
    const app = await createTestApp()
    const browser = app.openBrowser()
    await verifySignupEmailAddress(app, browser, emailAddress)
    expect(await browser.run("set_signup_password", { password: value })).toBe(result)
  })

  test.each([
    ["", "invalid_passkey_name"],
    ["a", "ok"],
    ["a".repeat(50), "ok"],
    ["a".repeat(51), "invalid_passkey_name"],
    [" Laptop", "invalid_passkey_name"],
    ["Laptop ", "invalid_passkey_name"],
    ['My "laptop"', "invalid_passkey_name"],
    ["Läptop", "invalid_passkey_name"],
    ["My laptop", "ok"]
  ])("a passkey name has 1 to 50 allowed characters: %j", async (passkeyName, result) => {
    const app = await createTestApp()
    const browser = app.openBrowser()
    await verifySignupEmailAddress(app, browser, emailAddress)
    const credential = await createSignupPasskeyCredential(app, browser)
    await expectOk(browser.run("set_signup_passkey_webauthn_credential", credential))
    expect(await browser.run("set_signup_passkey_name", { passkeyName })).toBe(result)

    const signedInBrowser = app.openBrowser()
    await signUp(app, signedInBrowser, { emailAddress: "other@example.com" })
    await expectOk(signedInBrowser.run("start_passkey_registration"))
    await verifyIdentityWithEmailCode(app, signedInBrowser)

    await expectOk(
      signedInBrowser.run(
        "set_passkey_registration_passkey_webauthn_credential",
        await createPasskeyRegistrationCredential(app, signedInBrowser)
      )
    )

    expect(
      await signedInBrowser.run("set_passkey_registration_passkey_name", { passkeyName })
    ).toBe(result)
  })

  test("a correct password reset code is logged as correct", async () => {
    const app = await createTestApp({ logs: { requestEvent: true } })
    await signUp(app, app.openBrowser())
    const browser = app.openBrowser()
    await expectOk(browser.run("start_password_reset", { emailAddress }))
    await browser.run("verify_password_reset_email_code", { emailCode: "A" })
    expect(app.logs.at(-1)).toMatchObject({ event: "password_reset_code_verification_failed" })

    await expectOk(
      browser.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    )

    expect(app.logs.at(-1)).toMatchObject({ event: "password_reset_code_verified" })
  })

  test("the logs of a passkey registration have the right IDs", async () => {
    const app = await createTestApp({ logs: { requestEvent: true } })
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("start_passkey_registration"))
    const page = browser.openPage()

    const { identityVerificationSession } =
      await app.auth.validateRequestIdentityVerificationSessionToken(page)

    const { passkeyRegistrationSession } =
      await app.auth.validateRequestPasskeyRegistrationSessionToken(page)

    const tags = {
      identityVerificationSessionId: identityVerificationSession.id,
      passkeyRegistrationSessionId: passkeyRegistrationSession.id
    }

    expect(app.logs.at(-1)).toMatchObject({ event: "passkey_registration_started", tags })
    await verifyIdentityWithEmailCode(app, browser)

    expect(app.logs.at(-1)).toMatchObject({
      event: "identity_verification_email_code_verification_completed",
      tags
    })
  })

  test("errors are logged under the action that failed", async () => {
    const app = await createTestApp({ rateLimit: false })
    await app.database.close()
    const cookie = `a.${Buffer.alloc(32).toString("base64")}`

    const actions = [
      ["cancel_signup", "__Host-signup_session_token"],
      ["cancel_email_code_signin", "__Host-email_code_signin_session_token"],
      ["cancel_identity_verification", "__Host-auth_session_token"],
      ["cancel_email_address_update", "__Host-auth_session_token"],
      ["cancel_passkey_registration", "__Host-auth_session_token"],
      ["cancel_passkey_deletion", "__Host-auth_session_token"],
      ["cancel_auth_session_deletion", "__Host-auth_session_token"],
      ["cancel_account_deletion", "__Host-auth_session_token"],
      ["cancel_password_update", "__Host-auth_session_token"],
      ["cancel_password_reset", "__Host-password_reset_session_token"]
    ] as const

    for (const [action, cookieName] of actions) {
      const browser = app.openBrowser()
      browser.cookies.set(cookieName, cookie)

      const values =
        action === "cancel_auth_session_deletion" ? { authSessionDeletionSessionId: "a" } : {}

      expect(await browser.run(action, values as never)).toBe("unexpected_error")
      expect(app.logs.at(-1)).toMatchObject({ type: "action_internal_error", action })
    }
  })

  test("the second of two requests at once isn't an unexpected error", async () => {
    const app = await createTestApp()
    const passkey = createPasskey()

    const browsers = [app.openBrowser(), app.openBrowser()]

    for (const [index, browser] of browsers.entries()) {
      await verifySignupEmailAddress(app, browser, `user${index}@example.com`)
      const credential = await createSignupPasskeyCredential(app, browser, passkey)
      await expectOk(browser.run("set_signup_passkey_webauthn_credential", credential))
    }

    const results = await Promise.all(
      browsers.map((browser) => browser.run("set_signup_passkey_name", { passkeyName: "Laptop" }))
    )

    expect(results.filter((result) => result === "ok")).toHaveLength(1)
    expect(results).not.toContain("unexpected_error")
    expect(await app.database.count("passkey")).toBe(1)
  })
})

describe("a notice that can't be sent doesn't fail the action", () => {
  type Case = [EmailType, string, (app: TestApp, browser: Browser) => Promise<string>]

  const signInWithEmailCode = async (app: TestApp, browser: Browser) => {
    await expectOk(browser.run("start_email_code_signin", { emailAddress }))
    const emailCode = app.lastCode("sendSigninEmailCode")
    return await browser.run("verify_email_code_signin_email_code", { emailCode })
  }

  const cases: Case[] = [
    [
      "sendSignedInNotificationEmail",
      "sign_in",
      (_, browser) => browser.run("sign_in", { emailAddress, password })
    ],
    ["sendSignedInNotificationEmail", "verify_email_code_signin_email_code", signInWithEmailCode],
    [
      "sendSignedInNotificationEmail",
      "verify_passkey_signin_webauthn_signature",
      async (app, browser) => {
        const passkey = createPasskey()
        await registerPasskey(app, browser, passkey)
        const { id, challenge } = await app.auth.createPasskeySigninAttempt()

        return await browser.run("verify_passkey_signin_webauthn_signature", {
          passkeySigninAttemptId: id,
          ...passkey.sign(challenge)
        })
      }
    ],
    [
      "sendEmailAddressUpdatedNotificationEmail",
      "verify_email_address_update_new_email_address_verification_code",
      async (app, browser) => {
        await expectOk(browser.run("start_email_address_update"))
        await expectOk(browser.run("verify_email_address_update_user_password", { password }))

        await expectOk(
          browser.run("set_email_address_update_new_email_address", {
            newEmailAddress: "new@example.com"
          })
        )

        return await browser.run(
          "verify_email_address_update_new_email_address_verification_code",
          {
            verificationCode: app.lastCode(
              "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail"
            )
          }
        )
      }
    ],
    [
      "sendPasskeyRegisteredNotificationEmail",
      "set_passkey_registration_passkey_name",
      async (app, browser) => {
        await registerPasskey(app, browser)
        return "ok"
      }
    ],
    [
      "sendPasskeyDeletedNotificationEmail",
      "confirm_passkey_deletion",
      async (app, browser) => {
        const passkeyId = await registerPasskey(app, browser)
        await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
        await verifyIdentityWithEmailCode(app, browser)
        return await browser.run("confirm_passkey_deletion")
      }
    ],
    [
      "sendPasswordUpdatedEmail",
      "set_password_update_new_password",
      async (_, browser) => {
        await expectOk(browser.run("start_password_update"))
        await expectOk(browser.run("verify_password_update_user_password", { password }))
        return await browser.run("set_password_update_new_password", { newPassword })
      }
    ],
    [
      "sendPasswordUpdatedEmail",
      "set_password_reset_new_password",
      async (app, browser) => {
        await expectOk(browser.run("start_password_reset", { emailAddress }))
        const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")
        await expectOk(browser.run("verify_password_reset_email_code", { emailCode }))
        return await browser.run("set_password_reset_new_password", { newPassword })
      }
    ]
  ]

  test.each(cases)("%s in %s", async (type, action, run) => {
    const app = await createTestApp({ logs: { requestEmail: true } })
    const browser = app.openBrowser()
    await signUp(app, browser)
    app.failingMessages.add(type)
    app.logs.length = 0

    expect(await run(app, browser)).toBe("ok")
    await app.auth.validateRequestAuthSessionToken(browser.openPage())

    expect(app.logs.at(-1)).toMatchObject({
      type: "action_internal_error",
      action,
      message: expect.stringContaining("the email provider is down")
    })
  })
})

describe("changed to follow his book", () => {
  test("a password reset can be used once", async () => {
    const app = await createTestApp()
    await signUp(app, app.openBrowser())
    const browser = app.openBrowser()
    await expectOk(browser.run("start_password_reset", { emailAddress }))

    await expectOk(
      browser.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    )

    const token = browser.cookies.get("__Host-password_reset_session_token")!
    await expectOk(browser.run("set_password_reset_new_password", { newPassword }))
    browser.cookies.set("__Host-password_reset_session_token", token)

    expect(await browser.run("set_password_reset_new_password", { newPassword: password })).toBe(
      "invalid_password_reset_session_token"
    )
  })

  test("email domains can't contain underscores", async () => {
    const app = await createTestApp()
    const browser = app.openBrowser()

    expect(await browser.run("start_signup", { emailAddress: "user@my_site.com" })).toBe(
      "invalid_email_address"
    )

    expect(await browser.run("start_signup", { emailAddress: "my_user@my-site.com" })).toBe("ok")
  })
})

test("an account without a password can add one with a password reset", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  const userId = await signUp(app, browser, { password: null })
  await expectOk(browser.run("start_password_reset", { emailAddress }))

  await expectOk(
    browser.run("verify_password_reset_email_code", {
      emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
    })
  )

  await expectOk(browser.run("set_password_reset_new_password", { newPassword }))
  expect((await app.auth.getUser(userId)).passwordHash).not.toBeNull()

  expect(await app.openBrowser().run("sign_in", { emailAddress, password: newPassword })).toBe("ok")
})

test("a password-only app can cancel before you enter your password", async () => {
  const app = await createTestApp({ methods: ["password"] })
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("start_email_address_update"))
  expect(await browser.run("cancel_email_address_update")).toBe("ok")
  await expectOk(browser.run("start_account_deletion"))
  expect(await browser.run("cancel_account_deletion")).toBe("ok")
  await expectOk(browser.run("start_auth_session_deletion", { allOtherDevices: true }))

  expect(
    await browser.run("cancel_auth_session_deletion", getAuthSessionDeletionValues(browser))
  ).toBe("ok")
})

test("an app with passwords and OAuth cancels the identity check too", async () => {
  const app = await createTestApp({ methods: ["password", "oauth"] })
  const browser = app.openBrowser()
  await signUp(app, browser)

  for (const flow of ["email_address_update", "account_deletion"] as const) {
    await expectOk(browser.run(`start_${flow}`))
    expect(await browser.run(`cancel_${flow}`)).toBe("identity_not_verified")
    await expectOk(browser.run("cancel_identity_verification"))
    expect([...browser.cookies.keys()]).toEqual(["__Host-auth_session_token"])
    expect(await app.database.countOperations(flow)).toBe(0)
  }
})

test("a new email address can be sent its code again after the first one fails", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("start_email_address_update"))
  await expectOk(browser.run("verify_email_address_update_user_password", { password }))
  const action = "set_email_address_update_new_email_address"
  const newEmailAddress = "new@example.com"
  const email = "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail"
  app.failingMessages.add(email)
  expect(await browser.run(action, { newEmailAddress })).toBe("unexpected_error")
  app.failingMessages.delete(email)
  expect(await browser.run(action, { newEmailAddress })).toBe("new_email_address_already_set")

  await expectOk(browser.run("send_email_address_update_new_email_address_verification_code"))

  expect(
    await browser.run("verify_email_address_update_new_email_address_verification_code", {
      verificationCode: app.lastCode(email)
    })
  ).toBe("ok")
})

test("passkeys are checked against the address of the request", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser({ baseURL: "https://other.example" })
  const passkey = createPasskey({ origin: "https://other.example" })
  await signUp(app, browser, { passkey })
  const { id, challenge } = await app.auth.createPasskeySigninAttempt()

  expect(
    await browser.run("verify_passkey_signin_webauthn_signature", {
      passkeySigninAttemptId: id,
      ...createPasskey().sign(challenge)
    })
  ).toBe("passkey_not_found")

  expect(
    await browser.run("verify_passkey_signin_webauthn_signature", {
      passkeySigninAttemptId: id,
      ...passkey.sign(challenge)
    })
  ).toBe("ok")
})

test("passkeys work behind a proxy that handles HTTPS", async () => {
  const app = await createTestApp()

  const browser = app.openBrowser({
    baseURL: "http://example.com",
    headers: { Origin: "https://example.com" }
  })

  const passkey = createPasskey()
  await signUp(app, browser, { passkey })
  const { id, challenge } = await app.auth.createPasskeySigninAttempt()

  expect(
    await browser.run("verify_passkey_signin_webauthn_signature", {
      passkeySigninAttemptId: id,
      ...passkey.sign(challenge)
    })
  ).toBe("ok")

  expect(browser.setCookies[0]).toContain("; Secure")
})

test("names a passkey after its password manager or device", async () => {
  const app = await createTestApp()
  const googlePasswordManager = Buffer.from("6puNZk0BHSE85La0jLV11A==", "base64")

  expect(app.auth.getWebauthnAuthenticatorName(googlePasswordManager)).toBe(
    "Google Password Manager"
  )

  expect(app.auth.getWebauthnAuthenticatorName(Buffer.alloc(16))).toBeNull()
  expect(app.auth.getWebauthnAuthenticatorName(Buffer.from("toString", "base64"))).toBeNull()
})

test("an expired cleanup never touches accounts, however old", async () => {
  const app = await createTestApp()
  await signUp(app, app.openBrowser())
  advanceTime(1000 * 24 * hour)
  await app.auth.cleanDatabase()
  expect(await app.database.count("user")).toBe(1)
  vi.useRealTimers()
})
