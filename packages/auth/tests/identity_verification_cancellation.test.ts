import { describe, expect, test, vi } from "vitest"
import { sessionTokenCookieNames, type VerifyingAction } from "../src/action_definitions"
import {
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  expectOk,
  generateRecoveryCodes,
  oauthURLs,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startApplicationAction,
  type TestApp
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
