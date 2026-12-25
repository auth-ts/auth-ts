import { beforeEach, describe, expect, test, vi } from "vitest"
import { sessionTokenCookieNames, type SessionTokenKey } from "../src/action_definitions"
import {
  type Browser,
  createTestApp,
  expectOk,
  newPassword,
  password,
  signUp,
  startApplicationAction,
  type TestApp
} from "./helpers/app"
import { isWrite, runBefore } from "./helpers/steps"

interface Flow {
  name: string
  cookie: SessionTokenKey
  start: (app: TestApp, browser: Browser) => Promise<unknown>
  verify: (browser: Browser, password: string) => Promise<string>
  // The user is gone, but the session was still there when it was checked.
  missingUser: "conflict" | "invalid_session_token"
  // Whether the password counts as verified before that is saved.
  loggedFirst: boolean
}

const flows: Flow[] = [
  {
    name: "email_address_update",
    cookie: "emailAddressUpdateSessionToken",
    start: (_, browser) => expectOk(browser.run("start_email_address_update")),
    verify: (browser, password) =>
      browser.run("verify_email_address_update_user_password", { password }),
    missingUser: "conflict",
    loggedFirst: true
  },
  {
    name: "phone_number_update",
    cookie: "phoneNumberUpdateSessionToken",
    start: (_, browser) => expectOk(browser.run("start_phone_number_update")),
    verify: (browser, password) =>
      browser.run("verify_phone_number_update_user_password", { password }),
    missingUser: "conflict",
    loggedFirst: true
  },
  {
    name: "username_update",
    cookie: "usernameUpdateSessionToken",
    start: (_, browser) => expectOk(browser.run("start_username_update")),
    verify: (browser, password) =>
      browser.run("verify_username_update_user_password", { password }),
    missingUser: "conflict",
    loggedFirst: true
  },
  {
    name: "password_update",
    cookie: "passwordUpdateSessionToken",
    start: (_, browser) => expectOk(browser.run("start_password_update")),
    verify: (browser, password) =>
      browser.run("verify_password_update_user_password", { password }),
    // As in Pilcrow's basic app, which has no conflict for this action.
    missingUser: "invalid_session_token",
    loggedFirst: true
  },
  {
    name: "session_deletion",
    cookie: "sessionDeletionSessionToken",
    start: (_, browser) =>
      expectOk(browser.run("start_session_deletion", { allOtherDevices: true })),
    verify: (browser, password) =>
      browser.run("verify_session_deletion_user_password", { password }),
    missingUser: "conflict",
    loggedFirst: false
  },
  {
    name: "account_deletion",
    cookie: "accountDeletionSessionToken",
    start: (_, browser) => expectOk(browser.run("start_account_deletion")),
    verify: (browser, password) =>
      browser.run("verify_account_deletion_user_password", { password }),
    missingUser: "conflict",
    loggedFirst: false
  },
  {
    name: "application_action",
    cookie: "applicationActionSessionToken",
    start: (app, browser) => startApplicationAction(app, browser, "a"),
    verify: (browser, password) =>
      browser.run("verify_application_action_user_password", { operationId: "a", password }),
    missingUser: "conflict",
    loggedFirst: false
  }
]

const identityCookie = `__Host-${sessionTokenCookieNames.identityVerificationSessionToken}`

describe.each(flows)("verifying the password for $name", (flow) => {
  const action = `verify_${flow.name}_user_password`
  const cookie = `__Host-${sessionTokenCookieNames[flow.cookie]}`
  const verified = { type: "action_event", event: `${flow.name}_user_password_verified` }

  const verificationFailed = {
    type: "action_event",
    event: `${flow.name}_user_password_verification_failed`
  }

  const errorResult = (errorCode: string) => ({ type: "action_error_result", action, errorCode })

  let app: TestApp
  let browser: Browser
  let cookies: Map<string, string>

  beforeEach(async () => {
    app = await createTestApp({
      phoneNumber: true,
      username: true,
      twoFactor: { methods: ["email_code"] },
      applicationActions: ["export_data"],
      logs: { actionResult: true, requestEvent: true }
    })

    browser = app.openBrowser()
    await signUp(app, browser)
    await app.database.query("UPDATE user SET phone_number = '+14155550123'")
    await expectOk(browser.run("set_username", { username: "davey" }))
    await flow.start(app, browser)
    cookies = new Map(browser.cookies)
    app.logs.length = 0
  })

  const isVerified = async () => {
    const [row] = await app.database.query(
      "SELECT identity_verified FROM verification WHERE action <> 'identity_verification'"
    )

    return Boolean(row!.identity_verified)
  }

  test("the right password", async () => {
    await expectOk(flow.verify(browser, password))
    expect(await isVerified()).toBe(true)
    expect(browser.cookies.has(cookie)).toBe(true)
    expect(browser.cookies.has(identityCookie)).toBe(false)
    expect(app.logs).toMatchObject([verified, { type: "action_success_result", action }])
    const [event] = app.logs

    expect(Object.keys(event!.tags).sort()).toEqual(
      ["sessionId", "userId", flow.cookie.replace("Token", "Id")].sort()
    )

    expect(event!.tags[flow.cookie.replace("Token", "Id")]).toBe(cookies.get(cookie)!.split(".")[0])
  })

  test("a wrong password", async () => {
    expect(await flow.verify(browser, newPassword)).toBe("incorrect_password")
    expect(await isVerified()).toBe(false)
    expect(browser.cookies).toEqual(cookies)
    expect(app.logs).toMatchObject([verificationFailed, errorResult("incorrect_password")])
  })

  test("a user without a password", async () => {
    await app.database.query("UPDATE user SET password_hash = NULL, password_salt = NULL")
    expect(await flow.verify(browser, password)).toBe("incorrect_password")
    expect(await isVerified()).toBe(false)
    expect(browser.cookies).toEqual(cookies)
    expect(app.logs).toMatchObject([verificationFailed, errorResult("incorrect_password")])
  })

  test("too many wrong passwords", async () => {
    for (let count = 0; count < 5; count++) {
      expect(await flow.verify(browser, newPassword)).toBe("incorrect_password")
    }

    app.logs.length = 0
    expect(await flow.verify(browser, password)).toBe("rate_limited")
    expect(await isVerified()).toBe(false)
    expect(browser.cookies).toEqual(cookies)
    expect(app.logs).toMatchObject([errorResult("rate_limited")])
  })

  // It has to be refused before it uses up an attempt.
  test("a user with a second step", async () => {
    await app.database.query("UPDATE user SET two_factor_enabled = TRUE")

    for (let count = 0; count < 6; count++) {
      expect(await flow.verify(browser, password)).toBe("two_factor_required")
    }

    expect(await isVerified()).toBe(false)
    expect(browser.cookies).toEqual(cookies)
    await app.database.query("UPDATE user SET two_factor_enabled = FALSE")
    await expectOk(flow.verify(browser, password))
  })

  test("a user that was deleted in the meantime", async () => {
    runBefore(
      (step) => "findOne" in step && step.findOne === "user",
      () => app.database.query("DELETE FROM user")
    )

    expect(await flow.verify(browser, password)).toBe(flow.missingUser)

    expect(browser.cookies).toEqual(flow.missingUser === "conflict" ? cookies : new Map())
    expect(app.logs).toMatchObject([errorResult(flow.missingUser)])
  })

  test("a user that can't be read", async () => {
    runBefore(
      (step) => "findOne" in step && step.findOne === "user",
      () => Promise.reject(new Error("the database is down"))
    )

    expect(await flow.verify(browser, password)).toBe("unexpected_error")
    expect(browser.cookies).toEqual(cookies)

    expect(app.logs).toMatchObject([
      {
        type: "action_internal_error",
        action,
        message: "failed to get user: Error: the database is down"
      },
      errorResult("unexpected_error")
    ])
  })

  test("the right password, once another request ended it", async () => {
    runBefore(
      (step) => isWrite(step, "verification"),
      () => app.database.query("DELETE FROM verification")
    )

    expect(await flow.verify(browser, password)).toBe("conflict")
    expect(browser.cookies).toEqual(cookies)

    expect(app.logs).toMatchObject([
      ...(flow.loggedFirst ? [verified] : []),
      errorResult("conflict")
    ])
  })

  test("the right password, if that can't be saved", async () => {
    runBefore(
      (step) => isWrite(step, "verification"),
      () => Promise.reject(new Error("the database is down"))
    )

    expect(await flow.verify(browser, password)).toBe("unexpected_error")
    vi.restoreAllMocks()
    expect(await isVerified()).toBe(false)
    expect(browser.cookies).toEqual(cookies)
    const name = flow.name.replaceAll("_", " ")

    expect(app.logs.filter(({ type }) => type !== "action_event")).toMatchObject([
      {
        type: "action_internal_error",
        action,
        message: `failed to set ${name} session as user identity verified: Error: the database is down`
      },
      errorResult("unexpected_error")
    ])

    expect(app.logs.filter(({ type }) => type === "action_event")).toMatchObject(
      flow.loggedFirst ? [verified] : []
    )
  })
})
