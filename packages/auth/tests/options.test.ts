import { describe, expect, test } from "vitest"
import { type ActionName, actionAuthMethods, type AuthMethod } from "../src/action_definitions"
import { type AuthOptions, createAuth } from "../src/index"
import {
  type Browser,
  createTestApp,
  expectOk,
  password,
  signUp,
  verifySignupEmailAddress
} from "./helpers/app"

const emailAddress = "user@example.com"

const methodSets: AuthMethod[][] = [
  ["password"],
  ["signinCode"],
  ["password", "passkey"],
  ["password", "signinCode"],
  ["passkey", "signinCode"],
  ["password", "passkey", "signinCode"]
]

async function getStatus(browser: Browser, action: ActionName): Promise<number> {
  try {
    await browser.sendAction(action as "sign_out")
    return 200
  } catch (error) {
    return Number(/\d+$/.exec(String(error))![0])
  }
}

describe.each(methodSets.map((methods) => ({ name: methods.join(", "), methods })))(
  "with $name",
  ({ methods }) => {
    const otherMethods = (["password", "passkey", "signinCode"] as const).filter(
      (method) => !methods.includes(method)
    )

    test.each([
      ["left out", { methods }],
      ["turned off", { methods, disabledMethods: otherMethods }]
    ])("refuses the actions of methods that are %s", async (_, options) => {
      const app = await createTestApp({ ...options, rateLimit: false })

      for (const [action, authMethods] of Object.entries(actionAuthMethods)) {
        if (authMethods?.some((authMethod) => methods.includes(authMethod)) === false) {
          expect(await getStatus(app.openBrowser(), action as ActionName)).toBe(400)
        }
      }
    })

    test.each([
      ["left out", { methods }],
      ["turned off", { methods, disabledMethods: otherMethods }]
    ])("creates and deletes an account when the others are %s", async (_, options) => {
      const app = await createTestApp(options)
      const browser = app.openBrowser()

      await signUp(app, browser, {
        emailAddress,
        password: methods.includes("password") ? password : null
      })

      const hasIdentityChecks = methods.includes("passkey") || methods.includes("signinCode")

      for (const flow of ["email_address_update", "account_deletion"] as const) {
        await expectOk(browser.run(`start_${flow}`))

        expect(browser.cookies.has("identity_verification_session_token")).toBe(hasIdentityChecks)

        if (hasIdentityChecks) {
          await expectOk(browser.run("cancel_identity_verification"))
        } else {
          await expectOk(browser.run(`cancel_${flow}`))
        }

        expect([...browser.cookies.keys()]).toEqual(["auth_session_token"])
      }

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

test.each(["email_address_update", "account_deletion"] as const)(
  "cancelling %s deletes its identity check after the other methods are turned off",
  async (flow) => {
    const app = await createTestApp()
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run(`start_${flow}`))
    expect(await app.database.count("identity_verification_session")).toBe(1)

    const laterApp = await createTestApp({
      methods: ["password"],
      disabledMethods: ["passkey", "signinCode"],
      createDatabase: async () => app.database
    })

    const laterBrowser = laterApp.openBrowser()
    browser.cookies.forEach((value, name) => laterBrowser.cookies.set(name, value))
    await expectOk(laterBrowser.run(`cancel_${flow}`))
    expect(await app.database.count("identity_verification_session")).toBe(0)
  }
)

test("needs password or signinCode", async () => {
  const message = "password or signinCode must be turned on"
  await expect(createTestApp({ methods: [] })).rejects.toThrow(message)
  await expect(createTestApp({ methods: ["passkey"] })).rejects.toThrow(message)

  await expect(createTestApp({ methods: [], disabledMethods: ["password"] })).rejects.toThrow(
    message
  )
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
  app.failingEmails.add("sendSignupEmailAddressVerificationCodeEmail")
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
  const app = await createTestApp({ basePath: "/api/auth" })
  await verifySignupEmailAddress(app, app.openBrowser(), emailAddress)
  const request = new Request("https://example.com/auth/action", { method: "POST" })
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
  const database = {} as AuthOptions["database"]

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

  // @ts-expect-error a sign-in code needs emails to confirm it's you
  createAuth({ database, emailAddress, signinCode: { sendSigninEmailCode: send } })

  // @ts-expect-error a password needs its reset email
  createAuth({ database, emailAddress, password: {} })
})
