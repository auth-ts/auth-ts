import { describe, expect, test } from "vitest"
import { type SessionTokenKey, sessionTokenCookieNames } from "../src/action_definitions"
import {
  InvalidAccountDeletionSessionTokenError,
  InvalidAccountRecoverySessionTokenError,
  InvalidApplicationActionSessionTokenError,
  InvalidEmailAddressUpdateSessionTokenError,
  InvalidEmailCodeSigninSessionTokenError,
  InvalidIdentityVerificationSessionTokenError,
  InvalidOAuthAccountConnectionSessionTokenError,
  InvalidOAuthAccountDisconnectionSessionTokenError,
  InvalidOAuthSigninSessionTokenError,
  InvalidPasskeyDeletionSessionTokenError,
  InvalidPasskeyOnlyUpdateSessionTokenError,
  InvalidPasskeyRegistrationSessionTokenError,
  InvalidPasswordResetTokenError,
  InvalidPasswordUpdateSessionTokenError,
  InvalidPhoneCodeSigninSessionTokenError,
  InvalidPhoneNumberUpdateSessionTokenError,
  InvalidRecoveryCodeGenerationSessionTokenError,
  InvalidSessionDeletionSessionTokenError,
  InvalidSessionTokenError,
  InvalidSignupSessionTokenError,
  InvalidTwoFactorDeletionSessionTokenError,
  InvalidTwoFactorRegistrationSessionTokenError,
  InvalidTwoFactorVerificationSessionTokenError,
  InvalidUsernameUpdateSessionTokenError,
  ItemNotFoundError
} from "../src/index"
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
import { recordSteps, runBefore } from "./helpers/steps"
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

// What each token is called in errors and logs, and the functions for pages that validate it.
const flows = {
  sessionToken: {
    validate: "validateRequestSessionToken",
    invalidTokenError: InvalidSessionTokenError,
    label: "session"
  },
  signupSessionToken: {
    validate: "validateRequestSignupSessionToken",
    invalidTokenError: InvalidSignupSessionTokenError,
    label: "signup session"
  },
  emailCodeSigninSessionToken: {
    validate: "validateRequestEmailCodeSigninSessionToken",
    invalidTokenError: InvalidEmailCodeSigninSessionTokenError,
    label: "email code signin session"
  },
  phoneCodeSigninSessionToken: {
    validate: "validateRequestPhoneCodeSigninSessionToken",
    invalidTokenError: InvalidPhoneCodeSigninSessionTokenError,
    label: "phone code signin session"
  },
  identityVerificationSessionToken: {
    validate: "validateRequestIdentityVerificationSessionToken",
    invalidTokenError: InvalidIdentityVerificationSessionTokenError,
    label: "identity verification session"
  },
  emailAddressUpdateSessionToken: {
    validate: "validateRequestEmailAddressUpdateSessionToken",
    invalidTokenError: InvalidEmailAddressUpdateSessionTokenError,
    label: "email address update session"
  },
  phoneNumberUpdateSessionToken: {
    validate: "validateRequestPhoneNumberUpdateSessionToken",
    invalidTokenError: InvalidPhoneNumberUpdateSessionTokenError,
    label: "phone number update session"
  },
  usernameUpdateSessionToken: {
    validate: "validateRequestUsernameUpdateSessionToken",
    invalidTokenError: InvalidUsernameUpdateSessionTokenError,
    label: "username update session"
  },
  passkeyRegistrationSessionToken: {
    validate: "validateRequestPasskeyRegistrationSessionToken",
    invalidTokenError: InvalidPasskeyRegistrationSessionTokenError,
    label: "passkey registration session"
  },
  passkeyDeletionSessionToken: {
    validate: "validateRequestPasskeyDeletionSessionToken",
    invalidTokenError: InvalidPasskeyDeletionSessionTokenError,
    label: "passkey deletion session"
  },
  passkeyOnlyUpdateSessionToken: {
    validate: "validateRequestPasskeyOnlyUpdateSessionToken",
    invalidTokenError: InvalidPasskeyOnlyUpdateSessionTokenError,
    label: "passkey only update session"
  },
  recoveryCodeGenerationSessionToken: {
    validate: "validateRequestRecoveryCodeGenerationSessionToken",
    invalidTokenError: InvalidRecoveryCodeGenerationSessionTokenError,
    label: "recovery code generation session"
  },
  accountRecoverySessionToken: {
    validate: "validateRequestAccountRecoverySessionToken",
    invalidTokenError: InvalidAccountRecoverySessionTokenError,
    label: "account recovery session"
  },
  sessionDeletionSessionToken: {
    validate: "validateRequestSessionDeletionSessionToken",
    invalidTokenError: InvalidSessionDeletionSessionTokenError,
    label: "session deletion session"
  },
  applicationActionSessionToken: {
    validate: "validateRequestApplicationActionSessionToken",
    invalidTokenError: InvalidApplicationActionSessionTokenError,
    label: "application action session"
  },
  accountDeletionSessionToken: {
    validate: "validateRequestAccountDeletionSessionToken",
    invalidTokenError: InvalidAccountDeletionSessionTokenError,
    label: "account deletion session"
  },
  passwordUpdateSessionToken: {
    validate: "validateRequestPasswordUpdateSessionToken",
    invalidTokenError: InvalidPasswordUpdateSessionTokenError,
    label: "password update session"
  },
  passwordResetSessionToken: {
    validate: "validateRequestPasswordResetToken",
    invalidTokenError: InvalidPasswordResetTokenError,
    label: "password reset session"
  },
  oauthSigninSessionToken: {
    validate: "validateRequestOAuthSigninSessionToken",
    invalidTokenError: InvalidOAuthSigninSessionTokenError,
    label: "oauth signin session"
  },
  oauthAccountConnectionSessionToken: {
    validate: "validateRequestOAuthAccountConnectionSessionToken",
    invalidTokenError: InvalidOAuthAccountConnectionSessionTokenError,
    label: "oauth account connection session"
  },
  oauthAccountDisconnectionSessionToken: {
    validate: "validateRequestOAuthAccountDisconnectionSessionToken",
    invalidTokenError: InvalidOAuthAccountDisconnectionSessionTokenError,
    label: "oauth account disconnection session"
  },
  twoFactorVerificationSessionToken: {
    validate: "validateRequestTwoFactorVerificationSessionToken",
    invalidTokenError: InvalidTwoFactorVerificationSessionTokenError,
    label: "two factor verification session"
  },
  twoFactorRegistrationSessionToken: {
    validate: "validateRequestTwoFactorRegistrationSessionToken",
    invalidTokenError: InvalidTwoFactorRegistrationSessionTokenError,
    label: "two factor registration session"
  },
  twoFactorDeletionSessionToken: {
    validate: "validateRequestTwoFactorDeletionSessionToken",
    invalidTokenError: InvalidTwoFactorDeletionSessionTokenError,
    label: "two factor deletion session"
  }
} as const satisfies Record<
  SessionTokenKey,
  { validate: keyof TestApp["auth"]; invalidTokenError: new () => Error; label: string }
>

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

describe.each(Object.keys(flows) as SessionTokenKey[])("%s on a page", (tokenKey) => {
  const { validate, invalidTokenError, label } = flows[tokenKey]
  const table = tokenKey === "sessionToken" ? "session" : "verification"
  const cookieName = `__Host-${sessionTokenCookieNames[tokenKey]}`
  const recordRead = { findOne: table }

  // Two-step verification also reads the user's methods, but only once it has found its record.
  const reads =
    tokenKey === "twoFactorVerificationSessionToken"
      ? [recordRead, { findMany: "twoFactor" }]
      : [recordRead]

  async function startFlow() {
    const app = await createTestApp({
      methods: allMethodsWithOAuth,
      allowPasskeyOnly: true,
      phoneNumber: true,
      username: true,
      twoFactor,
      applicationActions: ["export_data"]
    })

    const browser = await startEveryFlow(app, emailAddress)
    const token = browser.cookies.get(cookieName)!

    // This session is only there for users with two-step verification.
    if (tokenKey === "twoFactorVerificationSessionToken") {
      await setTwoFactorMethods(app, ["email_code"])
    }

    app.logs.length = 0

    return {
      app,
      browser,
      token,
      id: token.split(".")[0]!,
      steps: recordSteps(),
      run: async (): Promise<object> => await app.auth[validate](browser.openPage())
    }
  }

  test("returns the session without other reads", async () => {
    const { app, token, id, steps, run } = await startFlow()
    const result = await run()

    expect(result).toEqual({
      [tokenKey.slice(0, -"Token".length)]: expect.objectContaining({ id }),
      [tokenKey]: token
    })

    expect(steps.getSingleSteps()).toMatchObject(reads)
    expect(steps.getTransactions()).toEqual([])
    expect(app.logs).toEqual([])
  })

  test("refuses a malformed token without reading the database", async () => {
    const { app, browser, token, id, steps, run } = await startFlow()

    for (const malformed of ["", id, `${id}.!`, `${token}.a`]) {
      browser.cookies.set(cookieName, malformed)
      const error = await run().catch((error: unknown) => error)
      expect(error).toBeInstanceOf(invalidTokenError)
      expect((error as Error).message).toBe(`invalid ${label} token`)
    }

    expect(steps.getSingleSteps()).toEqual([])
    expect(steps.getTransactions()).toEqual([])
    expect(app.logs).toEqual([])
  })

  test("refuses a missing record, another secret and an expired session without other reads", async () => {
    const { app, browser, token, id, steps, run } = await startFlow()

    async function expectInvalid(invalidToken: string, expectedReads: object[]): Promise<void> {
      browser.cookies.set(cookieName, invalidToken)
      steps.clear()
      const error = await run().catch((error: unknown) => error)
      expect(error).toBeInstanceOf(invalidTokenError)
      expect((error as Error).message).toBe(`invalid ${label} token`)
      expect(steps.getSingleSteps()).toMatchObject(expectedReads)
      expect(steps.getTransactions()).toEqual([])
    }

    await expectInvalid(`a.${token.split(".")[1]}`, [recordRead])
    await expectInvalid(`${id}.${Buffer.alloc(32).toString("base64")}`, reads)
    await expectInvalid(`${id}.${Buffer.alloc(31).toString("base64")}`, reads)
    const now = Math.floor(Date.now() / 1000)
    await app.database.query(`UPDATE ${table} SET expires_at = ${now} WHERE id = '${id}'`)
    await expectInvalid(token, [recordRead])
    expect(app.logs).toEqual([])
  })

  test("a failed read is an unexpected error that names the session", async () => {
    const { app, browser, steps, run } = await startFlow()
    const cookies = new Map(browser.cookies)
    steps.restore()

    const read = runBefore(
      (step) => "findOne" in step && step.findOne === table,
      () => Promise.reject(new Error("the database is down"))
    )

    const error = await run().catch((error: unknown) => error)
    expect(read.hasRun()).toBe(true)
    expect(error).not.toBeInstanceOf(invalidTokenError)
    expect((error as Error).message).toMatch(/^unexpected error \(request ID: .+\)$/)
    expect(browser.cookies).toEqual(cookies)

    expect(app.logs).toMatchObject([
      {
        type: "request_error",
        action: validate,
        message: `Error: failed to get ${label}: Error: the database is down`
      }
    ])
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

const flowSessionActions = actions.filter(
  ({ sessions }) => sessions.length > 0 && sessions.at(-1) !== "sessionToken"
)

test.each(flowSessionActions)(
  "$name returns unexpected_error if only the session of its flow can't be read",
  async ({ name, sessions, run }) => {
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
    const { label } = flows[sessions.at(-1)!]

    expect(app.logs[0]!.message).toMatch(
      new RegExp(
        `^failed to validate ${label}( token)?: Error: failed to get ${label}: Error: the database is down$`
      )
    )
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
