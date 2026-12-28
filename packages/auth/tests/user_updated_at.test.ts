import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest"
import { AuthDatabase } from "../src/database"
import type { OAuthUser } from "../src/index"
import {
  completeEmailAddressUpdate,
  getEmailAddressUpdateSession
} from "../src/email_address_update"
import { completePasswordReset } from "../src/password_reset"
import { completePhoneNumberUpdate, getPhoneNumberUpdateSession } from "../src/phone_number_update"
import { createSharedServer, type Server } from "../src/server"
import { getUser } from "../src/user"
import { completeUsernameUpdate } from "../src/username_update"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  connectOAuthAccount,
  createTestApp,
  day,
  expectOk,
  generateRecoveryCodes,
  getUserId,
  minute,
  newPassword,
  openCallback,
  password,
  registerAccountRecoveryPasskey,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startOAuthSignin,
  type TestApp,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifySignupEmailAddress,
  verifySignupPhoneNumber,
  getTwoFactorDeletionValues
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase
} from "./helpers/databases"
import { createPasskey, type TestPasskey } from "./helpers/passkey"
import { getTOTP, verifySecondStep, verifyTwoFactorRegistration } from "./helpers/two_factor"

const emailAddress = "user@example.com"
const newEmailAddress = "new@example.com"
const phoneNumber = "+14155550123"
const newPhoneNumber = "+14155550199"
const signedUpAt = new Date("2027-01-01")

describe.each([
  ["SQLite", createSQLiteDatabase, undefined],
  ["D1", createDrizzleD1Database, { plural: true, camelCase: true }],
  ["Postgres", createDrizzlePostgresDatabase, undefined]
])("on %s", (_, createDatabase, names) => {
  let app: TestApp

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: signedUpAt })

    app = await createTestApp({
      methods: allMethodsWithOAuth,
      allowPasskeyOnly: true,
      twoFactor: { methods: ["email_code", "totp"], allowRememberDevice: true },
      phoneNumber: true,
      username: true,
      rateLimit: false,
      createDatabase,
      names
    })
  })

  afterEach(() => app.database.close())

  // Runs everything at one later time, so the timestamp shows whether any of it changed the user.
  async function getChange(userId: string, run: () => Promise<unknown>) {
    const server = createServer()
    const before = await getUser(server, userId)
    advanceTime(minute)
    await run()
    const after = await getUser(server, userId)
    expect(after.createdAt).toEqual(signedUpAt)
    return { before, after }
  }

  async function expectChanged(userId: string, run: () => Promise<unknown>): Promise<void> {
    const { before, after } = await getChange(userId, run)
    expect(after.updatedAt).toEqual(new Date())
    expect({ ...after, updatedAt: null }).not.toEqual({ ...before, updatedAt: null })
  }

  async function expectUnchanged(userId: string, run: () => Promise<unknown>): Promise<void> {
    const { before, after } = await getChange(userId, run)
    expect(after).toEqual(before)
  }

  // To run one part of an action, with something else in between.
  function createServer(): Server {
    const send = async () => {}

    const shared = createSharedServer({
      database: app.database.database,
      username: {},
      emailAddress: {
        sendSignupEmailAddressVerificationCodeEmail: send,
        sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
        sendIdentityVerificationEmailCode: send
      },
      phoneNumber: {
        sendSignupPhoneNumberVerificationCode: send,
        sendPhoneNumberUpdateNewPhoneNumberVerificationCode: send,
        sendIdentityVerificationPhoneCode: send
      },
      passkey: { allowPasskeyOnly: true },
      password: {
        sendPasswordResetEmailCodeEmail: send,
        twoFactor: { sendTwoFactorEmailCode: send }
      }
    })

    return { ...shared, ipAddress: null, ipCountry: null, userAgent: null } as Server
  }

  async function startVerified(
    browser: Browser,
    action:
      | "start_email_address_update"
      | "start_phone_number_update"
      | "start_username_update"
      | "start_password_update"
      | "start_two_factor_registration"
      | "start_two_factor_deletion"
  ): Promise<void> {
    await expectOk(browser.run(action))

    // Use the current password so this also works for removal.
    if (action === "start_password_update") {
      await expectOk(browser.run("verify_password_update_user_password", { password }))
    } else {
      await verifyIdentityWithEmailCode(app, browser)
    }
  }

  async function updateEmailAddress(browser: Browser, value: string): Promise<void> {
    await startVerified(browser, "start_email_address_update")

    await expectOk(
      browser.run("set_email_address_update_new_email_address", { newEmailAddress: value })
    )

    await expectOk(
      browser.run("verify_email_address_update_new_email_address_verification_code", {
        verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
      })
    )
  }

  async function updatePhoneNumber(browser: Browser, value: string): Promise<void> {
    await startVerified(browser, "start_phone_number_update")

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: value })
    )

    await expectOk(
      browser.run("verify_phone_number_update_new_phone_number_verification_code", {
        verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
      })
    )
  }

  async function resetPassword(browser: Browser): Promise<void> {
    await expectOk(browser.run("start_password_reset", { emailAddress }))

    await expectOk(
      browser.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    )
  }

  async function signInWithPasskey(browser: Browser, passkey: TestPasskey): Promise<void> {
    const { id, challenge } = await app.auth.createPasskeySigninAttempt()

    await expectOk(
      browser.run("verify_passkey_signin_webauthn_signature", {
        passkeySigninAttemptId: id,
        ...passkey.sign(challenge)
      })
    )
  }

  test.each<[string, (browser: Browser) => Promise<unknown>]>([
    ["a password", (browser) => signUp(app, browser)],
    ["a passkey", (browser) => signUp(app, browser, { passkey: createPasskey() })],
    ["an email code", (browser) => signUp(app, browser, { password: null })],
    [
      "a phone number",
      async (browser) => {
        await verifySignupPhoneNumber(app, browser, phoneNumber)
        await expectOk(browser.run("complete_signup_without_passkey_registration"))
      }
    ],
    [
      "a provider",
      (browser) =>
        expectOk(signInWithOAuth(app, browser, { name: "Ada", picture: "https://acme.test/a.png" }))
    ]
  ])("a new user with %s was updated when they were created", async (_, run) => {
    // Both are in whole seconds.
    vi.setSystemTime(signedUpAt.getTime() + 999)
    const browser = app.openBrowser()
    await run(browser)
    const user = await app.auth.getUser(await getUserId(app, browser))
    expect(user.createdAt).toEqual(signedUpAt)
    expect(user.updatedAt).toEqual(signedUpAt)
  })

  test("a finished sign-up is dated when it finished", async () => {
    const browser = app.openBrowser()
    await verifySignupEmailAddress(app, browser, emailAddress)
    advanceTime(minute)
    await expectOk(browser.run("set_signup_password", { password }))
    const user = await app.auth.getUser(await getUserId(app, browser))
    expect(user.updatedAt).toEqual(new Date(signedUpAt.getTime() + minute))
    expect(user.createdAt).toEqual(user.updatedAt)
  })

  test("changes with the email address, phone number and username", async () => {
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await expectChanged(userId, () => updateEmailAddress(browser, newEmailAddress))
    await expectChanged(userId, () => updatePhoneNumber(browser, phoneNumber))
    await expectChanged(userId, () => updatePhoneNumber(browser, newPhoneNumber))

    const setUsername = (username: string) => expectOk(browser.run("set_username", { username }))
    await expectChanged(userId, () => setUsername("davey"))
    await expectUnchanged(userId, () => setUsername("davey"))
    await expectChanged(userId, () => setUsername("Davey"))
    await expectUnchanged(userId, () => setUsername("Davey"))

    await expectChanged(userId, async () => {
      await startVerified(browser, "start_username_update")
      await expectOk(browser.run("set_username_update_new_username", { newUsername: "Ada" }))
    })

    await expectChanged(userId, async () => {
      await startVerified(browser, "start_username_update")
      await expectOk(browser.run("set_username_update_new_username", { newUsername: null }))
    })

    await expectChanged(userId, async () => {
      await startVerified(browser, "start_phone_number_update")

      await expectOk(
        browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: null })
      )
    })

    await expectOk(signInWithOAuth(app, app.openBrowser(), { emailAddress: newEmailAddress }))

    await expectChanged(userId, async () => {
      await startVerified(browser, "start_email_address_update")

      await expectOk(
        browser.run("set_email_address_update_new_email_address", { newEmailAddress: null })
      )
    })
  })

  test("changes with the password", async () => {
    let browser = app.openBrowser()
    const userId = await signUp(app, browser)

    await expectChanged(userId, async () => {
      await startVerified(browser, "start_password_update")
      await expectOk(browser.run("set_password_update_new_password", { newPassword }))
    })

    const resetBrowser = app.openBrowser()
    await expectUnchanged(userId, () => resetPassword(resetBrowser))

    await expectChanged(userId, () =>
      expectOk(resetBrowser.run("set_password_reset_new_password", { newPassword: password }))
    )

    browser = resetBrowser

    await expectChanged(userId, async () => {
      await startVerified(browser, "start_password_update")
      await expectOk(browser.run("set_password_update_new_password", { newPassword: null }))
    })

    await expectChanged(userId, async () => {
      await expectOk(browser.run("start_password_update"))
      await verifyIdentityWithEmailCode(app, browser)
      await expectOk(browser.run("set_password_update_new_password", { newPassword }))
    })
  })

  test("changes with the two-step verification method, but not its credentials", async () => {
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    let totpKey = ""

    await expectChanged(userId, async () => {
      await startVerified(browser, "start_two_factor_registration")
      await verifyTwoFactorRegistration(app, browser, "email_code")
    })

    // From here on, an identity check takes both steps.
    const startWithTwoSteps = async (action: "start_two_factor_registration") => {
      await expectOk(browser.run(action))
      await expectOk(browser.run("verify_identity_verification_user_password", { password }))

      if (totpKey === "") {
        await verifyIdentityWithEmailCode(app, browser)
      } else {
        await expectOk(browser.run("verify_identity_verification_totp", { totp: getTOTP(totpKey) }))
      }
    }

    await expectUnchanged(userId, async () => {
      await startWithTwoSteps("start_two_factor_registration")
      await verifyTwoFactorRegistration(app, browser, "email_code")
    })

    // The first method turned it on, so another one changes nothing in the user's row.
    await expectUnchanged(userId, async () => {
      await startWithTwoSteps("start_two_factor_registration")

      ;({ totpKey } = await verifyTwoFactorRegistration(app, browser, "totp"))
    })

    await expectUnchanged(userId, async () => {
      const visitor = app.openBrowser()
      expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
      await expectOk(verifySecondStep(app, visitor, "totp", totpKey, { rememberDevice: true }))
    })

    // Another app gets another key.
    const readApp = async () =>
      await app.database.query("SELECT * FROM two_factor WHERE method = 'totp'")

    const previousApp = await readApp()
    expect(previousApp).toHaveLength(1)

    await expectUnchanged(userId, async () => {
      await startWithTwoSteps("start_two_factor_registration")

      ;({ totpKey } = await verifyTwoFactorRegistration(app, browser, "totp"))
    })

    expect(await readApp()).not.toEqual(previousApp)

    const removeMethod = async (twoFactorMethod: "email_code" | "totp") => {
      await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod }))
      await expectOk(browser.run("verify_identity_verification_user_password", { password }))
      await expectOk(browser.run("verify_identity_verification_totp", { totp: getTOTP(totpKey) }))

      await expectOk(
        browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser))
      )
    }

    await expectUnchanged(userId, () => removeMethod("email_code"))
    // The last one turns it off.
    await expectChanged(userId, () => removeMethod("totp"))
  })

  test("changes with passkey-only sign-in, but not with passkeys or recovery codes", async () => {
    let browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const passkey = createPasskey()
    let passkeyId = ""
    let recoveryCodes: string[] = []

    await expectUnchanged(userId, async () => {
      passkeyId = await registerPasskey(app, browser, passkey)
      await expectOk(browser.run("rename_passkey", { passkeyId, passkeyName: "Laptop" }))
      recoveryCodes = await generateRecoveryCodes(app, browser)
    })

    await expectChanged(userId, () => updatePasskeyOnly(app, browser, passkey, true))

    await expectUnchanged(userId, async () => {
      const visitor = app.openBrowser()
      await signInWithPasskey(visitor, passkey)
      expect(await visitor.run("sign_in", { emailAddress, password })).toBe("passkey_required")
    })

    const recoveredPasskey = createPasskey()

    await expectUnchanged(userId, async () => {
      await expectOk(browser.run("start_account_recovery", { recoveryCode: recoveryCodes[0]! }))
      await registerAccountRecoveryPasskey(app, browser, recoveredPasskey)
      await expectOk(browser.run("set_account_recovery_passkey_name", { passkeyName: "Phone" }))
    })

    await expectChanged(userId, () => updatePasskeyOnly(app, browser, recoveredPasskey, false))

    await expectUnchanged(userId, async () => {
      const [oldPasskey] = await app.auth.getUserPasskeys(userId)
      await expectOk(browser.run("start_passkey_deletion", { passkeyId: oldPasskey!.id }))
      await verifyIdentityWithEmailCode(app, browser)
      await expectOk(browser.run("confirm_passkey_deletion"))
    })
  })

  test("doesn't change when someone signs in, stays signed in or signs out", async () => {
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)

    await expectUnchanged(userId, async () => {
      const visitor = app.openBrowser()
      await expectOk(visitor.run("sign_in", { emailAddress, password }))
      await expectOk(visitor.run("start_email_code_signin", { emailAddress }))

      await expectOk(
        visitor.run("verify_email_code_signin_email_code", {
          emailCode: app.lastCode("sendSigninEmailCode")
        })
      )

      await expectOk(visitor.run("sign_out"))
      expect(await visitor.run("sign_in", { emailAddress, password: newPassword })).not.toBe("ok")
    })

    await expectUnchanged(userId, async () => {
      advanceTime(day)
      const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
      expect(session.updatedAt).toEqual(new Date())
    })

    await expectUnchanged(userId, () => app.auth.deleteUserSessions(userId))
    await expectUnchanged(userId, () => app.auth.cleanDatabase())
  })

  test("doesn't change when a change fails or is cancelled", async () => {
    const browser = app.openBrowser()
    const userId = await signUp(app, browser, { password: null })
    await expectOk(browser.run("set_username", { username: "ada" }))
    await signUp(app, app.openBrowser(), { emailAddress: "other@example.com" })

    // This gets as far as locking the user, and then nothing else would let them sign in.
    await expectUnchanged(userId, async () => {
      await startVerified(browser, "start_email_address_update")

      expect(
        await browser.run("set_email_address_update_new_email_address", { newEmailAddress: null })
      ).toBe("last_signin_method")
    })

    await expectUnchanged(userId, async () => {
      await startVerified(browser, "start_email_address_update")

      expect(
        await browser.run("set_email_address_update_new_email_address", {
          newEmailAddress: "other@example.com"
        })
      ).toBe("email_address_already_used")

      await expectOk(browser.run("set_email_address_update_new_email_address", { newEmailAddress }))

      expect(
        await browser.run("verify_email_address_update_new_email_address_verification_code", {
          verificationCode: "00000000"
        })
      ).not.toBe("ok")

      await expectOk(browser.run("cancel_email_address_update"))
    })

    await expectUnchanged(userId, async () => {
      await expectOk(browser.run("start_username_update"))

      expect(await browser.run("set_username_update_new_username", { newUsername: "Davey" })).toBe(
        "identity_not_verified"
      )

      const resetBrowser = app.openBrowser()
      await resetPassword(resetBrowser)
      await expectOk(resetBrowser.run("cancel_password_reset"))
    })
  })

  test("changes when a provider fills in a name or picture, and only then", async () => {
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)

    const connect = async (id: string, user: Partial<OAuthUser>) =>
      await expectOk(connectOAuthAccount(app, browser, { id, ...user }))

    const signIn = async (user: Partial<OAuthUser>) =>
      await expectOk(signInWithOAuth(app, app.openBrowser(), { id: "1", ...user }))

    await expectUnchanged(userId, () => connect("1", {}))
    await expectUnchanged(userId, () => signIn({ name: "", picture: "" }))
    await expectUnchanged(userId, () => signIn({ name: null, picture: null }))

    // A cancelled sign-in saves nothing.
    await expectUnchanged(userId, async () => {
      const visitor = app.openBrowser()
      const authorizationURL = await startOAuthSignin(visitor)
      await expectOk(visitor.run("cancel_oauth_signin"))
      const callbackURL = app.provider.authorize(authorizationURL, { id: "1", name: "Grace" })
      expect(await openCallback(visitor, callbackURL).catch(() => "error")).not.toBe("ok")
    })

    await expectChanged(userId, () => signIn({ name: "Ada" }))
    await expectUnchanged(userId, () => signIn({ name: "Grace" }))

    await expectChanged(userId, () =>
      connect("2", { name: "Grace", picture: "https://acme.test/a.png" })
    )

    await expectUnchanged(userId, () =>
      signIn({ name: "Grace", picture: "https://acme.test/b.png" })
    )

    await expectUnchanged(userId, () =>
      connect("3", { name: "Grace", picture: "https://acme.test/b.png" })
    )

    expect(await app.auth.getUser(userId)).toMatchObject({
      name: "Ada",
      picture: "https://acme.test/a.png"
    })

    await expectUnchanged(userId, async () => {
      const [account] = await app.auth.getUserOAuthAccounts(userId)
      await app.auth.getOAuthUser(account!.id)

      await expectOk(
        browser.run("start_oauth_account_disconnection", { oauthAccountId: account!.id })
      )

      await verifyIdentityWithEmailCode(app, browser)
      await expectOk(browser.run("confirm_oauth_account_disconnection"))
    })

    // They cleared both themselves.
    await app.database.query("UPDATE user SET name = NULL, picture = NULL")
    const [account] = await app.auth.getUserOAuthAccounts(userId)

    await expectChanged(userId, () => app.auth.getOAuthUser(account!.id))
  })

  test("a password reset is dated after its slow hashing", async () => {
    const server = createServer()
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const resetBrowser = app.openBrowser()
    await resetPassword(resetBrowser)

    const { passwordResetSession } = await app.auth.validateRequestPasswordResetToken(
      resetBrowser.openPage()
    )

    await expectChanged(userId, async () => {
      const reset = completePasswordReset(server, passwordResetSession.id, userId, newPassword)
      advanceTime(minute)
      await reset
    })
  })

  test("doesn't go back when a later change was saved first", async () => {
    const transaction = AuthDatabase.prototype.transaction
    let savedLater = false

    // Every change of the user has to wait for another one, which starts and finishes after it.
    const spy = vi.spyOn(AuthDatabase.prototype, "transaction").mockImplementation(async function (
      this: AuthDatabase,
      steps
    ) {
      if (
        steps.some((step) => "update" in step && step.update === "user" && "updatedAt" in step.set)
      ) {
        advanceTime(minute)

        await app.database.query(
          `UPDATE user SET updated_at = ${Math.floor(Date.now() / 1000)} WHERE email_address IS NOT NULL OR phone_number IS NOT NULL OR username IS NOT NULL`
        )

        savedLater = true
      }

      return await transaction.call(this, steps)
    })

    onTestFinished(() => spy.mockRestore())

    const expectLaterTime = async (userId: string, run: () => Promise<unknown>) => {
      savedLater = false
      await expectChanged(userId, run)
      expect(savedLater).toBe(true)
    }

    let browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const passkey = createPasskey()
    await registerPasskey(app, browser, passkey)
    await generateRecoveryCodes(app, browser)

    await expectLaterTime(userId, () =>
      expectOk(connectOAuthAccount(app, browser, { id: "1", name: "Ada" }))
    )

    await expectLaterTime(userId, () => updatePasskeyOnly(app, browser, passkey, true))
    await expectLaterTime(userId, () => updatePasskeyOnly(app, browser, passkey, false))
    await expectLaterTime(userId, () => updateEmailAddress(browser, newEmailAddress))
    await expectLaterTime(userId, () => updateEmailAddress(browser, emailAddress))
    await expectLaterTime(userId, () => updatePhoneNumber(browser, phoneNumber))

    await expectLaterTime(userId, () =>
      expectOk(browser.run("set_username", { username: "davey" }))
    )

    for (const newUsername of ["Ada", null]) {
      await expectLaterTime(userId, async () => {
        await startVerified(browser, "start_username_update")
        await expectOk(browser.run("set_username_update_new_username", { newUsername }))
      })
    }

    await expectLaterTime(userId, async () => {
      await startVerified(browser, "start_two_factor_registration")
      await verifyTwoFactorRegistration(app, browser, "email_code")
    })

    await expectLaterTime(userId, async () => {
      await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod: "email_code" }))
      await expectOk(browser.run("verify_identity_verification_user_password", { password }))
      await verifyIdentityWithEmailCode(app, browser)

      await expectOk(
        browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser))
      )
    })

    for (const value of [newPassword, null]) {
      await expectLaterTime(userId, async () => {
        await expectOk(browser.run("start_password_update"))

        await expectOk(browser.run("verify_password_update_user_password", { password }))

        await expectOk(browser.run("set_password_update_new_password", { newPassword: value }))
      })

      if (value !== null) {
        const resetBrowser = app.openBrowser()
        await resetPassword(resetBrowser)

        await expectLaterTime(userId, () =>
          expectOk(resetBrowser.run("set_password_reset_new_password", { newPassword: password }))
        )

        browser = resetBrowser
      }
    }

    await expectLaterTime(userId, async () => {
      await startVerified(browser, "start_phone_number_update")

      await expectOk(
        browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: null })
      )
    })

    await expectLaterTime(userId, async () => {
      await startVerified(browser, "start_email_address_update")

      await expectOk(
        browser.run("set_email_address_update_new_email_address", { newEmailAddress: null })
      )
    })
  })

  // The actions check whether the new value is taken, but another request can save it after that.
  test("doesn't change when the same value was saved in the meantime", async () => {
    const server = createServer()
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await expectOk(browser.run("set_username", { username: "ada" }))
    await startVerified(browser, "start_email_address_update")
    await expectOk(browser.run("set_email_address_update_new_email_address", { newEmailAddress }))
    await startVerified(browser, "start_phone_number_update")
    await expectOk(browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber }))
    await startVerified(browser, "start_username_update")
    const page = browser.openPage()

    await app.database.query(
      `UPDATE user SET email_address = '${newEmailAddress}', phone_number = '${newPhoneNumber}', username = 'davey', display_username = 'Davey'`
    )

    // Both signed in with what was just saved.
    const emailVisitor = app.openBrowser()
    await expectOk(emailVisitor.run("start_email_code_signin", { emailAddress: newEmailAddress }))
    const emailCode = app.lastCode("sendSigninEmailCode")
    const phoneVisitor = app.openBrowser()

    await expectOk(phoneVisitor.run("start_phone_code_signin", { phoneNumber: newPhoneNumber }))

    const phoneCode = app.lastCode("sendSigninPhoneCode")

    await expectUnchanged(userId, async () => {
      const {
        emailAddressUpdateSession: { id }
      } = await app.auth.validateRequestEmailAddressUpdateSessionToken(page)

      const emailAddressUpdateSession = await getEmailAddressUpdateSession(server, id)

      await completeEmailAddressUpdate(
        server,
        emailAddressUpdateSession,
        userId,
        emailAddressUpdateSession.newEmailAddressVerificationCodeHash!
      )
    })

    await expectUnchanged(userId, async () => {
      const {
        phoneNumberUpdateSession: { id }
      } = await app.auth.validateRequestPhoneNumberUpdateSessionToken(page)

      const phoneNumberUpdateSession = await getPhoneNumberUpdateSession(server, id)

      await completePhoneNumberUpdate(
        server,
        phoneNumberUpdateSession,
        userId,
        phoneNumberUpdateSession.newPhoneNumberVerificationCodeHash!
      )
    })

    await expectUnchanged(userId, async () => {
      const { usernameUpdateSession } =
        await app.auth.validateRequestUsernameUpdateSessionToken(page)

      await completeUsernameUpdate(server, usernameUpdateSession.id, userId, "Davey")
    })

    await expectOk(emailVisitor.run("verify_email_code_signin_email_code", { emailCode }))
    await expectOk(phoneVisitor.run("verify_phone_code_signin_phone_code", { phoneCode }))
  })
})
