import { expect, expectTypeOf, test } from "vitest"
import type { DatabaseAdapter } from "../src/adapters"
import { createAuth, type OAuthProvider, type OAuthUser, type SessionOptions } from "../src/index"
import { createAuthClient } from "../src/client"

test("a typed client suggests only configured actions", () => {
  const check = async (
    database: DatabaseAdapter,
    oauthProvider: OAuthProvider,
    oauthUser: OAuthUser
  ) => {
    const send = async () => {}

    const phoneNumber = {
      sendCode: send
    }

    // @ts-expect-error unknown configuration options remain errors
    createAuth({ database, phoneNumber, signinCode: { phoneNumber: true }, passkeys: {} })

    const signinCode = { phoneNumber: true }
    // @ts-expect-error seconds, not a string
    createAuth({ database, phoneNumber, signinCode, session: { expiresIn: "1h" } })
    // @ts-expect-error unknown session options remain errors
    createAuth({ database, phoneNumber, signinCode, session: { duration: 60 } })

    const appOptions = {
      database,
      phoneNumber,
      signinCode: { phoneNumber: true },
      appName: "Test"
    }

    createAuth(appOptions)

    const auth = createAuth({
      database,
      phoneNumber,
      signinCode: { phoneNumber: true },
      passkey: { enabled: false }
    })

    const client = createAuthClient<typeof auth>()
    await client.sendAction("start_phone_code_signin", { phoneNumber: "+14155550123" })
    await client.sendAction("sign_out")
    await client.sendAction("start_session_deletion", { sessionId: "a" })
    await client.sendAction("start_session_deletion", { allOtherDevices: true })
    await client.sendAction("confirm_session_deletion", { sessionDeletionSessionId: "a" })
    // @ts-expect-error say which one the user was shown
    await client.sendAction("confirm_session_deletion")
    // @ts-expect-error say which one the user was shown
    await client.sendAction("confirm_session_deletion", {})

    await client.sendAction("start_session_deletion", {
      sessionId: "a",
      // @ts-expect-error one session or all others, not both
      allOtherDevices: true
    })

    // @ts-expect-error choose what to sign out
    await client.sendAction("start_session_deletion", {})

    // @ts-expect-error no password method
    await client.sendAction("verify_session_deletion_user_password", {
      sessionDeletionSessionId: "a",
      password: "example"
    })

    // @ts-expect-error no email channel
    await client.sendAction("start_email_code_signin", { emailAddress: "hi@example.com" })
    // @ts-expect-error no password method
    await client.sendAction("start_password_reset", { phoneNumber: "+14155550123" })
    // @ts-expect-error passkeys are disabled
    await client.sendAction("start_passkey_signin")
    // @ts-expect-error passkeys are disabled
    await client.sendAction("rename_passkey", { passkeyId: "a", passkeyName: "Laptop" })
    // @ts-expect-error passkeys are disabled
    await client.sendAction("start_passkey_only_update", { passkeyOnly: true })
    // @ts-expect-error recovery codes need passkeys
    await client.sendAction("start_recovery_code_generation")
    // @ts-expect-error recovery codes need passkeys
    await client.sendAction("start_account_recovery", { recoveryCode: "A" })
    await client.sendAction("start_phone_number_update")

    await client.sendAction("set_phone_number_update_new_phone_number", {
      phoneNumberUpdateSessionId: "a",
      newPhoneNumber: null
    })

    // @ts-expect-error choose a new phone number or null
    await client.sendAction("set_phone_number_update_new_phone_number", {
      phoneNumberUpdateSessionId: "a"
    })

    // @ts-expect-error no email address
    await client.sendAction("set_email_address_update_new_email_address", {
      emailAddressUpdateSessionId: "a",
      newEmailAddress: null
    })

    // @ts-expect-error no password method
    await client.sendAction("set_password_update_new_password", {
      passwordUpdateSessionId: "a",
      newPassword: null
    })

    // @ts-expect-error usernames are off by default
    await client.sendAction("start_username_update")

    // @ts-expect-error no OAuth provider
    await client.sendAction("start_oauth_signin", {
      provider: "google",
      redirectURL: "/",
      errorURL: "/"
    })

    // @ts-expect-error application actions are off by default
    await client.sendAction("cancel_application_action", { operationId: "a" })

    const request = new Request("https://example.com")
    // @ts-expect-error there are no names to choose from
    await auth.startApplicationAction(request, { action: "export_data", operationId: "a" })

    const app = createAuth({
      database,
      phoneNumber,
      signinCode: { phoneNumber: true },
      oauth: { acme: { ...oauthProvider, getUser: async () => ({ ...oauthUser, plan: "pro" }) } },
      applicationActions: ["export_data", "delete_project"]
    })

    const operation = { action: "export_data", operationId: "a" } as const
    await app.startApplicationAction(request, operation)
    const completed = await app.completeApplicationAction(request, operation)
    expectTypeOf(completed).toEqualTypeOf<{ headers: Headers }>()
    const started = await app.startApplicationAction(request, { action: "export_data" })
    expectTypeOf(started).toEqualTypeOf<{ operationId: string; headers: Headers }>()
    // @ts-expect-error not in applicationActions
    await app.startApplicationAction(request, { action: "export" })
    // @ts-expect-error not a string
    await app.startApplicationAction(request, { action: "export_data", operationId: null })
    // @ts-expect-error not in applicationActions
    await app.startApplicationAction(request, { action: "export", operationId: "a" })
    // @ts-expect-error not in applicationActions
    await app.completeApplicationAction(request, { action: "export", operationId: "a" })
    // @ts-expect-error say which operation was verified
    await app.completeApplicationAction(request, { action: "export_data" })

    const { applicationActionSession } =
      await app.validateRequestApplicationActionSessionToken(request)

    expectTypeOf(applicationActionSession.action).toEqualTypeOf<"export_data" | "delete_project">()
    expectTypeOf((await app.getOAuthUser("a")).plan).toEqualTypeOf<string>()
    const appClient = createAuthClient<typeof app>()
    await appClient.sendAction("cancel_application_action", { operationId: "a" })

    for (const action of ["start_oauth_signin", "start_oauth_account_connection"] as const) {
      await appClient.sendAction(action, { provider: "acme" })
      await appClient.sendAction(action, { provider: "acme", redirectURL: "/account" })
      await appClient.sendAction(action, { provider: "acme", errorURL: "/sign-in" })
      await appClient.sendAction(action, { provider: "acme", redirectURL: "/", errorURL: "/" })
      // @ts-expect-error choose a provider
      await appClient.sendAction(action, { redirectURL: "/account" })
      // @ts-expect-error not a string
      await appClient.sendAction(action, { provider: "acme", redirectURL: null })
      // @ts-expect-error not a string
      await appClient.sendAction(action, { provider: "acme", errorURL: 1 })
    }

    const linkAction = "issue_identity_verification_oauth_authorization_url"
    const identityVerificationSessionId = "a"
    await appClient.sendAction(linkAction, { identityVerificationSessionId, provider: "acme" })
    // @ts-expect-error say which identity check the page shows
    await appClient.sendAction(linkAction, { provider: "acme" })
    // @ts-expect-error choose a provider
    await appClient.sendAction(linkAction, { identityVerificationSessionId })

    // @ts-expect-error no password method
    await appClient.sendAction("verify_application_action_user_password", {
      operationId: "a",
      password: "example"
    })

    // @ts-expect-error there is no client action that starts one
    await appClient.sendAction("start_application_action", { operationId: "a" })

    const names: string[] = ["export_data"]

    const widened = createAuth({
      database,
      phoneNumber,
      signinCode: { phoneNumber: true },
      applicationActions: names
    })

    await widened.startApplicationAction(request, { action: "anything", operationId: "a" })

    // @ts-expect-error usernames are off by default
    await client.sendAction("check_username_availability", { username: "Ada" })
    // @ts-expect-error usernames are off by default
    await client.sendAction("set_username", { username: "Ada" })

    const passwordOnly = createAuth({
      database,
      phoneNumber,
      password: { reset: { phoneNumber: true } }
    })

    const withoutNames = createAuthClient<typeof passwordOnly>()
    await withoutNames.sendAction("sign_in", { phoneNumber: "+14155550123", password: "example" })
    // @ts-expect-error username is not an identifier in this configuration
    await withoutNames.sendAction("sign_in", { username: "Ada", password: "example" })
    // @ts-expect-error a username cannot start a reset unless configured
    await withoutNames.sendAction("start_password_reset", { username: "Ada" })

    const mixed = createAuth({
      username: {},
      database,
      phoneNumber,
      emailAddress: {
        sendCode: send
      },
      signinCode: { emailAddress: true },
      password: { reset: { phoneNumber: true } }
    })

    const withPasskeys = createAuth({
      database,
      phoneNumber,
      signinCode: { phoneNumber: true },
      passkey: {}
    })

    const o = createAuthClient<typeof withPasskeys>()
    await o.sendAction("start_passkey_registration")
    await o.sendAction("rename_passkey", { passkeyId: "a", passkeyName: "Laptop" })
    // @ts-expect-error passkey-only accounts are off by default
    await o.sendAction("start_passkey_only_update", { passkeyOnly: true })
    // @ts-expect-error passkey-only accounts are off by default
    await o.sendAction("start_recovery_code_generation")
    // @ts-expect-error passkey-only accounts are off by default
    await o.sendAction("start_account_recovery", { recoveryCode: "A" })

    const withoutPasskeyOnly = createAuth({
      database,
      phoneNumber,
      signinCode: { phoneNumber: true },
      passkey: { allowPasskeyOnly: false }
    })

    // @ts-expect-error passkey-only accounts are off
    await createAuthClient<typeof withoutPasskeyOnly>().sendAction("cancel_account_recovery", {
      accountRecoverySessionId: "a"
    })

    const turnedOff = createAuth({
      database,
      phoneNumber,
      signinCode: { phoneNumber: true },
      passkey: { enabled: false, allowPasskeyOnly: true }
    })

    // @ts-expect-error passkeys are turned off
    await createAuthClient<typeof turnedOff>().sendAction("confirm_passkey_only_update", {
      passkeyOnlyUpdateSessionId: "a"
    })

    const withFlag = createAuth({
      database,
      phoneNumber,
      signinCode: { phoneNumber: true },
      passkey: { allowPasskeyOnly: Date.now() > 0 }
    })

    await createAuthClient<typeof withFlag>().sendAction("confirm_passkey_only_update", {
      passkeyOnlyUpdateSessionId: "a"
    })

    const withPasskeyOnly = createAuth({
      database,
      phoneNumber,
      signinCode: { phoneNumber: true },
      passkey: { allowPasskeyOnly: true }
    })

    const p = createAuthClient<typeof withPasskeyOnly>()
    await p.sendAction("rename_passkey", { passkeyId: "a", passkeyName: "Laptop" })
    await p.sendAction("start_passkey_only_update", { passkeyOnly: true })
    // @ts-expect-error choose whether to turn it on
    await p.sendAction("start_passkey_only_update")

    const generated = await p.sendAction("confirm_recovery_code_generation", {
      recoveryCodeGenerationSessionId: "a"
    })

    if (generated.ok) generated.values.recoveryCodes.join("\n")
    await p.sendAction("start_account_recovery", { recoveryCode: "A" })

    const m = createAuthClient<typeof mixed>()
    await m.sendAction("start_username_update")

    await m.sendAction("set_username_update_new_username", {
      usernameUpdateSessionId: "a",
      newUsername: null
    })

    await m.sendAction("set_username_update_new_username", {
      usernameUpdateSessionId: "a",
      newUsername: "Ada"
    })

    await m.sendAction("set_password_update_new_password", {
      passwordUpdateSessionId: "a",
      newPassword: null
    })

    await m.sendAction("set_email_address_update_new_email_address", {
      emailAddressUpdateSessionId: "a",
      newEmailAddress: null
    })

    const available = await m.sendAction("check_username_availability", { username: "Ada" })
    if (available.ok && available.values.available)
      await m.sendAction("set_username", { username: "Ada" })
    await m.sendAction("sign_in", { username: "Ada", password: "example" })
    await m.sendAction("start_password_reset", { username: "Ada" })
    // @ts-expect-error a username is chosen after signup
    await m.sendAction("start_signup", { username: "Ada" })
    // @ts-expect-error provide exactly one identifier
    await m.sendAction("start_password_reset", { username: "Ada", phoneNumber: "+14155550123" })
    await createAuthClient().sendAction("sign_in", { username: "Ada", password: "example" })
    await m.sendAction("start_email_code_signin", { emailAddress: "hi@example.com" })

    await m.sendAction("verify_password_reset_phone_code", {
      passwordResetSessionId: "a",
      phoneCode: "123456"
    })

    // @ts-expect-error reset by text only
    await m.sendAction("verify_password_reset_email_code", {
      passwordResetSessionId: "a",
      emailCode: "123456"
    })

    // @ts-expect-error sign-in by email only
    await m.sendAction("start_phone_code_signin", { phoneNumber: "+14155550123" })
  }

  expect(check).toBeTypeOf("function")
})

test("a typed client only completes a sign-up with a code when signinCode is configured", () => {
  const check = async (database: DatabaseAdapter, oauthProvider: OAuthProvider) => {
    const emailAddress = { sendCode: async () => {} }
    const phoneNumber = { sendCode: async () => {} }
    const contacts = { database, emailAddress, phoneNumber }
    const values = { signupSessionId: "a" }

    const byEmail = createAuth({ database, emailAddress, signinCode: true })
    const byText = createAuth({ database, phoneNumber, signinCode: true })

    const mixed = createAuth({
      ...contacts,
      signinCode: { emailAddress: true },
      password: { reset: { phoneNumber: true } },
      passkey: true
    })

    const withoutCodes = createAuth({
      ...contacts,
      password: { reset: { emailAddress: true } },
      passkey: true
    })

    const turnedOff = createAuth({
      ...contacts,
      password: { reset: { emailAddress: true } },
      signinCode: { enabled: false }
    })

    const oauthOnly = createAuth({ database, oauth: { acme: oauthProvider } })

    const e = createAuthClient<typeof byEmail>()
    await e.sendAction("complete_code_signup", values)
    // @ts-expect-error say which sign-up the page shows
    await e.sendAction("complete_code_signup")
    // @ts-expect-error the cookie has the token
    await e.sendAction("complete_code_signup", { signupSessionToken: "a" })
    // @ts-expect-error Pilcrow's name
    await e.sendAction("complete_signup_without_passkey_registration", values)

    await createAuthClient<typeof byText>().sendAction("complete_code_signup", values)
    await createAuthClient<typeof mixed>().sendAction("complete_code_signup", values)
    await createAuthClient().sendAction("complete_code_signup", values)
    // @ts-expect-error Pilcrow's name
    await createAuthClient().sendAction("complete_signup_without_passkey_registration", values)
    // @ts-expect-error no sign-in codes
    await createAuthClient<typeof withoutCodes>().sendAction("complete_code_signup", values)
    // @ts-expect-error sign-in codes are turned off
    await createAuthClient<typeof turnedOff>().sendAction("complete_code_signup", values)
    // @ts-expect-error nothing to send a code to
    await createAuthClient<typeof oauthOnly>().sendAction("complete_code_signup", values)
  }

  expect(check).toBeTypeOf("function")
})

test("a typed client suggests only the configured second steps", () => {
  const check = async (database: DatabaseAdapter) => {
    const send = async () => {}

    const emailAddress = {
      sendCode: send
    }

    const phoneNumber = {
      sendCode: send
    }

    const totp = { issuer: "Example", encryptionKey: "a" }

    const withoutTwoFactor = createAuth({
      database,
      emailAddress,
      password: { reset: { emailAddress: true } }
    })

    const none = createAuthClient<typeof withoutTwoFactor>()
    // @ts-expect-error two-step verification isn't configured
    await none.sendAction("start_two_factor_registration")
    // @ts-expect-error passwords only have identity checks with it
    await none.sendAction("cancel_identity_verification", { identityVerificationSessionId: "a" })
    // @ts-expect-error recovery codes come with it
    await none.sendAction("start_recovery_code_generation")

    const withEmailCode = createAuth({
      database,
      emailAddress,
      password: {
        reset: { emailAddress: true },
        twoFactor: { emailAddress: true }
      }
    })

    const e = createAuthClient<typeof withEmailCode>()
    await e.sendAction("start_two_factor_registration")

    await e.sendAction("issue_two_factor_registration_email_code", {
      twoFactorRegistrationSessionId: "a"
    })

    await e.sendAction("issue_two_factor_verification_email_code", {
      twoFactorVerificationSessionId: "a"
    })

    await e.sendAction("issue_identity_verification_email_code", {
      identityVerificationSessionId: "a"
    })

    await e.sendAction("verify_identity_verification_user_password", {
      identityVerificationSessionId: "a",
      password: "a"
    })

    await e.sendAction("cancel_identity_verification", { identityVerificationSessionId: "a" })
    await e.sendAction("start_recovery_code_generation")

    const verified = await e.sendAction("verify_two_factor_verification_email_code", {
      twoFactorVerificationSessionId: "a",
      emailCode: "A"
    })

    if (verified.ok) verified.values.verifiedAction satisfies "signin" | "password_reset"
    // @ts-expect-error account recovery is for passkey-only accounts
    await e.sendAction("start_account_recovery", { recoveryCode: "A" })

    // @ts-expect-error no text codes
    await e.sendAction("issue_two_factor_verification_phone_code", {
      twoFactorVerificationSessionId: "a"
    })

    // @ts-expect-error no authenticator apps
    await e.sendAction("issue_two_factor_registration_totp_key", {
      twoFactorRegistrationSessionId: "a"
    })

    // @ts-expect-error no authenticator apps
    await e.sendAction("verify_identity_verification_totp", {
      identityVerificationSessionId: "a",
      totp: "000000"
    })

    const withTOTP = createAuth({
      database,
      phoneNumber,
      password: { twoFactor: { totp } }
    })

    const t = createAuthClient<typeof withTOTP>()

    const issued = await t.sendAction("issue_two_factor_registration_totp_key", {
      twoFactorRegistrationSessionId: "a"
    })

    if (issued.ok) issued.values.totpKeyURI.startsWith("otpauth://")

    await t.sendAction("verify_two_factor_verification_totp", {
      twoFactorVerificationSessionId: "a",
      totp: "000000"
    })

    await t.sendAction("verify_identity_verification_totp", {
      identityVerificationSessionId: "a",
      totp: "000000"
    })

    await t.sendAction("issue_identity_verification_phone_code", {
      identityVerificationSessionId: "a"
    })

    // @ts-expect-error no text codes as the second step
    await t.sendAction("issue_two_factor_registration_phone_code", {
      twoFactorRegistrationSessionId: "a"
    })

    // @ts-expect-error say which code
    await t.sendAction("verify_two_factor_verification_totp", {
      twoFactorVerificationSessionId: "a"
    })

    const withoutRegistration = createAuth({
      database,
      emailAddress,
      phoneNumber,
      password: {
        reset: { emailAddress: true },
        twoFactor: { enabled: false, phoneNumber: true, totp }
      }
    })

    const w = createAuthClient<typeof withoutRegistration>()

    await w.sendAction("verify_two_factor_verification_totp", {
      twoFactorVerificationSessionId: "a",
      totp: "000000"
    })

    await w.sendAction("issue_two_factor_verification_phone_code", {
      twoFactorVerificationSessionId: "a"
    })

    await w.sendAction("start_two_factor_deletion", { twoFactorMethod: "email_code" })
    // @ts-expect-error say which method to remove
    await w.sendAction("start_two_factor_deletion")
    // @ts-expect-error not a method
    await w.sendAction("start_two_factor_deletion", { twoFactorMethod: "sms" })
    // @ts-expect-error new registrations are turned off
    await w.sendAction("start_two_factor_registration")

    // @ts-expect-error new registrations are turned off
    await w.sendAction("verify_two_factor_registration_totp", {
      twoFactorRegistrationSessionId: "a",
      totp: "000000"
    })

    const withoutMethod = { reset: { emailAddress: true }, twoFactor: {} }
    // @ts-expect-error choose at least one method
    createAuth({ database, emailAddress, password: withoutMethod })

    // @ts-expect-error texts need phoneNumber
    createAuth({ database, emailAddress, password: { twoFactor: { phoneNumber: true } } })
  }

  expect(check).toBeTypeOf("function")
})

test("a typed client only switches accounts when that is configured", () => {
  const check = async (database: DatabaseAdapter) => {
    const send = async () => {}

    const options = {
      database,
      emailAddress: {
        sendCode: send
      },
      password: { reset: { emailAddress: true } }
    }

    const byDefault = createAuth({ ...options, session: { expiresIn: 60 } })
    const off = createAuth({ ...options, session: { accountSwitching: false } })
    const on = createAuth({ ...options, session: { accountSwitching: true } })
    const withFlag = createAuth({ ...options, session: { accountSwitching: Date.now() > 0 } })
    const session: SessionOptions = {}
    const widened = createAuth({ ...options, session })

    const d = createAuthClient<typeof byDefault>()
    await d.sendAction("sign_out")
    await d.sendAction("sign_out", {})
    // @ts-expect-error off by default
    await d.sendAction("sign_out", { sessionId: "a" })
    // @ts-expect-error off by default
    await d.sendAction("switch_account", { sessionId: "a" })
    // @ts-expect-error off by default
    await d.sendAction("sign_out_all_accounts")

    const o = createAuthClient<typeof off>()
    await o.sendAction("sign_out")
    // @ts-expect-error turned off
    await o.sendAction("sign_out", { sessionId: "a" })
    // @ts-expect-error turned off
    await o.sendAction("switch_account", { sessionId: "a" })

    const s = createAuthClient<typeof on>()
    await s.sendAction("sign_out")
    await s.sendAction("sign_out", { sessionId: "a" })
    await s.sendAction("sign_out_all_accounts")
    await s.sendAction("sign_in", { emailAddress: "a", password: "b" })
    // @ts-expect-error no phone numbers
    await s.sendAction("sign_in", { phoneNumber: "a", password: "b" })
    // @ts-expect-error choose an account
    await s.sendAction("switch_account")
    const result = await s.sendAction("switch_account", { sessionId: "a" })

    if (result.ok) expectTypeOf(result.values).toEqualTypeOf<{}>()
    else {
      result.errorCode satisfies "session_not_found" | "signin_not_allowed" | "unexpected_error"
    }

    await createAuthClient<typeof withFlag>().sendAction("sign_out_all_accounts")
    await createAuthClient<typeof widened>().sendAction("sign_out", { sessionId: "a" })
    await createAuthClient().sendAction("switch_account", { sessionId: "a" })
    // @ts-expect-error the maximum is fixed
    createAuth({ ...options, session: { accountSwitching: { maximum: 3 } } })
  }

  expect(check).toBeTypeOf("function")
})

test("a typed client only remembers devices when that is configured", () => {
  const check = async (database: DatabaseAdapter) => {
    const send = async () => {}

    const options = {
      database,
      emailAddress: {
        sendCode: send
      }
    }

    const password = { reset: { emailAddress: true } }
    const twoFactor = { emailAddress: true }

    const byDefault = createAuth({ ...options, password: { ...password, twoFactor } })

    const off = createAuth({
      ...options,
      password: { ...password, twoFactor: { ...twoFactor, allowRememberDevice: false } }
    })

    const on = createAuth({
      ...options,
      password: { ...password, twoFactor: { ...twoFactor, allowRememberDevice: true } }
    })

    const withSwitching = createAuth({
      ...options,
      password: { ...password, twoFactor: { ...twoFactor, allowRememberDevice: true } },
      session: { accountSwitching: true }
    })

    const withFlag = createAuth({
      ...options,
      password: { ...password, twoFactor: { ...twoFactor, allowRememberDevice: Date.now() > 0 } }
    })

    const d = createAuthClient<typeof byDefault>()

    await d.sendAction("verify_two_factor_verification_email_code", {
      twoFactorVerificationSessionId: "a",
      emailCode: "a"
    })

    await d.sendAction("verify_two_factor_verification_email_code", {
      twoFactorVerificationSessionId: "a",
      emailCode: "a",
      // @ts-expect-error off by default
      rememberDevice: true
    })

    // @ts-expect-error off by default
    await d.sendAction("sign_out", { forgetDevice: true })

    // @ts-expect-error turned off
    await createAuthClient<typeof off>().sendAction("sign_out", { forgetDevice: true })

    const o = createAuthClient<typeof on>()

    await o.sendAction("verify_two_factor_verification_email_code", {
      twoFactorVerificationSessionId: "a",
      emailCode: "a"
    })

    const result = await o.sendAction("verify_two_factor_verification_email_code", {
      twoFactorVerificationSessionId: "a",
      emailCode: "a",
      rememberDevice: true
    })

    if (result.ok) {
      expectTypeOf(result.values).toEqualTypeOf<{ verifiedAction: "signin" | "password_reset" }>()
    }

    await o.sendAction("verify_two_factor_verification_email_code", {
      twoFactorVerificationSessionId: "a",
      emailCode: "a",
      // @ts-expect-error a boolean
      rememberDevice: 30
    })

    // @ts-expect-error the code is required
    await o.sendAction("verify_two_factor_verification_email_code", {
      twoFactorVerificationSessionId: "a",
      rememberDevice: true
    })

    // @ts-expect-error no authenticator apps
    await o.sendAction("verify_two_factor_verification_totp", {
      twoFactorVerificationSessionId: "a",
      totp: "a",
      rememberDevice: true
    })

    await o.sendAction("verify_two_factor_verification_recovery_code", {
      twoFactorVerificationSessionId: "a",
      recoveryCode: "a",
      // @ts-expect-error a recovery code never remembers a device
      rememberDevice: true
    })

    // @ts-expect-error signing in has no such choice
    await o.sendAction("sign_in", { emailAddress: "a", password: "b", rememberDevice: true })
    await o.sendAction("sign_out")
    await o.sendAction("sign_out", {})
    await o.sendAction("sign_out", { forgetDevice: true })
    // @ts-expect-error no account switching
    await o.sendAction("sign_out", { sessionId: "a", forgetDevice: true })

    const s = createAuthClient<typeof withSwitching>()
    await s.sendAction("sign_out")
    await s.sendAction("sign_out", { sessionId: "a" })
    await s.sendAction("sign_out", { forgetDevice: true })
    await s.sendAction("sign_out", { sessionId: "a", forgetDevice: true })

    await createAuthClient<typeof withFlag>().sendAction("sign_out", { forgetDevice: true })
    await createAuthClient().sendAction("sign_out", { sessionId: "a", forgetDevice: true })
  }

  expect(check).toBeTypeOf("function")
})
