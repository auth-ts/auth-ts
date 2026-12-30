import { describe, expect, test, vi } from "vitest"
import type { SetCookie } from "../src/cookies"
import type { DatabaseAdapter } from "../src/adapters"
import {
  type ApplicationAction,
  IdentityNotVerifiedError,
  InvalidApplicationActionSessionTokenError,
  InvalidSessionTokenError
} from "../src/index"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  day,
  expectOk,
  generateRecoveryCodes,
  getSessionDeletionValues,
  hour,
  minute,
  openCallback,
  password,
  registerPasskey,
  signIdentityVerification,
  signInWithOAuth,
  signUp,
  startApplicationAction,
  startOAuthIdentityVerification,
  type TestApp,
  type TestAppOptions,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifyIdentityWithOAuth,
  verifyIdentityWithPasskey,
  verifyIdentityWithPhoneCode
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys
} from "./helpers/databases"
import { singleSteps } from "./helpers/steps"
import { createPasskey } from "./helpers/passkey"

const emailAddress = "user@example.com"
const cookie = "__Host-application_action_session_token"
const identityCookie = "__Host-identity_verification_session_token"
const applicationActions = ["export_data", "delete_project"]
const invalid = InvalidApplicationActionSessionTokenError

async function setup(options: TestAppOptions = {}) {
  const app = await createTestApp({ rateLimit: false, applicationActions, ...options })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  return { app, browser, userId }
}

async function setupPasskeyOnly(createDatabase: TestAppOptions["createDatabase"]) {
  const { app, browser } = await setup({
    methods: allMethodsWithOAuth,
    allowPasskeyOnly: true,
    createDatabase
  })

  const passkey = createPasskey()
  await registerPasskey(app, browser, passkey)
  await generateRecoveryCodes(app, browser)
  return { app, browser, passkey }
}

async function complete(
  app: TestApp,
  browser: Browser,
  operationId: string,
  action = "export_data"
): Promise<void> {
  const operation = { action, operationId }
  const { headers } = await app.auth.completeApplicationAction(browser.submitPage(), operation)
  browser.saveCookies(headers)
}

async function getSession(app: TestApp, browser: Browser) {
  const { applicationActionSession } = await app.auth.validateRequestApplicationActionSessionToken(
    browser.openPage()
  )

  return applicationActionSession
}

const databases = {
  SQLite: createSQLiteDatabase,
  "SQLite without foreign keys": createSQLiteDatabaseWithoutForeignKeys,
  "Cloudflare D1": createDrizzleD1Database,
  Postgres: createDrizzlePostgresDatabase
}

describe.each(Object.entries(databases))("on %s", (_, createDatabase) => {
  test("starts, verifies and completes an operation", async () => {
    const { app, browser } = await setup({ createDatabase })
    await startApplicationAction(app, browser, "a")
    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())

    expect(await getSession(app, browser)).toMatchObject({
      sessionId: session.id,
      action: "export_data",
      operationId: "a",
      identityVerified: false,
      createdAt: expect.any(Date)
    })

    await expect(complete(app, browser, "a")).rejects.toThrow(IdentityNotVerifiedError)
    await expectOk(browser.run("issue_identity_verification_email_code"))

    const result = await browser.sendAction("verify_identity_verification_email_code", {
      emailCode: app.lastCode("sendIdentityVerificationEmailCode")
    })

    expect(result).toMatchObject({ ok: true, values: { verifiedAction: "application_action" } })
    expect(await getSession(app, browser)).toMatchObject({ identityVerified: true })
    await complete(app, browser, "a")
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
    expect(await app.database.countOperations("application_action")).toBe(0)
    expect(await app.database.countOperations("identity_verification")).toBe(0)
    await app.database.close()
  })

  test("makes an operation ID when it isn't given one", async () => {
    const { app, browser } = await setup({ createDatabase })
    const first = await startApplicationAction(app, browser)
    const second = await startApplicationAction(app, browser)
    expect(first).toMatch(/^[a-z2-9]{16}$/)
    expect(second).toMatch(/^[a-z2-9]{16}$/)
    expect(second).not.toBe(first)
    expect(await getSession(app, browser)).toMatchObject({ operationId: second })

    await verifyIdentityWithEmailCode(app, browser)
    await expect(complete(app, browser, first)).rejects.toThrow(invalid)
    const cookies = new Map(browser.cookies)
    await complete(app, browser, second)
    cookies.forEach((value, name) => browser.cookies.set(name, value))
    await expect(complete(app, browser, second)).rejects.toThrow(invalid)
    await app.database.close()
  })

  test("only one of four requests completes it", async () => {
    const { app, browser } = await setup({ createDatabase })
    await startApplicationAction(app, browser, "a")
    await verifyIdentityWithEmailCode(app, browser)

    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => complete(app, browser, "a"))
    )

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1)

    for (const result of results) {
      expect(result.status === "fulfilled" || result.reason instanceof invalid).toBe(true)
    }

    await app.database.close()
  })

  test("cancelling and completing at once don't both work", async () => {
    const { app, browser } = await setup({ createDatabase })
    await startApplicationAction(app, browser, "a")
    await verifyIdentityWithEmailCode(app, browser)

    const [completed, cancelled] = await Promise.allSettled([
      app.auth.completeApplicationAction(browser.submitPage(), {
        action: "export_data",
        operationId: "a"
      }),
      expectOk(browser.run("cancel_application_action", { operationId: "a" }))
    ])

    expect(completed.status === "fulfilled").not.toBe(cancelled.status === "fulfilled")
    await app.database.close()
  })

  test("only one operation is left when four start at once", async () => {
    const { app, browser } = await setup({ createDatabase })
    const ids = ["a", "b", "c", "d"]
    await Promise.all(ids.map((id) => startApplicationAction(app, browser, id)))
    expect(await app.database.countOperations("application_action")).toBe(1)
    expect(await app.database.countOperations("identity_verification")).toBe(1)
    await app.database.close()
  })

  test("a new operation ends the old one, and nothing else", async () => {
    const { app, browser } = await setup({ createDatabase })
    const phone = app.openBrowser()
    await expectOk(phone.run("sign_in", { emailAddress, password }))
    await startApplicationAction(app, phone, "phone")
    await expectOk(browser.run("start_account_deletion"))
    const accountDeletionToken = browser.cookies.get(identityCookie)!
    await startApplicationAction(app, browser, "old")
    const oldTokens = new Map(browser.cookies)
    await startApplicationAction(app, browser, "new")
    expect(await app.database.countOperations("application_action")).toBe(2)
    expect(await app.database.countOperations("identity_verification")).toBe(3)

    const newTokens = new Map(browser.cookies)
    oldTokens.forEach((value, name) => browser.cookies.set(name, value))

    expect(await browser.run("issue_identity_verification_email_code")).toBe(
      "invalid_identity_verification_session_token"
    )

    await expect(getSession(app, browser)).rejects.toThrow(invalid)
    newTokens.forEach((value, name) => browser.cookies.set(name, value))
    await verifyIdentityWithEmailCode(app, browser)
    await complete(app, browser, "new")

    browser.cookies.set(identityCookie, accountDeletionToken)
    await expectOk(browser.run("cancel_identity_verification"))
    await verifyIdentityWithEmailCode(app, phone)
    await complete(app, phone, "phone")
    await app.database.close()
  })

  test("a tab that started something else can't cancel it, or the other way round", async () => {
    const { app, browser } = await setup({ createDatabase, phoneNumber: true })
    await expectOk(browser.run("start_email_address_update"))
    await startApplicationAction(app, browser, "a")
    const cookies = new Map(browser.cookies)
    expect(await browser.run("cancel_identity_verification")).toBe("conflict")
    expect(browser.cookies).toEqual(cookies)
    expect(await app.database.countOperations("email_address_update")).toBe(1)
    await verifyIdentityWithEmailCode(app, browser)
    await complete(app, browser, "a")

    await startApplicationAction(app, browser, "b")
    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(browser.run("cancel_application_action", { operationId: "b" }))
    expect(await app.database.countOperations("application_action")).toBe(0)
    await verifyIdentityWithEmailCode(app, browser)

    const { phoneNumberUpdateSession } =
      await app.auth.validateRequestPhoneNumberUpdateSessionToken(browser.openPage())

    expect(phoneNumberUpdateSession.identityVerified).toBe(true)
    await app.database.close()
  })

  test("signing out, being signed out and deleting the account all end it", async () => {
    const { app, browser } = await setup({ createDatabase })

    const signOutFromPhone = async () => {
      const phone = app.openBrowser()
      await expectOk(phone.run("sign_in", { emailAddress, password }))
      await expectOk(phone.run("start_session_deletion", { allOtherDevices: true }))
      await expectOk(phone.run("verify_session_deletion_user_password", { password }))

      await expectOk(phone.run("confirm_session_deletion", getSessionDeletionValues(phone)))
    }

    for (const end of [
      () => expectOk(browser.run("sign_out")),
      () => expectOk(browser.run("sign_out_all_devices")),
      signOutFromPhone,
      async () => {
        await expectOk(browser.run("start_account_deletion"))
        await expectOk(browser.run("verify_account_deletion_user_password", { password }))
        await expectOk(browser.run("confirm_account_deletion"))
      }
    ]) {
      await expectOk(browser.run("sign_in", { emailAddress, password }))
      await startApplicationAction(app, browser, "a")
      await verifyIdentityWithEmailCode(app, browser)
      await startUnverified(app)
      const cookies = new Map(browser.cookies)
      await end()
      expect(await app.database.countOperations("application_action")).toBeLessThanOrEqual(1)
      cookies.forEach((value, name) => browser.cookies.set(name, value))
      await expect(complete(app, browser, "a")).rejects.toThrow(InvalidSessionTokenError)
      await expect(getSession(app, browser)).rejects.toThrow(invalid)
    }

    expect(await app.database.countOperations("application_action")).toBe(0)
    expect(await app.database.countOperations("identity_verification")).toBe(0)
    await app.database.close()
  })

  test("only a passkey verifies it for a passkey-only account", async () => {
    const { app, browser, passkey } = await setupPasskeyOnly(createDatabase)
    await updatePasskeyOnly(app, browser, passkey, true)
    await startApplicationAction(app, browser, "a")

    expect(
      await browser.run("verify_application_action_user_password", { operationId: "a", password })
    ).toBe("passkey_required")

    expect(await browser.run("issue_identity_verification_email_code")).toBe("passkey_required")
    await expect(complete(app, browser, "a")).rejects.toThrow(IdentityNotVerifiedError)
    await verifyIdentityWithPasskey(app, browser, passkey)
    await complete(app, browser, "a")
    await app.database.close()
  })

  test("turning on passkey-only sign-in ends it on every device", async () => {
    const { app, browser, passkey } = await setupPasskeyOnly(createDatabase)
    const other = app.openBrowser()
    await expectOk(other.run("sign_in", { emailAddress, password }))

    for (const device of [browser, other]) {
      await startApplicationAction(app, device, "a")

      await expectOk(
        device.run("verify_application_action_user_password", { operationId: "a", password })
      )
    }

    await updatePasskeyOnly(app, browser, passkey, true)
    expect(await app.database.countOperations("application_action")).toBe(0)
    expect(await app.database.countOperations("identity_verification")).toBe(0)
    await expect(complete(app, browser, "a")).rejects.toThrow(invalid)
    await expect(complete(app, other, "a")).rejects.toThrow(InvalidSessionTokenError)
    await app.database.close()
  })
})

// One more for the same user, in another browser.
async function startUnverified(app: TestApp): Promise<void> {
  const browser = app.openBrowser()
  await expectOk(browser.run("sign_in", { emailAddress, password }))
  await startApplicationAction(app, browser, "other")
}

test("lasts an hour from the start, however late it is verified", async () => {
  const { app, browser } = await setup()
  await startApplicationAction(app, browser, "a")
  const { createdAt } = await getSession(app, browser)
  advanceTime(59 * minute)
  await verifyIdentityWithEmailCode(app, browser)
  expect((await getSession(app, browser)).createdAt).toEqual(createdAt)
  const cookies = new Map(browser.cookies)
  advanceTime(minute)
  await expect(getSession(app, browser)).rejects.toThrow(invalid)
  await expect(complete(app, browser, "a")).rejects.toThrow(invalid)

  expect(await browser.run("cancel_application_action", { operationId: "a" })).toBe(
    "invalid_application_action_session_token"
  )

  cookies.forEach((value, name) => browser.cookies.set(name, value))
  await app.auth.cleanDatabase()
  expect(await app.database.countOperations("application_action")).toBe(0)
})

test("ends the same way when the operation ID was made for it", async () => {
  const { app, browser } = await setup()

  for (const end of [
    (operationId: string) => expectOk(browser.run("cancel_application_action", { operationId })),
    () => Promise.resolve(advanceTime(hour))
  ]) {
    const operationId = await startApplicationAction(app, browser)
    await verifyIdentityWithEmailCode(app, browser)
    const cookies = new Map(browser.cookies)
    await end(operationId)
    cookies.forEach((value, name) => browser.cookies.set(name, value))
    await expect(complete(app, browser, operationId)).rejects.toThrow(invalid)
  }
})

test("can still be completed just before the hour is over", async () => {
  const { app, browser } = await setup()
  advanceTime(0)
  await startApplicationAction(app, browser, "a")
  await verifyIdentityWithEmailCode(app, browser)
  advanceTime(hour - 2000)
  await complete(app, browser, "a")
})

test("the database checks the time again when it is completed", async () => {
  const { app, browser } = await setup()
  advanceTime(0)
  await startApplicationAction(app, browser, "a")
  await verifyIdentityWithEmailCode(app, browser)
  advanceTime(1000)
  const { run } = singleSteps

  vi.spyOn(singleSteps, "run").mockImplementation(async function (this: DatabaseAdapter, step) {
    if ("delete" in step && step.delete === "verification") {
      expect(step.where.expiresAt).toEqual({ gt: new Date() })
      advanceTime(hour)
      const expiresAt = { gt: new Date() }
      return await run.call(this as never, { ...step, where: { ...step.where, expiresAt } })
    }

    return await run.call(this as never, step)
  })

  await expect(complete(app, browser, "a")).rejects.toThrow(invalid)
  expect(await app.database.countOperations("application_action")).toBe(1)
})

describe("confirming it's you", () => {
  test("with the password", async () => {
    const { app, browser } = await setup()
    await startApplicationAction(app, browser, "a")
    const action = "verify_application_action_user_password"

    expect(await browser.run(action, { operationId: "a", password: "wrong password" })).toBe(
      "incorrect_password"
    )

    await expect(complete(app, browser, "a")).rejects.toThrow(IdentityNotVerifiedError)
    await expectOk(browser.run(action, { operationId: "a", password }))
    expect(browser.cookies.has(identityCookie)).toBe(false)
    expect(await app.database.countOperations("identity_verification")).toBe(0)

    expect(await browser.run(action, { operationId: "a", password })).toBe(
      "user_identity_already_verified"
    )

    await complete(app, browser, "a")
  })

  test("with the password in an app that has nothing else", async () => {
    const { app, browser } = await setup({ methods: ["password"] })
    await startApplicationAction(app, browser, "a")
    expect(await app.database.countOperations("identity_verification")).toBe(0)
    expect(browser.cookies.has(identityCookie)).toBe(false)
    await expectOk(browser.run("cancel_application_action", { operationId: "a" }))
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
    await startApplicationAction(app, browser, "b")

    await expectOk(
      browser.run("verify_application_action_user_password", { operationId: "b", password })
    )

    await complete(app, browser, "b")
    await startApplicationAction(app, browser, "c")
    await expectOk(browser.run("sign_out_all_devices"))
    expect(await app.database.countOperations("application_action")).toBe(0)
    await app.auth.cleanDatabase()
  })

  test("limits password attempts", async () => {
    const { app, browser } = await setup({ rateLimit: "database" })
    await startApplicationAction(app, browser, "a")
    const results: string[] = []

    for (let index = 0; index < 6; index++) {
      results.push(
        await browser.run("verify_application_action_user_password", {
          operationId: "a",
          password: "wrong"
        })
      )
    }

    expect(results).toContain("incorrect_password")
    expect(results.at(-1)).toBe("rate_limited")
  })

  test("with a text in an app that only has phone numbers", async () => {
    const app = await createTestApp({
      methods: ["signinCode"],
      emailAddress: false,
      phoneNumber: true,
      applicationActions
    })

    const browser = app.openBrowser()
    await expectOk(browser.run("start_signup", { phoneNumber: "+14155550123" }))
    const verificationCode = app.lastCode("sendSignupPhoneNumberVerificationCode")

    await expectOk(
      browser.run("verify_signup_phone_number_verification_code", { verificationCode })
    )

    await expectOk(browser.run("complete_code_signup"))
    await startApplicationAction(app, browser, "a")
    await verifyIdentityWithPhoneCode(app, browser)
    await complete(app, browser, "a")
  })

  test("with a passkey", async () => {
    const app = await createTestApp({ applicationActions })
    const browser = app.openBrowser()
    const passkey = createPasskey()
    await signUp(app, browser, { passkey })
    await startApplicationAction(app, browser, "a")
    const oldSignature = await signIdentityVerification(app, browser, passkey)
    await startApplicationAction(app, browser, "b")
    const action = "verify_identity_verification_passkey_webauthn_signature"
    expect(await browser.run(action, oldSignature)).not.toBe("ok")
    await expect(complete(app, browser, "b")).rejects.toThrow(IdentityNotVerifiedError)
    await expectOk(browser.run(action, await signIdentityVerification(app, browser, passkey)))
    await complete(app, browser, "b")
  })

  test("with a connected account in an app that only has OAuth", async () => {
    const app = await createTestApp({
      methods: ["oauth"],
      emailAddress: false,
      notices: false,
      applicationActions
    })

    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    await startApplicationAction(app, browser, "a")

    expect(await verifyIdentityWithOAuth(app, browser, { id: "2" })).toBe(
      "oauth_account_not_connected"
    )

    await expect(complete(app, browser, "a")).rejects.toThrow(IdentityNotVerifiedError)
    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    await complete(app, browser, "a")
  })

  test("not with a method that is turned off", async () => {
    const { app, browser } = await setup({
      methods: ["password"],
      disabledMethods: ["passkey", "signinCode"]
    })

    await startApplicationAction(app, browser, "a")
    expect(browser.cookies.has(identityCookie)).toBe(false)
    expect(await app.database.countOperations("identity_verification")).toBe(0)

    for (const action of [
      "issue_identity_verification_email_code",
      "cancel_identity_verification"
    ] as const) {
      await expect(browser.run(action)).rejects.toThrow("Unexpected response status code 400")
    }

    const { app: codeApp, browser: codeBrowser } = await setupWithoutPassword()
    await startApplicationAction(codeApp, codeBrowser, "a")

    await expect(
      codeBrowser.run("verify_application_action_user_password", { operationId: "a", password })
    ).rejects.toThrow("Unexpected response status code 400")
  })

  test("only for the flow it was started for", async () => {
    const { app, browser } = await setup()
    await startApplicationAction(app, browser, "a")
    await expectOk(browser.run("start_account_deletion"))
    await verifyIdentityWithEmailCode(app, browser)
    await expect(complete(app, browser, "a")).rejects.toThrow(IdentityNotVerifiedError)
    await expectOk(browser.run("cancel_account_deletion"))

    await expectOk(browser.run("start_account_deletion"))
    await startApplicationAction(app, browser, "b")
    await verifyIdentityWithEmailCode(app, browser)
    expect(await browser.run("confirm_account_deletion")).toBe("identity_not_verified")
    await complete(app, browser, "b")
  })
})

async function setupWithoutPassword() {
  const app = await createTestApp({
    methods: ["signinCode"],
    disabledMethods: ["password"],
    applicationActions
  })

  const browser = app.openBrowser()
  await signUp(app, browser, { password: null })
  return { app, browser }
}

describe("only the verified operation can be completed", () => {
  test("not another operation or action", async () => {
    const { app, browser } = await setup()
    await startApplicationAction(app, browser, "a")
    await verifyIdentityWithEmailCode(app, browser)
    await expect(complete(app, browser, "b")).rejects.toThrow(invalid)
    await expect(complete(app, browser, "a", "delete_project")).rejects.toThrow(invalid)
    expect(await getSession(app, browser)).toMatchObject({ identityVerified: true })
    await complete(app, browser, "a")
  })

  test("not without saying which one", async () => {
    const { app, browser } = await setup()

    for (const givenId of [undefined, "a"]) {
      const operationId = await startApplicationAction(app, browser, givenId)
      await verifyIdentityWithEmailCode(app, browser)
      const values = { action: "export_data" } as ApplicationAction

      await expect(
        app.auth.completeApplicationAction(browser.submitPage(), values)
      ).rejects.toThrow("operationId must be a string")

      expect(await getSession(app, browser)).toMatchObject({ operationId, identityVerified: true })
      await complete(app, browser, operationId)
    }
  })

  test("not from another session or account", async () => {
    const { app, browser } = await setup()
    await startApplicationAction(app, browser, "a")
    await verifyIdentityWithEmailCode(app, browser)
    const sameUser = app.openBrowser()
    await expectOk(sameUser.run("sign_in", { emailAddress, password }))
    const otherUser = app.openBrowser()
    await signUp(app, otherUser, { emailAddress: "other@example.com" })

    for (const other of [sameUser, otherUser]) {
      other.cookies.set(cookie, browser.cookies.get(cookie)!)
      await expect(complete(app, other, "a")).rejects.toThrow(invalid)

      expect(await other.run("cancel_application_action", { operationId: "a" })).toBe(
        "session_mismatch"
      )
    }

    await complete(app, browser, "a")
  })

  test("not after its action is taken out of the config", async () => {
    const { app, browser } = await setup()
    await startApplicationAction(app, browser, "a")
    await verifyIdentityWithEmailCode(app, browser)

    const laterApp = await createTestApp({
      applicationActions: ["delete_project"],
      createDatabase: async () => app.database
    })

    await expect(getSession(laterApp, browser)).rejects.toThrow(invalid)
    await expect(complete(laterApp, browser, "a")).rejects.toThrow("is not in applicationActions")
    await expect(complete(laterApp, browser, "a", "delete_project")).rejects.toThrow(invalid)
  })

  test("not after it is cancelled", async () => {
    const { app, browser } = await setup()

    for (const verified of [true, false]) {
      await startApplicationAction(app, browser, "a")

      if (verified) {
        await verifyIdentityWithEmailCode(app, browser)
      }

      const cookies = new Map(browser.cookies)
      await expectOk(browser.run("cancel_application_action", { operationId: "a" }))
      expect(browser.cookies.has(cookie)).toBe(false)
      cookies.forEach((value, name) => browser.cookies.set(name, value))
      await expect(complete(app, browser, "a")).rejects.toThrow(invalid)
      expect(await app.database.countOperations("application_action")).toBe(0)
      expect(await app.database.countOperations("identity_verification")).toBe(0)
    }
  })
})

describe("two tabs in one browser", () => {
  test("the old tab can't cancel, verify or complete the new operation", async () => {
    const { app, browser } = await setup()
    await startApplicationAction(app, browser, "old")
    await expectOk(browser.run("issue_identity_verification_email_code"))
    const oldCode = app.lastCode("sendIdentityVerificationEmailCode")
    await startApplicationAction(app, browser, "new")
    const cookies = new Map(browser.cookies)
    const values = { operationId: "old" }

    expect(await browser.run("cancel_application_action", values)).toBe("conflict")

    expect(
      await browser.run("verify_application_action_user_password", { ...values, password })
    ).toBe("conflict")

    expect(
      await browser.run("verify_identity_verification_email_code", { emailCode: oldCode })
    ).toBe("email_code_not_issued")

    await expect(complete(app, browser, "old")).rejects.toThrow(invalid)
    expect(browser.cookies).toEqual(cookies)
    expect(await getSession(app, browser)).toMatchObject({ identityVerified: false })

    await verifyIdentityWithEmailCode(app, browser)
    expect(await browser.run("cancel_application_action", values)).toBe("conflict")
    await expect(complete(app, browser, "old")).rejects.toThrow(invalid)
    await complete(app, browser, "new")
  })

  test("a provider's answer for the old operation doesn't verify the new one", async () => {
    const { app, browser } = await setup({ methods: allMethodsWithOAuth })
    expect(await signInWithOAuth(app, browser, { emailAddress })).toBe("ok")
    await startApplicationAction(app, browser, "old")
    const authorizationURL = await startOAuthIdentityVerification(browser)
    await startApplicationAction(app, browser, "new")

    // The library sends an answer it can't match to a 4xx response or to the error page.
    await openCallback(browser, app.provider.authorize(authorizationURL)).catch(() => {})
    expect(await getSession(app, browser)).toMatchObject({ identityVerified: false })
    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    await complete(app, browser, "new")
  })
})

describe("the request", () => {
  const operation: ApplicationAction = { action: "export_data", operationId: "a" }

  test("has to be a POST request from the same site", async () => {
    const { app, browser } = await setup()

    for (const name of ["startApplicationAction", "completeApplicationAction"] as const) {
      await expect(app.auth[name](browser.openPage(), operation)).rejects.toThrow(
        "in a POST request"
      )

      for (const site of ["cross-site", "same-site", "none", null]) {
        const request = browser.submitPage()

        if (site === null) {
          request.headers.delete("Sec-Fetch-Site")
        } else {
          request.headers.set("Sec-Fetch-Site", site)
        }

        await expect(app.auth[name](request, operation)).rejects.toThrow("from another site")
      }
    }

    expect(await app.database.countOperations("application_action")).toBe(0)
  })

  test("can come from a trusted origin", async () => {
    const { app, browser } = await setup({ trustedOrigins: ["https://app.example.com"] })
    const request = browser.submitPage()
    request.headers.set("Sec-Fetch-Site", "same-site")
    request.headers.set("Origin", "https://app.example.com")
    await app.auth.startApplicationAction(request, operation)
    expect(await app.database.countOperations("application_action")).toBe(1)
  })

  test("returns the operation ID, and only the headers when completed", async () => {
    const { app, browser } = await setup()

    for (const values of [
      operation,
      { action: "export_data" },
      { action: "export_data", operationId: undefined }
    ]) {
      const started = await app.auth.startApplicationAction(browser.submitPage(), values)
      const { operationId } = started
      expect(started).toEqual({ operationId: expect.any(String), headers: expect.any(Headers) })
      browser.saveCookies(started.headers)
      expect(operationId === "a").toBe(values === operation)
      expect(await getSession(app, browser)).toMatchObject({ operationId })
      await verifyIdentityWithEmailCode(app, browser)

      expect(
        await app.auth.completeApplicationAction(browser.submitPage(), {
          action: "export_data",
          operationId
        })
      ).toEqual({ headers: expect.any(Headers) })
    }
  })

  test("needs a known action, a valid operation ID and a session", async () => {
    const { app, browser } = await setup()

    for (const name of ["startApplicationAction", "completeApplicationAction"] as const) {
      const run = (values: object) =>
        app.auth[name](browser.submitPage(), { ...operation, ...values })

      await expect(run({ action: "other" })).rejects.toThrow("'other' is not in applicationActions")

      for (const operationId of ["", null, 1, {}]) {
        await expect(run({ operationId })).rejects.toThrow("operationId must be a string")
      }

      const request = app.openBrowser().submitPage()
      await expect(app.auth[name](request, operation)).rejects.toThrow(InvalidSessionTokenError)
    }

    await expect(complete(app, browser, "a")).rejects.toThrow(invalid)
    expect(app.logs).toEqual([])
  })

  test("refuses every action when there are none", async () => {
    for (const names of [undefined, []]) {
      const { app, browser } = await setup({ applicationActions: names })

      await expect(startApplicationAction(app, browser, "a")).rejects.toThrow(
        "is not in applicationActions"
      )

      await expect(getSession(app, browser)).rejects.toThrow(invalid)
      await expectOk(browser.run("sign_out"))
      await app.auth.cleanDatabase()
    }
  })
})

describe("cookies", () => {
  const operation = { action: "export_data", operationId: "a" }

  test("are returned when there is no setCookie", async () => {
    const { app, browser } = await setup({ cookies: { domain: "example.com" } })
    await startApplicationAction(app, browser, "a")
    expect(browser.setCookies).toHaveLength(2)

    for (const setCookie of browser.setCookies) {
      expect(setCookie).toContain(
        "; Max-Age=86400; HttpOnly; SameSite=Lax; Path=/; Domain=example.com"
      )

      expect(setCookie).toContain("; Secure")
    }

    await verifyIdentityWithEmailCode(app, browser)
    await complete(app, browser, "a")

    expect(browser.setCookies).toEqual([
      "__Secure-application_action_session_token=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/; Domain=example.com; Secure"
    ])
  })

  test("include the session when it was extended", async () => {
    const { app, browser } = await setup()
    advanceTime(day)
    await startApplicationAction(app, browser, "a")

    expect(browser.setCookies.some((value) => value.startsWith("__Host-session_token="))).toBe(true)
  })

  test("are set with setCookie, and then not returned", async () => {
    const setCookie = vi.fn<SetCookie>()
    const { app, browser } = await setup({ setCookie })
    advanceTime(day)
    const { headers } = await app.auth.startApplicationAction(browser.submitPage(), operation)
    expect([...headers]).toEqual([])

    expect(setCookie.mock.calls.map(([name]) => name)).toEqual([
      "__Host-session_token",
      cookie,
      identityCookie
    ])

    setCookie.mock.calls.forEach(([name, value]) => browser.cookies.set(name, value))
    await verifyIdentityWithEmailCode(app, browser)
    setCookie.mockClear()
    const completed = await app.auth.completeApplicationAction(browser.submitPage(), operation)
    expect([...completed.headers]).toEqual([])

    expect(setCookie).toHaveBeenCalledExactlyOnceWith(cookie, "", {
      maxAge: 0,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      domain: undefined,
      secure: true
    })
  })

  test("starting fails if they can't be set, and completing doesn't", async () => {
    let failing = true
    const cookies: string[][] = []

    const { app, browser } = await setup({
      async setCookie(name, value) {
        if (failing) {
          throw new Error("can't set cookies here")
        }

        cookies.push([name, value])
      }
    })

    await expect(app.auth.startApplicationAction(browser.submitPage(), operation)).rejects.toThrow(
      "unexpected error (request ID"
    )

    expect(app.logs).toMatchObject([{ type: "request_error", action: "startApplicationAction" }])
    failing = false
    await app.auth.startApplicationAction(browser.submitPage(), operation)
    cookies.forEach(([name, value]) => browser.cookies.set(name!, value!))
    await verifyIdentityWithEmailCode(app, browser)
    failing = true

    // It worked, and the cookie is returned instead.
    const { headers } = await app.auth.completeApplicationAction(browser.submitPage(), operation)
    expect(headers.getSetCookie()).toEqual([expect.stringContaining(`${cookie}=; Max-Age=0;`)])
    expect(await app.database.countOperations("application_action")).toBe(0)
    await expect(complete(app, browser, "a")).rejects.toThrow(invalid)
  })
})

test("logs what happened, without the operation", async () => {
  const { app, userId } = await setup({
    methods: allMethodsWithOAuth,
    logs: { requestEvent: true, actionResult: true }
  })

  const clientIPAddress = "192.0.2.1"
  const browser = app.openBrowser({ headers: { "X-Real-IP": clientIPAddress } })
  await expectOk(browser.run("sign_in", { emailAddress, password }))
  app.logs.length = 0
  await startApplicationAction(app, browser, "secret-operation")
  const { id: applicationActionSessionId, sessionId } = await getSession(app, browser)
  const values = { operationId: "secret-operation" }
  await browser.run("verify_application_action_user_password", { ...values, password: "wrong" })
  await browser.run("verify_application_action_user_password", { ...values, password })
  await complete(app, browser, "secret-operation")
  const events = app.logs.filter(({ type }) => type === "action_event")

  expect(events.map(({ event }) => event)).toEqual([
    "application_action_started",
    "application_action_user_password_verification_failed",
    "application_action_user_password_verified",
    "application_action_completed"
  ])

  // The app's own server starts and completes it, so those events have request IDs of their own.
  const requestIds = events.map(({ requestId }) => requestId)
  expect(requestIds).toEqual(events.map(() => expect.stringMatching(/^[a-z2-9]{32}$/)))
  expect(new Set(requestIds).size).toBe(4)
  expect(app.logs.every((log) => log.clientIPAddress === clientIPAddress)).toBe(true)

  expect(
    app.logs.flatMap(({ type, requestId, action }) =>
      type === "action_event" ? [] : [[requestId, action]]
    )
  ).toEqual([
    [requestIds[1], "verify_application_action_user_password"],
    [requestIds[2], "verify_application_action_user_password"]
  ])

  expect(events.at(-1)!.tags).toEqual({
    sessionId,
    userId,
    applicationActionSessionId,
    applicationAction: "export_data"
  })

  expect(JSON.stringify(app.logs)).not.toContain("secret-operation")
})

test("nothing starts for a session that has just been deleted", async () => {
  const { app, browser } = await setup({ createDatabase: createSQLiteDatabaseWithoutForeignKeys })
  const database = app.database.database as DatabaseAdapter
  const transaction = database.transaction.bind(database)

  vi.spyOn(database, "transaction").mockImplementationOnce(async (statements) => {
    await app.database.query("DELETE FROM session")
    return await transaction(statements)
  })

  await expect(startApplicationAction(app, browser, "a")).rejects.toThrow(InvalidSessionTokenError)

  expect(await app.database.countOperations("application_action")).toBe(0)
  expect(await app.database.countOperations("identity_verification")).toBe(0)
})
