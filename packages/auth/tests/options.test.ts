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
      (identifiers) => {
        test.each([
          ["left out", { methods }],
          ["turned off", { methods, disabledMethods: otherMethods }]
        ])("refuses only the actions of methods that are %s", async (_, options) => {
          const app = await createTestApp({ ...options, ...identifiers, rateLimit: false })

          for (const { name, authMethods, run, runWithPhoneNumber } of actions) {
            const passkeyOnly = methods.includes("passkey") && identifiers.allowPasskeyOnly

            const twoFactorConfigured =
              identifiers.hasTwoFactor &&
              (methods.includes("password") || "disabledMethods" in options)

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
    "password and signinCode need the emailAddress or phoneNumber functions"
  )

  await expect(createTestApp({ methods: [], disabledMethods: ["password"] })).rejects.toThrow(
    message
  )
})

test("needs a way to send identity check codes", async () => {
  const email = "emailAddress needs sendIdentityVerificationEmailCode"
  const phone = "phoneNumber needs sendIdentityVerificationPhoneCode"
  const withoutEmail: TestAppOptions = { leftOut: ["sendIdentityVerificationEmailCode"] }
  const withoutPhone: TestAppOptions = { leftOut: ["sendIdentityVerificationPhoneCode"] }
  const phoneOnly = { ...withoutPhone, emailAddress: false, phoneNumber: true }

  for (const methods of [["signinCode"], ["password", "passkey"], ["oauth"]] as AuthMethod[][]) {
    await expect(createTestApp({ ...withoutEmail, methods })).rejects.toThrow(email)
    await expect(createTestApp({ ...phoneOnly, methods })).rejects.toThrow(phone)
    const both = { methods, phoneNumber: true }
    await expect(createTestApp({ ...withoutEmail, ...both })).rejects.toThrow(email)
    await expect(createTestApp({ ...withoutPhone, ...both })).rejects.toThrow(phone)
  }

  // Passwords alone don't need it, and neither do methods that are turned off.
  await createTestApp({ ...withoutEmail, methods: ["password"] })
  await createTestApp({ ...phoneOnly, methods: ["password"] })
  await createTestApp({ ...withoutEmail, methods: ["password"], disabledMethods: ["passkey"] })

  // The code of the second step is sent instead.
  await createTestApp({
    ...withoutEmail,
    methods: ["password", "passkey"],
    twoFactor: { methods: ["email_code"] }
  })
})

test.for([
  { channel: "email", needs: "emailAddress needs sendIdentityVerificationEmailCode" },
  { channel: "phone", needs: "phoneNumber needs sendIdentityVerificationPhoneCode" }
])("a second step can only send $channel identity checks with a function", async (options) => {
  const email = options.channel === "email"

  const create = (send: unknown) =>
    createTestApp({
      methods: ["password", "passkey"],
      emailAddress: email,
      phoneNumber: !email,
      leftOut: ["sendIdentityVerificationEmailCode", "sendIdentityVerificationPhoneCode"],
      twoFactor: { methods: ["totp"] },
      changeOptions: (setup) => {
        const twoFactor = setup.password!.twoFactor as unknown as Record<string, unknown>
        twoFactor[email ? "sendTwoFactorEmailCode" : "sendTwoFactorPhoneCode"] = send
        return setup
      }
    })

  for (const send of [true, "send", {}]) {
    await expect(create(send)).rejects.toThrow(options.needs)
  }

  await create(async () => {})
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
  const send = async () => {}
  const database = new DocumentDatabase()

  const emailAddress = {
    sendSignupEmailAddressVerificationCodeEmail: send,
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send
  }

  const options: AuthOptions = {
    database,
    emailAddress,
    password: { sendPasswordResetEmailCodeEmail: send }
  }

  expect(() => createAuth(options)).not.toThrow()

  expect(() =>
    // @ts-expect-error a sign-in code needs emails to confirm it's you
    createAuth({ database, emailAddress, signinCode: { sendSigninEmailCode: send } })
  ).toThrow("emailAddress needs sendIdentityVerificationEmailCode")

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

  expect(() =>
    // @ts-expect-error OAuth needs emails to confirm it's you
    createAuth({ ...options, oauth })
  ).toThrow("emailAddress needs sendIdentityVerificationEmailCode")

  // @ts-expect-error a password needs its reset email
  createAuth({ database, emailAddress, password: {} })

  const auth = createAuth({ database, oauth })
  expectTypeOf<ReturnType<typeof auth.getOAuthUser>>().resolves.toHaveProperty("company")

  expectTypeOf<Awaited<ReturnType<typeof auth.getUser>>["emailAddress"]>().toEqualTypeOf<
    string | null
  >()

  createAuth({ database, passkey: {}, oauth })

  expect(() =>
    // @ts-expect-error a password needs the email functions
    createAuth({ database, oauth, password: { sendPasswordResetEmailCodeEmail: send } })
  ).toThrow()

  expect(() =>
    // @ts-expect-error a sign-in code needs the email functions
    createAuth({ database, oauth, signinCode: { sendSigninEmailCode: send } })
  ).toThrow()

  // @ts-expect-error notices need the email functions
  createAuth({ database, oauth, passkey: { sendPasskeyDeletedNotificationEmail: send } })

  const phoneNumber = {
    sendSignupPhoneNumberVerificationCode: send,
    sendPhoneNumberUpdateNewPhoneNumberVerificationCode: send
  }

  const identityVerification = {
    emailAddress: { ...emailAddress, sendIdentityVerificationEmailCode: send },
    phoneNumber: { ...phoneNumber, sendIdentityVerificationPhoneCode: send }
  }

  createAuth({ database, phoneNumber, password: { sendPasswordResetPhoneCode: send } })

  createAuth({
    database,
    phoneNumber: identityVerification.phoneNumber,
    signinCode: { sendSigninPhoneCode: send },
    passkey: {},
    oauth
  })

  createAuth({
    database,
    ...identityVerification,
    password: { sendPasswordResetPhoneCode: send, sendPasswordUpdatedEmail: send },
    signinCode: { sendSigninEmailCode: send },
    passkey: { sendPasskeyDeletedNotificationEmail: send }
  })

  expect(() =>
    // @ts-expect-error a sign-in code needs texts to confirm it's you
    createAuth({ database, phoneNumber, signinCode: { sendSigninPhoneCode: send } })
  ).toThrow("phoneNumber needs sendIdentityVerificationPhoneCode")

  createAuth({
    database,
    phoneNumber: identityVerification.phoneNumber,
    // @ts-expect-error a sign-in code needs its text
    signinCode: {}
  })

  // @ts-expect-error a sign-in code needs its email or text
  createAuth({ database, ...identityVerification, signinCode: {} })

  // @ts-expect-error a password needs its reset email or text
  createAuth({ database, emailAddress, phoneNumber, password: {} })

  createAuth({ database, username: {}, oauth })

  // @ts-expect-error username has no options
  createAuth({ database, username: true, oauth })

  // @ts-expect-error a passkey can only be added to an account
  expect(() => createAuth({ database, passkey: {} })).toThrow()
})
