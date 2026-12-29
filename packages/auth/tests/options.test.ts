import { describe, expect, expectTypeOf, test } from "vitest"
import type { AuthMethod } from "../src/action_definitions"
import { type AuthOptions, createAuth } from "../src/index"
import { actions } from "./helpers/actions"
import {
  createTestApp,
  expectOk,
  getSessionDeletionValues,
  password,
  signUp,
  type TestAppOptions,
  verifySignupEmailAddress
} from "./helpers/app"
import { DocumentDatabase } from "./helpers/document_database"
import { createProviderServer } from "./helpers/provider"

const emailAddress = "user@example.com"

const methodSets: AuthMethod[][] = [
  ["password"],
  ["signinCode"],
  ["password", "passkey"],
  ["password", "signinCode"],
  ["passkey", "signinCode"],
  ["password", "passkey", "signinCode"],
  ["password", "oauth"],
  ["signinCode", "oauth"],
  ["password", "passkey", "signinCode", "oauth"]
]

const twoFactor: TestAppOptions["twoFactor"] = { methods: ["email_code", "phone_code", "totp"] }

const identifierSets = [
  { emailAddress: true, phoneNumber: false, username: false, applicationActions: [] },
  { emailAddress: false, phoneNumber: true, username: true, allowPasskeyOnly: true },
  { emailAddress: true, phoneNumber: true, username: true, applicationActions: ["export_data"] },
  {
    emailAddress: true,
    phoneNumber: true,
    username: true,
    allowPasskeyOnly: true,
    session: { accountSwitching: true }
  },
  {
    emailAddress: true,
    phoneNumber: true,
    username: true,
    twoFactor,
    applicationActions: ["export_data"]
  },
  { emailAddress: true, phoneNumber: true, username: true, allowPasskeyOnly: true, twoFactor }
].map((identifiers) => ({
  allowPasskeyOnly: false,
  twoFactor: undefined,
  applicationActions: undefined,
  session: undefined,
  hasTwoFactor: "twoFactor" in identifiers,
  ...identifiers
}))

describe.each(methodSets.map((methods) => ({ name: methods.join(", "), methods })))(
  "with $name",
  ({ methods }) => {
    // OAuth is turned off for each provider, and connected accounts can still be managed.
    const otherMethods = (["password", "passkey", "signinCode"] as const).filter(
      (method) => !methods.includes(method)
    )

    describe.each(identifierSets)(
      "email addresses: $emailAddress, phone numbers: $phoneNumber, usernames: $username, passkey-only: $allowPasskeyOnly, two-step verification: $hasTwoFactor, application actions: $applicationActions, session: $session",
      ({ hasTwoFactor, ...identifiers }) => {
        test.each([
          ["left out", { methods }],
          ["turned off", { methods, disabledMethods: otherMethods }]
        ])("refuses only the actions of methods that are %s", async (_, options) => {
          const app = await createTestApp({ ...options, ...identifiers, rateLimit: false })

          for (const { name, authMethods, run, runWithPhoneNumber } of actions) {
            const passkeyOnly = methods.includes("passkey") && identifiers.allowPasskeyOnly

            const twoFactorConfigured =
              hasTwoFactor && (methods.includes("password") || "disabledMethods" in options)

            const identityVerification =
              methods.some((method) => method !== "password") || twoFactorConfigured

            const allowed =
              (authMethods?.some((method) => methods.includes(method)) ?? true) &&
              (identifiers.emailAddress || !/email/.test(name)) &&
              (identifiers.phoneNumber || !/phone/.test(name)) &&
              (identifiers.username || !/username/.test(name)) &&
              (passkeyOnly || !/passkey_only|account_recovery/.test(name)) &&
              (passkeyOnly || twoFactorConfigured || !/recovery_code_generation/.test(name)) &&
              (twoFactorConfigured ||
                !/two_factor|identity_verification_(user_password|totp|recovery_code)/.test(
                  name
                )) &&
              (methods.includes("password") || !/two_factor_registration/.test(name)) &&
              (identityVerification || !/identity_verification/.test(name)) &&
              (identifiers.applicationActions?.length === 1 || !/application_action/.test(name)) &&
              (identifiers.session?.accountSwitching === true ||
                !/switch_account|sign_out_all_accounts/.test(name))

            const result = identifiers.emailAddress
              ? run(app.openBrowser())
              : runWithPhoneNumber(app.openBrowser())

            if (allowed) {
              await expect(result, name).resolves.not.toBe("unexpected_error")
            } else {
              await expect(result, name).rejects.toThrow("Unexpected response status code 400")
            }
          }
        })
      }
    )

    test.each([
      ["left out", { methods }],
      ["turned off", { methods, disabledMethods: otherMethods }],
      ["left out, with passkey-only accounts", { methods, allowPasskeyOnly: true }],
      [
        "turned off, with passkey-only accounts",
        { methods, disabledMethods: otherMethods, allowPasskeyOnly: true }
      ]
    ])("creates and deletes an account when the others are %s", async (_, options) => {
      const app = await createTestApp(options)
      const browser = app.openBrowser()

      await signUp(app, browser, {
        emailAddress,
        password: methods.includes("password") ? password : null
      })

      const hasIdentityChecks = methods.some((method) => method !== "password")

      for (const flow of ["email_address_update", "account_deletion"] as const) {
        await expectOk(browser.run(`start_${flow}`))

        expect(browser.cookies.has("__Host-identity_verification_session_token")).toBe(
          hasIdentityChecks
        )

        if (hasIdentityChecks) {
          await expectOk(browser.run("cancel_identity_verification"))
        } else {
          await expectOk(browser.run(`cancel_${flow}`))
        }

        expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
      }

      await app.auth.cleanDatabase()
      await expectOk(browser.run("start_account_deletion"))

      if (methods.includes("password")) {
        await expectOk(browser.run("verify_account_deletion_user_password", { password }))
      } else {
        await expectOk(browser.run("issue_identity_verification_email_code"))

        await expectOk(
          browser.run("verify_identity_verification_email_code", {
            emailCode: app.lastCode("sendIdentityVerificationEmailCode")
          })
        )
      }

      expect(await browser.run("confirm_account_deletion")).toBe("ok")
      expect(await app.database.count("user")).toBe(0)
      expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])
    })
  }
)

test.each([
  "email_address_update",
  "username_update",
  "password_update",
  "account_deletion",
  "session_deletion"
] as const)(
  "cancelling %s deletes its identity check after the other methods are turned off",
  async (flow) => {
    const app = await createTestApp({
      methods: ["password", "passkey", "signinCode", "oauth"],
      username: true
    })

    const browser = app.openBrowser()
    // Only a first password starts an identity check.
    await signUp(app, browser, flow === "password_update" ? { password: null } : {})
    await expectOk(browser.run("set_username", { username: "Davey" }))

    await expectOk(
      flow === "session_deletion"
        ? browser.run("start_session_deletion", { allOtherDevices: true })
        : browser.run(`start_${flow}`)
    )

    expect(await app.database.countOperations("identity_verification")).toBe(1)

    const laterApp = await createTestApp({
      methods: ["password"],
      disabledMethods: ["passkey", "signinCode"],
      username: true,
      createDatabase: async () => app.database
    })

    const laterBrowser = laterApp.openBrowser()
    browser.cookies.forEach((value, name) => laterBrowser.cookies.set(name, value))

    await expectOk(
      flow === "session_deletion"
        ? laterBrowser.run("cancel_session_deletion", getSessionDeletionValues(laterBrowser))
        : laterBrowser.run(`cancel_${flow}`)
    )

    expect(await app.database.countOperations("identity_verification")).toBe(0)
    expect([...laterBrowser.cookies.keys()]).toEqual(["__Host-session_token"])
  }
)

test("needs a way to sign in for the first time", async () => {
  const message = "password, signinCode or an oauth provider must be turned on"
  await expect(createTestApp({ methods: [] })).rejects.toThrow(message)
  await expect(createTestApp({ methods: ["passkey"] })).rejects.toThrow(message)

  const oauth = { acme: { ...createProviderServer().config, enabled: false } }
  await expect(createTestApp({ methods: ["oauth"], oauth })).rejects.toThrow(message)
  await expect(createTestApp({ methods: ["oauth", "passkey"], oauth })).rejects.toThrow(message)

  await expect(createTestApp({ methods: ["password"], emailAddress: false })).rejects.toThrow(
    "password and signinCode need emailAddress or phoneNumber"
  )

  await expect(createTestApp({ methods: [], disabledMethods: ["password"] })).rejects.toThrow(
    message
  )
})

test("an authenticator app alone needs a way to confirm it's you", async () => {
  const totp: TestAppOptions["twoFactor"] = { methods: ["totp"], identityVerification: false }

  const message =
    "password.twoFactor.identityVerification can't be off when totp is the only method"

  const contacts = [{}, { phoneNumber: true }, { emailAddress: false, phoneNumber: true }]

  for (const contact of contacts) {
    const options: TestAppOptions = { ...contact, methods: ["password"] }

    for (const identityVerification of [false, { enabled: false }]) {
      const twoFactor = { ...totp, identityVerification }
      await expect(createTestApp({ ...options, twoFactor })).rejects.toThrow(message)
    }

    await createTestApp({ ...options, twoFactor: { methods: ["totp"] } })
    // Other methods can always send these codes, and nobody can set up an app while it is off.
    await createTestApp({ ...options, methods: ["password", "passkey"], twoFactor: totp })
    await createTestApp({ ...options, twoFactor: { ...totp, enabled: false } })
  }

  await expect(
    createTestApp({
      methods: ["password"],
      twoFactor: { methods: ["totp"], identityVerification: { phoneNumber: true } }
    })
  ).rejects.toThrow("password.twoFactor.identityVerification.phoneNumber needs phoneNumber")
})

test("an account made while passwords were off can't sign in with one", async () => {
  const app = await createTestApp()
  await signUp(app, app.openBrowser(), { password: null })
  const browser = app.openBrowser()
  expect(await browser.run("sign_in", { emailAddress, password })).toBe("incorrect_password")
})

test("skips the notices that are left out", async () => {
  const app = await createTestApp({ notices: false })
  await signUp(app, app.openBrowser())
  await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))

  expect(app.emails.map(({ type }) => type)).toEqual([
    "sendSignupEmailAddressVerificationCodeEmail"
  ])
})

test("fails when an email with a code can't be sent", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  app.failingMessages.add("sendSignupEmailAddressVerificationCodeEmail")
  expect(await browser.run("start_signup", { emailAddress })).toBe("unexpected_error")

  expect(app.logs).toMatchObject([
    {
      type: "action_internal_error",
      action: "start_signup",
      message: expect.stringContaining("the email provider is down")
    }
  ])
})

test("moves the endpoint with basePath", async () => {
  const app = await createTestApp({ basePath: "/custom" })
  await verifySignupEmailAddress(app, app.openBrowser(), emailAddress)
  const request = new Request("https://example.com/api/auth/action", { method: "POST" })
  expect((await app.auth.handleRequest({ request })).status).toBe(404)
})

test("logs what the logs option turns on", async () => {
  const app = await createTestApp({
    logs: { actionResult: true, requestEmail: true, requestEvent: true }
  })

  const browser = app.openBrowser({ headers: { "X-Real-IP": "203.0.113.1" } })
  await expectOk(browser.run("start_signup", { emailAddress }))
  await browser.run("set_signup_password", { password })

  expect(new Set(app.logs.map(({ type }) => type))).toEqual(
    new Set(["action_event", "request_email", "action_success_result", "action_error_result"])
  )

  expect(app.logs.every(({ clientIPAddress }) => clientIPAddress === "203.0.113.1")).toBe(true)
  expect(JSON.stringify(app.logs)).not.toContain(password)

  expect(JSON.stringify(app.logs)).not.toContain(
    app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
  )
})

test("logs nothing when internalError and backgroundJob are off", async () => {
  const app = await createTestApp({ logs: { internalError: false, backgroundJob: false } })
  await app.auth.cleanDatabase()
  await app.database.close()
  expect(await app.openBrowser().run("start_signup", { emailAddress })).toBe("unexpected_error")
  await expect(app.auth.getUser("a")).rejects.toThrow("unexpected error")
  await expect(app.auth.cleanDatabase()).rejects.toThrow()
  expect(app.logs).toEqual([])
})

test("types which options are required", () => {
  const database = new DocumentDatabase()
  const emailAddress = { sendCode: async () => {} }
  const phoneNumber = { sendCode: async () => {} }
  const options: AuthOptions = { database, emailAddress, password: true }
  expect(() => createAuth(options)).not.toThrow()

  const oauth = {
    acme: {
      clientId: "client-id",
      clientSecret: "client-secret",
      authorizationURL: "https://acme.test/authorize",
      tokenURL: "https://acme.test/token",
      scopes: [],
      getUser: async () => ({
        id: "1",
        label: "a",
        emailAddress: null,
        emailAddressVerified: false,
        company: "Acme"
      })
    }
  }

  createAuth({ ...options, oauth })
  createAuth({ database, emailAddress, password: {} })
  createAuth({ database, emailAddress, signinCode: true })

  const auth = createAuth({ database, oauth })
  expectTypeOf<ReturnType<typeof auth.getOAuthUser>>().resolves.toHaveProperty("company")

  expectTypeOf<Awaited<ReturnType<typeof auth.getUser>>["emailAddress"]>().toEqualTypeOf<
    string | null
  >()

  createAuth({ database, passkey: true, oauth })
  createAuth({ database, passkey: {}, oauth })

  expect(() =>
    // @ts-expect-error a password needs somewhere to send its reset codes
    createAuth({ database, oauth, password: true })
  ).toThrow("password and signinCode need emailAddress or phoneNumber")

  expect(() =>
    // @ts-expect-error a sign-in code needs somewhere to go
    createAuth({ database, oauth, signinCode: true })
  ).toThrow("password and signinCode need emailAddress or phoneNumber")

  expect(() =>
    // @ts-expect-error notices need emailAddress
    createAuth({
      database,
      oauth,
      passkey: { sendPasskeyDeletedNotificationEmail: async () => {} }
    })
  ).toThrow("passkey.sendPasskeyDeletedNotificationEmail needs emailAddress")

  createAuth({ database, phoneNumber, password: { reset: { phoneNumber: true } } })
  createAuth({ database, phoneNumber, signinCode: true, passkey: true, oauth })

  createAuth({
    database,
    emailAddress,
    phoneNumber,
    password: { reset: { phoneNumber: true }, sendPasswordUpdatedEmail: async () => {} },
    signinCode: { emailAddress: true },
    passkey: { sendPasskeyDeletedNotificationEmail: async () => {} }
  })

  createAuth({ database, username: {}, oauth })
  createAuth({ database, username: true, oauth })
  createAuth({ database, username: false, oauth })

  // @ts-expect-error a passkey can only be added to an account
  expect(() => createAuth({ database, passkey: {} })).toThrow()
})
