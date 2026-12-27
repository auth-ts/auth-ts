import { describe, expect, test } from "vitest"
import { sessionTokenCookieNames } from "../src/action_definitions"
import { ItemNotFoundError } from "../src/index"
import { actions } from "./helpers/actions"
import {
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  expectOk,
  getSessionId,
  oauthURLs,
  password,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startPasskeyOnlyFlows,
  startApplicationAction,
  type TestApp,
  type TestAppOptions
} from "./helpers/app"
import { runBefore } from "./helpers/steps"
import { setTwoFactorMethods } from "./helpers/two_factor"

const emailAddress = "user@example.com"
const twoFactor: TestAppOptions["twoFactor"] = { methods: ["email_code", "phone_code", "totp"] }

async function startEveryFlow(
  app: TestApp,
  emailAddress: string,
  phoneNumber = "+14155550123"
): Promise<Browser> {
  const browser = app.openBrowser()
  const userId = await signUp(app, browser, { emailAddress })

  await app.database.query(
    `UPDATE "user" SET phone_number = '${phoneNumber}' WHERE id = '${userId}'`
  )

  const oauthBrowser = app.openBrowser()
  expect(await signInWithOAuth(app, oauthBrowser, { id: emailAddress, emailAddress })).toBe("ok")
  await expectOk(oauthBrowser.run("sign_out"))
  const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)

  await expectOk(
    browser.run("start_oauth_account_disconnection", { oauthAccountId: oauthAccount!.id })
  )

  await expectOk(browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs }))
  await expectOk(browser.run("start_oauth_signin", { provider: "acme", ...oauthURLs }))
  const passkeyId = await registerPasskey(app, browser)
  await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
  await startPasskeyOnlyFlows(app, browser, `user-${phoneNumber.slice(-3)}`)
  await expectOk(browser.run("start_passkey_registration"))
  await expectOk(browser.run("start_email_address_update"))
  await expectOk(browser.run("start_phone_number_update"))
  await expectOk(browser.run("start_session_deletion", { allOtherDevices: true }))
  await startApplicationAction(app, browser, "a")
  await expectOk(browser.run("start_account_deletion"))
  await expectOk(browser.run("start_password_update"))
  await expectOk(browser.run("start_two_factor_registration"))
  await setTwoFactorMethods(app, ["email_code"])
  await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod: "email_code" }))
  expect(await browser.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
  await setTwoFactorMethods(app, [])
  await expectOk(browser.run("start_password_reset", { emailAddress }))
  await expectOk(browser.run("start_email_code_signin", { emailAddress }))
  await expectOk(browser.run("start_phone_code_signin", { phoneNumber }))
  await expectOk(browser.run("start_signup", { emailAddress: `new-${emailAddress}` }))
  browser.cookies.delete(`__Host-session_token_${getSessionId(browser)}`)

  expect([...browser.cookies.keys()].sort()).toEqual(
    Object.values(sessionTokenCookieNames)
      .map((name) => `__Host-${name}`)
      .sort()
  )

  return browser
}

const otherToken = `a.${Buffer.alloc(32).toString("base64")}`

describe.each(actions.filter(({ sessions }) => sessions.length > 0))("$name", (action) => {
  test("refuses a session that is missing, made up or for something else", async () => {
    const app = await createTestApp({
      methods: allMethodsWithOAuth,
      allowPasskeyOnly: true,
      phoneNumber: true,
      username: true,
      twoFactor,
      applicationActions: ["export_data"]
    })

    const browser = await startEveryFlow(app, emailAddress)

    if (action.name.includes("two_factor")) {
      await setTwoFactorMethods(app, ["email_code"])
    }

    const cookies = new Map(browser.cookies)

    for (const session of action.sessions) {
      const name = `__Host-${sessionTokenCookieNames[session]}`
      const [id] = cookies.get(name)!.split(".")
      const wrongSecret = `${id}.${Buffer.alloc(32).toString("base64")}`
      const others = [...cookies.keys()].filter((cookie) => cookie !== name)
      const otherTokens = others.map((cookie) => cookies.get(cookie)!)

      for (const token of [null, "", otherToken, wrongSecret, ...otherTokens]) {
        cookies.forEach((value, cookie) => browser.cookies.set(cookie, value))

        if (token === null) {
          browser.cookies.delete(name)
        } else {
          browser.cookies.set(name, token)
        }

        expect(await action.run(browser)).toBe(`invalid_${sessionTokenCookieNames[session]}`)
        expect(browser.cookies.has(name)).toBe(false)

        expect(browser.cookies.has("__Host-session_token")).toBe(session !== "sessionToken")
      }
    }
  })
})

const flowActions = actions.filter(({ sessions }) => sessions.length === 2)

test.each(flowActions)("$name refuses another user's session", async ({ sessions, run }) => {
  const app = await createTestApp({
    methods: allMethodsWithOAuth,
    allowPasskeyOnly: true,
    phoneNumber: true,
    username: true,
    twoFactor,
    applicationActions: ["export_data"]
  })

  const browser = await startEveryFlow(app, emailAddress)
  const otherBrowser = await startEveryFlow(app, "other@example.com", "+14155550124")
  const name = `__Host-${sessionTokenCookieNames[sessions[1]!]}`
  browser.cookies.set(name, otherBrowser.cookies.get(name)!)
  expect(await run(browser)).toBe("session_mismatch")
  expect(browser.cookies.has(name)).toBe(false)
  expect(browser.cookies.has("__Host-session_token")).toBe(true)
})

test.each(actions)(
  "$name returns unexpected_error if the database fails",
  async ({ name, options, run }) => {
    const app = await createTestApp({
      session: { accountSwitching: options?.includes("accountSwitching") },
      methods: allMethodsWithOAuth,
      allowPasskeyOnly: true,
      phoneNumber: true,
      username: true,
      twoFactor,
      applicationActions: ["export_data"]
    })

    const browser = await startEveryFlow(app, emailAddress)
    const cookies = new Map(browser.cookies)
    await app.database.close()
    expect(await run(browser)).toBe("unexpected_error")
    expect(browser.cookies).toEqual(cookies)
    expect(app.logs).toHaveLength(1)
    expect(app.logs[0]).toMatchObject({ type: "action_internal_error", action: name })
  }
)

test.each(flowActions)(
  "$name returns unexpected_error if only its second session can't be read",
  async ({ name, run }) => {
    const app = await createTestApp({
      methods: allMethodsWithOAuth,
      allowPasskeyOnly: true,
      phoneNumber: true,
      username: true,
      twoFactor,
      applicationActions: ["export_data"]
    })

    const browser = await startEveryFlow(app, emailAddress)
    const cookies = new Map(browser.cookies)

    const read = runBefore(
      (step) => "findOne" in step && step.findOne === "verification",
      () => Promise.reject(new Error("the database is down"))
    )

    expect(await run(browser)).toBe("unexpected_error")
    expect(read.hasRun()).toBe(true)
    expect(browser.cookies).toEqual(cookies)
    expect(app.logs).toHaveLength(1)
    expect(app.logs[0]).toMatchObject({ type: "action_internal_error", action: name })
    expect(app.logs[0]!.message).toMatch(/^failed to validate .+: Error: the database is down$/)
  }
)

// Returns a function that puts back every row as it is now.
async function saveRows({ database }: TestApp): Promise<() => Promise<void>> {
  const tables = await database.tables()

  for (const table of tables) {
    await database.query(`CREATE TEMP TABLE "saved_${table}" AS SELECT * FROM "${table}"`)
  }

  return async () => {
    // Otherwise, the order of the tables would matter.
    await database.query("PRAGMA foreign_keys = OFF")

    for (const table of tables) {
      await database.query(`DELETE FROM "${table}"`)
      await database.query(`INSERT INTO "${table}" SELECT * FROM "saved_${table}"`)
    }

    await database.query("PRAGMA foreign_keys = ON")
  }
}

// Fails each step of the database in turn, so this also gets past the sessions, to rate limits and to
// what the action reads and saves. Each attempt starts with the same rows and no rate limits, because
// one that is refused early would hide the steps after it.
test.each(actions)(
  "$name is the action in the logs, whichever step of the database fails",
  async ({ name, options, run }) => {
    const app = await createTestApp({
      session: { accountSwitching: options?.includes("accountSwitching") },
      methods: allMethodsWithOAuth,
      allowPasskeyOnly: true,
      phoneNumber: true,
      username: true,
      twoFactor,
      applicationActions: ["export_data"]
    })

    const browser = await startEveryFlow(app, emailAddress)

    if (name.includes("two_factor")) {
      await setTwoFactorMethods(app, ["email_code"])
    }

    await app.database.query("DELETE FROM rate_limit")
    const restoreRows = await saveRows(app)
    const cookies = new Map(browser.cookies)
    let failedStep = 0
    let hasFailed = true
    let result: string | undefined

    while (hasFailed) {
      failedStep++
      let step = 0
      app.logs.length = 0
      await restoreRows()
      browser.cookies.clear()
      cookies.forEach((value, cookie) => browser.cookies.set(cookie, value))

      const failure = runBefore(
        () => ++step === failedStep,
        () => Promise.reject(new Error("the database is down"))
      )

      result = await run(browser)
      hasFailed = failure.hasRun()
      failure.restore()

      if (hasFailed) {
        expect(app.logs, `step ${failedStep}`).toMatchObject([
          { type: "action_internal_error", action: name }
        ])
      }
    }

    // The last attempt is the only one where nothing failed.
    expect(failedStep).toBeGreaterThan(1)
    expect(result).not.toBe("rate_limited")

    if (name === "start_phone_code_signin") {
      expect(result).toBe("ok")
    }
  }
)

// His basic example has no error code for these when another request gets there first.
const withoutConflict = [
  "verify_phone_number_update_user_password",
  "verify_email_address_update_user_password",
  "verify_account_deletion_user_password",
  "cancel_password_update",
  "cancel_password_reset"
]

const repeatedActions = actions.filter(({ name }) => !withoutConflict.includes(name))

test.each(repeatedActions)("$name can be sent four times at once", async ({ options, run }) => {
  const app = await createTestApp({
    session: { accountSwitching: options?.includes("accountSwitching") },
    methods: allMethodsWithOAuth,
    allowPasskeyOnly: true,
    phoneNumber: true,
    username: true,
    twoFactor,
    applicationActions: ["export_data"]
  })

  const browser = await startEveryFlow(app, emailAddress)
  const cookies = new Map(browser.cookies)

  const results = await Promise.all(
    Array.from({ length: 4 }, () => {
      const tab = app.openBrowser()
      cookies.forEach((value, name) => tab.cookies.set(name, value))
      return run(tab)
    })
  )

  expect(results).not.toContain("unexpected_error")
  expect(app.logs).toEqual([])
})

test("the functions for pages refuse a visitor without a session", async () => {
  const app = await createTestApp({
    methods: allMethodsWithOAuth,
    allowPasskeyOnly: true,
    phoneNumber: true,
    username: true,
    twoFactor,
    applicationActions: ["export_data"]
  })

  const page = new Request("https://example.com/")

  const names = [
    "validateRequestSessionToken",
    "validateRequestSignupSessionToken",
    "validateRequestEmailCodeSigninSessionToken",
    "validateRequestPhoneCodeSigninSessionToken",
    "validateRequestPhoneNumberUpdateSessionToken",
    "validateRequestIdentityVerificationSessionToken",
    "validateRequestEmailAddressUpdateSessionToken",
    "validateRequestPasskeyRegistrationSessionToken",
    "validateRequestPasskeyDeletionSessionToken",
    "validateRequestSessionDeletionSessionToken",
    "validateRequestAccountDeletionSessionToken",
    "validateRequestPasswordUpdateSessionToken",
    "validateRequestPasswordResetToken",
    "validateRequestOAuthSigninSessionToken",
    "validateRequestOAuthAccountConnectionSessionToken",
    "validateRequestOAuthAccountDisconnectionSessionToken",
    "validateRequestUsernameUpdateSessionToken",
    "validateRequestPasskeyOnlyUpdateSessionToken",
    "validateRequestRecoveryCodeGenerationSessionToken",
    "validateRequestAccountRecoverySessionToken",
    "validateRequestTwoFactorVerificationSessionToken",
    "validateRequestTwoFactorRegistrationSessionToken",
    "validateRequestTwoFactorDeletionSessionToken"
  ] as const

  for (const name of names) {
    await expect(app.auth[name](page)).rejects.toThrow(/^invalid /)
  }

  await expect(app.auth.getUser("a")).rejects.toThrow(ItemNotFoundError)

  await expect(app.auth.getEmailCodeSigninSessionUserEmailAddress("a")).rejects.toThrow(
    ItemNotFoundError
  )

  await expect(app.auth.getPasswordResetUserEmailAddress("a")).rejects.toThrow(ItemNotFoundError)
  await expect(app.auth.getPasswordResetUserPhoneNumber("a")).rejects.toThrow(ItemNotFoundError)

  await expect(app.auth.getPhoneCodeSigninSessionUserPhoneNumber("a")).rejects.toThrow(
    ItemNotFoundError
  )

  await expect(app.auth.getOAuthAccount("a")).rejects.toThrow(ItemNotFoundError)
  await expect(app.auth.getOAuthAccessToken("a")).rejects.toThrow(ItemNotFoundError)
  expect(app.logs).toEqual([])
})

const lastActions = [
  "cancel_phone_number_update",
  "cancel_email_address_update",
  "cancel_passkey_registration",
  "cancel_passkey_deletion",
  "cancel_session_deletion",
  "cancel_application_action",
  "cancel_account_deletion",
  "confirm_passkey_deletion",
  "confirm_session_deletion",
  "confirm_account_deletion",
  "set_password_update_new_password",
  "set_password_reset_new_password",
  "set_signup_password",
  "complete_signup_without_passkey_registration",
  "cancel_oauth_signin",
  "cancel_oauth_account_connection",
  "cancel_oauth_account_disconnection",
  "confirm_oauth_account_disconnection",
  "cancel_username_update",
  "set_username_update_new_username",
  "cancel_passkey_only_update",
  "confirm_passkey_only_update",
  "cancel_recovery_code_generation",
  "confirm_recovery_code_generation",
  "cancel_account_recovery",
  "cancel_two_factor_verification",
  "cancel_two_factor_registration",
  "cancel_two_factor_deletion",
  "confirm_two_factor_deletion"
]

const finishingActions = actions.filter(({ name }) => lastActions.includes(name))

test.each(finishingActions)(
  "$name succeeds once when sent four times at once",
  async ({ name, run }) => {
    const app = await createTestApp({
      methods: allMethodsWithOAuth,
      allowPasskeyOnly: true,
      phoneNumber: true,
      username: true,
      twoFactor,
      applicationActions: ["export_data"]
    })

    const browser = await startEveryFlow(app, emailAddress)
    await app.database.query("UPDATE verification SET identity_verified = TRUE")

    if (name.includes("two_factor")) {
      await setTwoFactorMethods(app, ["email_code"])
    }

    const results = await Promise.all(Array.from({ length: 4 }, () => run(browser)))
    expect(results.filter((result) => result === "ok")).toHaveLength(1)
    expect(results).not.toContain("unexpected_error")
  }
)
