import { describe, expect, test, vi } from "vitest"
import {
  type SessionTokenKey,
  sessionTokenCookieNames,
  type VerifyingAction,
  verifyingActionSessionTokenKeys
} from "../src/action_definitions"
import {
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  expectOk,
  generateRecoveryCodes,
  getSessionDeletionValues,
  oauthURLs,
  password,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startApplicationAction,
  type TestApp,
  type TestAppOptions,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import { isWrite, runBefore } from "./helpers/steps"
import { setTwoFactorMethods } from "./helpers/two_factor"

interface Account {
  app: TestApp
  browser: Browser
  passkeyId: string
  oauthAccountId: string
}

type Start = (account: Account) => Promise<string>

// Each has its own cookie, and is deleted together with its identity check.
const starts: Record<Exclude<VerifyingAction, "application_action">, Record<string, Start>> = {
  email_address_update: {
    email_address_update: ({ browser }) => browser.run("start_email_address_update")
  },
  phone_number_update: {
    phone_number_update: ({ browser }) => browser.run("start_phone_number_update")
  },
  username_update: {
    username_update: ({ browser }) => browser.run("start_username_update")
  },
  password_update: {
    async password_update({ app, browser }) {
      await setTwoFactorMethods(app, ["email_code"])
      return await browser.run("start_password_update")
    },
    async initial_password_update({ app, browser }) {
      await app.database.query("UPDATE user SET password_hash = NULL, password_salt = NULL")
      return await browser.run("start_password_update")
    }
  },
  passkey_registration: {
    passkey_registration: ({ browser }) => browser.run("start_passkey_registration")
  },
  passkey_deletion: {
    passkey_deletion: ({ browser, passkeyId }) =>
      browser.run("start_passkey_deletion", { passkeyId })
  },
  passkey_only_update: {
    async passkey_only_update({ app, browser }) {
      await generateRecoveryCodes(app, browser)
      return await browser.run("start_passkey_only_update", { passkeyOnly: true })
    },
    async passkey_only_removal({ app, browser }) {
      await app.database.query("UPDATE user SET passkey_only = TRUE")
      return await browser.run("start_passkey_only_update", { passkeyOnly: false })
    }
  },
  recovery_code_generation: {
    recovery_code_generation: ({ browser }) => browser.run("start_recovery_code_generation")
  },
  session_deletion: {
    async session_deletion({ app, browser }) {
      const other = app.openBrowser()
      expect(await signInWithOAuth(app, other)).toBe("ok")
      const { session } = await app.auth.validateRequestSessionToken(other.openPage())
      return await browser.run("start_session_deletion", { sessionId: session.id })
    },
    other_sessions_deletion: ({ browser }) =>
      browser.run("start_session_deletion", { allOtherDevices: true })
  },
  account_deletion: {
    account_deletion: ({ browser }) => browser.run("start_account_deletion")
  },
  oauth_account_connection: {
    oauth_account_connection: ({ browser }) =>
      browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs })
  },
  oauth_account_disconnection: {
    oauth_account_disconnection: ({ browser, oauthAccountId }) =>
      browser.run("start_oauth_account_disconnection", { oauthAccountId })
  },
  two_factor_registration: {
    two_factor_registration: ({ browser }) => browser.run("start_two_factor_registration")
  },
  two_factor_deletion: {
    async two_factor_deletion({ app, browser }) {
      await setTwoFactorMethods(app, ["email_code"])
      return await browser.run("start_two_factor_deletion", { twoFactorMethod: "email_code" })
    }
  }
}

const flows = Object.entries(starts).flatMap(([verifyingAction, variants]) =>
  Object.entries(variants).map(([action, start]) => ({ verifyingAction, action, start }))
)

const action = "cancel_identity_verification"
const sessionCookie = `__Host-${sessionTokenCookieNames.sessionToken}`
const identityCookie = `__Host-${sessionTokenCookieNames.identityVerificationSessionToken}`

async function createAccount(): Promise<Account> {
  const app = await createTestApp({
    methods: allMethodsWithOAuth,
    allowPasskeyOnly: true,
    phoneNumber: true,
    username: true,
    twoFactor: { methods: ["email_code"] },
    applicationActions: ["export_data"],
    logs: { actionResult: true, requestEvent: true }
  })

  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await app.database.query("UPDATE user SET phone_number = '+14155550123'")
  await expectOk(browser.run("set_username", { username: "davey" }))
  const passkeyId = await registerPasskey(app, browser)
  expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")
  const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
  return { app, browser, passkeyId, oauthAccountId: oauthAccount!.id }
}

const getActions = async (app: TestApp) =>
  (await app.database.query("SELECT action FROM verification ORDER BY action")).map(
    (row) => row.action
  )

describe.each(flows)("cancelling the identity check of $action", (flow) => {
  async function start() {
    const account = await createAccount()
    await expectOk(flow.start(account))
    expect(await getActions(account.app)).toEqual([flow.action, "identity_verification"].sort())
    account.app.logs.length = 0
    return account
  }

  test("deletes both", async () => {
    const { app, browser } = await start()

    expect(await browser.sendAction(action)).toMatchObject({
      ok: true,
      values: { cancelledAction: flow.verifyingAction }
    })

    expect(await getActions(app)).toEqual([])
    expect([...browser.cookies.keys()]).toEqual([sessionCookie])
    expect(app.logs).toMatchObject([{ type: "action_success_result", action }])
  })

  test("returns conflict once another request ended it", async () => {
    const { app, browser } = await start()
    const cookies = new Map(browser.cookies)

    runBefore(
      (step) => isWrite(step, "verification"),
      () => app.database.query("DELETE FROM verification")
    )

    expect(await browser.run(action)).toBe("conflict")
    expect(browser.cookies).toEqual(cookies)
    expect(app.logs).toMatchObject([{ type: "action_error_result", errorCode: "conflict" }])
  })

  test("returns unexpected_error if it can't be deleted", async () => {
    const { app, browser } = await start()
    const cookies = new Map(browser.cookies)

    runBefore(
      (step) => isWrite(step, "verification"),
      () => Promise.reject(new Error("the database is down"))
    )

    expect(await browser.run(action)).toBe("unexpected_error")
    vi.restoreAllMocks()
    expect(await getActions(app)).toHaveLength(2)
    expect(browser.cookies).toEqual(cookies)
    const name = flow.verifyingAction.replaceAll("_", " ")

    expect(app.logs).toMatchObject([
      {
        type: "action_internal_error",
        action,
        message: `failed to delete ${name} session: Error: the database is down`
      },
      { type: "action_error_result", errorCode: "unexpected_error" }
    ])
  })
})

test("the identity check of an application action isn't cancelled without its operation ID", async () => {
  const { app, browser } = await createAccount()
  await startApplicationAction(app, browser, "a")
  const cookies = new Map(browser.cookies)
  app.logs.length = 0
  expect(await browser.run(action)).toBe("conflict")
  expect(await getActions(app)).toEqual(["application", "identity_verification"])
  expect(browser.cookies).toEqual(cookies)
  expect(app.logs).toMatchObject([{ type: "action_error_result", errorCode: "conflict" }])
})

// Such as one from another version. The names every object has aren't actions either.
test.each(["other", "", "constructor", "__proto__", "toString"])(
  "an identity check for an unknown action isn't cancelled: %j",
  async (verifyingAction) => {
    const { app, browser } = await createAccount()
    await expectOk(browser.run("start_account_deletion"))

    await app.database.query(
      `UPDATE verification SET identifier = '${verifyingAction}' WHERE action = 'identity_verification'`
    )

    const cookies = new Map(browser.cookies)
    app.logs.length = 0
    expect(await browser.run(action)).toBe("unexpected_error")
    expect(await getActions(app)).toEqual(["account_deletion", "identity_verification"])
    expect(browser.cookies).toEqual(cookies)
    expect(browser.cookies.has(identityCookie)).toBe(true)

    expect(app.logs).toMatchObject([
      {
        type: "action_internal_error",
        action,
        message: `unknown identity verification session verifying action '${verifyingAction}'`
      },
      { type: "action_error_result", errorCode: "unexpected_error" }
    ])
  }
)

// The changes an app with only passwords has. Each can be verified with just the password.
const passwordFlows = {
  email_address_update: {
    start: (_, browser) => browser.run("start_email_address_update"),
    verify: (browser) => browser.run("verify_email_address_update_user_password", { password }),
    cancel: (browser) => browser.run("cancel_email_address_update")
  },
  phone_number_update: {
    start: (_, browser) => browser.run("start_phone_number_update"),
    verify: (browser) => browser.run("verify_phone_number_update_user_password", { password }),
    cancel: (browser) => browser.run("cancel_phone_number_update")
  },
  username_update: {
    start: (_, browser) => browser.run("start_username_update"),
    verify: (browser) => browser.run("verify_username_update_user_password", { password }),
    cancel: (browser) => browser.run("cancel_username_update")
  },
  password_update: {
    start: (_, browser) => browser.run("start_password_update"),
    verify: (browser) => browser.run("verify_password_update_user_password", { password }),
    cancel: (browser) => browser.run("cancel_password_update")
  },
  session_deletion: {
    start: (_, browser) => browser.run("start_session_deletion", { allOtherDevices: true }),
    verify: (browser) => browser.run("verify_session_deletion_user_password", { password }),
    cancel: (browser) => browser.run("cancel_session_deletion", getSessionDeletionValues(browser))
  },
  application_action: {
    start: async (app, browser) => {
      await startApplicationAction(app, browser, "a")
      return "ok"
    },
    verify: (browser) =>
      browser.run("verify_application_action_user_password", { operationId: "a", password }),
    cancel: (browser) => browser.run("cancel_application_action", { operationId: "a" })
  },
  account_deletion: {
    start: (_, browser) => browser.run("start_account_deletion"),
    verify: (browser) => browser.run("verify_account_deletion_user_password", { password }),
    cancel: (browser) => browser.run("cancel_account_deletion")
  }
} satisfies Partial<
  Record<
    VerifyingAction,
    {
      start: (app: TestApp, browser: Browser) => Promise<string>
      verify: (browser: Browser) => Promise<string>
      cancel: (browser: Browser) => Promise<string>
    }
  >
>

type PasswordFlow = keyof typeof passwordFlows
const passwordFlowNames = Object.keys(passwordFlows) as PasswordFlow[]

const endedCookie = (key: SessionTokenKey) =>
  `__Host-${sessionTokenCookieNames[key]}=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/; Secure`

async function createPasswordAccount(options: TestAppOptions = {}) {
  const app = await createTestApp({
    methods: ["password"],
    phoneNumber: true,
    username: true,
    applicationActions: ["export_data"],
    logs: { actionResult: true },
    ...options
  })

  const browser = app.openBrowser()
  await signUp(app, browser)
  await app.database.query("UPDATE user SET phone_number = '+14155550123'")
  await expectOk(browser.run("set_username", { username: "davey" }))
  return { app, browser }
}

describe("an app with only passwords", () => {
  // As if the other methods were turned off during an identity check. The other changes stay pending.
  async function setup(options?: TestAppOptions) {
    const { app, browser } = await createPasswordAccount(options)

    for (const { start } of Object.values(passwordFlows)) {
      await expectOk(start(app, browser))
    }

    expect(browser.cookies.has(identityCookie)).toBe(false)
    browser.cookies.set(identityCookie, "left over")
    return { app, browser, cookies: new Map(browser.cookies) }
  }

  // Each has its own cookies for the session, which have to stay as they are.
  const sessionOptions: [string, TestAppOptions][] = [
    ["the default options", {}],
    ["account switching", { session: { accountSwitching: true } }],
    ["JWTs", { jwt: { key: "a test key with at least 32 characters" } }]
  ]

  describe.each(passwordFlowNames)("cancelling %s", (name) => {
    const key = verifyingActionSessionTokenKeys[name]
    const { cancel } = passwordFlows[name]

    test.each(sessionOptions)("ends the identity check too, with %s", async (_, options) => {
      const { browser, cookies } = await setup(options)
      expect(await cancel(browser)).toBe("ok")

      expect(browser.setCookies).toEqual([
        endedCookie(key),
        endedCookie("identityVerificationSessionToken")
      ])

      cookies.delete(`__Host-${sessionTokenCookieNames[key]}`)
      cookies.delete(identityCookie)
      expect(browser.cookies).toEqual(cookies)
    })

    test("keeps both cookies if it can't be deleted", async () => {
      const { browser } = await setup()

      runBefore(
        (step) => isWrite(step, "verification"),
        () => Promise.reject(new Error("the database is down"))
      )

      expect(await cancel(browser)).toBe("unexpected_error")
      expect(browser.setCookies).toEqual([])
    })

    test("keeps both cookies if another request ended it at the same time", async () => {
      const { app, browser } = await setup()

      runBefore(
        (step) => isWrite(step, "verification"),
        () => app.database.query("DELETE FROM verification")
      )

      expect(await cancel(browser)).toBe("conflict")
      expect(browser.setCookies).toEqual([])
    })

    test("only ends its own cookie if it was already gone", async () => {
      const { app, browser } = await setup()
      await app.database.query("DELETE FROM verification")
      expect(await cancel(browser)).toMatch(/^invalid_\w+_session_token$/)
      expect(browser.setCookies).toEqual([endedCookie(key)])
    })
  })

  test("an application action isn't cancelled without its operation ID", async () => {
    const { browser, cookies } = await setup()
    const action = "cancel_application_action"
    expect(await browser.run(action, { operationId: "b" })).toBe("conflict")
    expect(browser.cookies).toEqual(cookies)
    await expect(browser.run(action, {} as any)).rejects.toThrow("status code 400")
    expect(browser.cookies).toEqual(cookies)
  })

  test("cancelling a sign-up or a password reset keeps the identity check", async () => {
    const { browser } = await setup()

    await expectOk(browser.run("start_signup", { emailAddress: "other@example.com" }))
    await expectOk(browser.run("cancel_signup"))
    expect(browser.setCookies).toEqual([endedCookie("signupSessionToken")])

    await expectOk(browser.run("start_password_reset", { emailAddress: "user@example.com" }))
    await expectOk(browser.run("cancel_password_reset"))
    expect(browser.setCookies).toEqual([endedCookie("passwordResetSessionToken")])
    expect(browser.cookies.has(identityCookie)).toBe(true)
  })

  // Every other change needs a method that also turns on identity checks.
  test("doesn't have the other changes, even when their methods are turned off", async () => {
    const { app, browser } = await createPasswordAccount({
      disabledMethods: ["passkey", "signinCode"],
      allowPasskeyOnly: true
    })

    const actions = Object.keys(verifyingActionSessionTokenKeys) as VerifyingAction[]
    const others = actions.filter((action) => !Object.hasOwn(passwordFlows, action))
    expect(others.length + passwordFlowNames.length).toBe(actions.length)
    expect(others.length).toBeGreaterThan(0)

    for (const action of [...others, "identity_verification"] as const) {
      app.logs.length = 0

      await expect(browser.run(`cancel_${action}`, {} as any), action).rejects.toThrow(
        "status code 400"
      )

      expect(app.logs, action).toMatchObject([{ reason: "disabled_action" }])
    }
  })
})

// The cookie can already belong to the identity check of another change.
describe.each<[string, TestAppOptions]>([
  ["another method", { methods: ["password", "passkey"] }],
  ["two-step methods", { twoFactor: { methods: ["email_code"] } }]
])("in an app with %s", (_, options) => {
  test.each(passwordFlowNames)(
    "cancelling a verified %s keeps the identity check of another change",
    async (name) => {
      const { app, browser } = await createPasswordAccount(options)
      const { start, verify, cancel } = passwordFlows[name]
      const other = name === "account_deletion" ? "username_update" : "account_deletion"
      await expectOk(start(app, browser))
      await expectOk(verify(browser))
      await expectOk(browser.run(`start_${other}`))
      const identityToken = browser.cookies.get(identityCookie)
      expect(identityToken).toBeDefined()

      expect(await cancel(browser)).toBe("ok")
      expect(browser.setCookies).toEqual([endedCookie(verifyingActionSessionTokenKeys[name])])
      expect(browser.cookies.get(identityCookie)).toBe(identityToken)
      await verifyIdentityWithEmailCode(app, browser)
    }
  )
})
