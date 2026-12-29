import { describe, expect, test } from "vitest"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  expectOk,
  getUserId,
  hour,
  minute,
  oauthURLs,
  openCallback,
  origin,
  registerPasskey,
  signInWithOAuth,
  startOAuthAccountConnection,
  startOAuthIdentityVerification,
  startOAuthSignin,
  type TestApp,
  type TestAppOptions,
  verifyIdentityWithEmailCode,
  verifyIdentityWithOAuth
} from "./helpers/app"
import { createOperationCondition } from "./helpers/databases"
import { createProviderServer, holdProfileResponse } from "./helpers/provider"

async function createSignedInApp(options: TestAppOptions = {}): Promise<{
  app: TestApp
  browser: Browser
  userId: string
}> {
  const app = await createTestApp({ methods: allMethodsWithOAuth, rateLimit: false, ...options })
  const browser = app.openBrowser()
  expect(await signInWithOAuth(app, browser)).toBe("ok")
  return { app, browser, userId: await getUserId(app, browser) }
}

async function isIdentityVerified(app: TestApp): Promise<boolean> {
  const [row] = await app.database.query(
    "SELECT identity_verified FROM verification WHERE action = 'account_deletion'"
  )

  return row!.identity_verified === 1
}

test("confirms every action, and nothing else", async () => {
  const { app, browser, userId } = await createSignedInApp({ logs: { requestEvent: true } })
  const passkeyId = await registerPasskey(app, browser)
  const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
  app.logs.length = 0

  const flows = [
    ["email_address_update", () => browser.run("start_email_address_update")],
    ["passkey_registration", () => browser.run("start_passkey_registration")],
    ["passkey_deletion", () => browser.run("start_passkey_deletion", { passkeyId })],
    ["session_deletion", () => browser.run("start_session_deletion", { allOtherDevices: true })],
    ["account_deletion", () => browser.run("start_account_deletion")],
    [
      "oauth_account_connection",
      () => browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs })
    ],
    [
      "oauth_account_disconnection",
      () => browser.run("start_oauth_account_disconnection", { oauthAccountId: oauthAccount!.id })
    ]
  ] as const

  for (const [verifyingAction, start] of flows) {
    await expectOk(start())

    const response = await browser.visit(
      app.provider.authorize(await startOAuthIdentityVerification(browser))
    )

    expect(response.headers.get("Location")).toBe(`${origin}/account`)
    expect(browser.cookies.has("__Host-identity_verification_session_token")).toBe(false)

    const rows = await app.database.query(
      `SELECT identity_verified FROM verification WHERE ${createOperationCondition(verifyingAction)}`
    )

    expect(rows.map((row) => row.identity_verified)).toEqual([1])
  }

  expect(await app.database.countOperations("identity_verification")).toBe(0)
  expect(await app.database.count("session")).toBe(1)
  expect(await app.database.count("user")).toBe(1)
  expect(await app.database.count("oauth_account")).toBe(1)
  expect(await getUserId(app, browser)).toBe(userId)

  const events = app.logs.filter(
    ({ event }) => event === "identity_verification_oauth_verification_completed"
  )

  expect(events).toHaveLength(flows.length)

  expect(events[0]!.tags).toEqual({
    sessionId: expect.any(String),
    userId,
    identityVerificationSessionId: expect.any(String),
    emailAddressUpdateSessionId: expect.any(String),
    oauthAccountId: oauthAccount!.id
  })
})

test("sends the browser to the provider like a sign-in does", async () => {
  const { browser } = await createSignedInApp()
  await expectOk(browser.run("start_account_deletion"))
  const signin = new URL(await startOAuthSignin(browser)).searchParams
  const { searchParams } = new URL(await startOAuthIdentityVerification(browser))
  expect([...searchParams.keys()]).toEqual([...signin.keys()])
  expect(searchParams.get("redirect_uri")).toBe(signin.get("redirect_uri"))
  expect(searchParams.get("code_challenge")).not.toBe(signin.get("code_challenge"))
})

describe("the account", () => {
  test("can be any of the user's accounts at the provider", async () => {
    const { app, browser } = await createSignedInApp()
    expect(await signInWithOAuth(app, app.openBrowser(), { id: "2" })).toBe("ok")

    for (const id of ["1234", "2"]) {
      await expectOk(browser.run("start_email_address_update"))
      expect(await verifyIdentityWithOAuth(app, browser, { id })).toBe("ok")
    }
  })

  test("has to be connected to this user, and another try is allowed", async () => {
    const { app, browser, userId } = await createSignedInApp({ logs: { requestEvent: true } })
    const otherUser = { id: "2", emailAddress: "other@example.com" }
    expect(await signInWithOAuth(app, app.openBrowser(), otherUser)).toBe("ok")
    await expectOk(browser.run("start_account_deletion"))
    const sessionCount = await app.database.count("session")

    // The last one has the user's email address, but isn't connected.
    for (const user of [otherUser, { id: "3" }]) {
      const response = await browser.visit(
        app.provider.authorize(await startOAuthIdentityVerification(browser), user)
      )

      expect(response.headers.get("Location")).toBe(
        `${origin}/sign-in?error=oauth_account_not_connected`
      )

      expect(await isIdentityVerified(app)).toBe(false)
      expect(await browser.run("confirm_account_deletion")).toBe("identity_not_verified")
    }

    expect(
      app.logs.filter(({ event }) => event === "identity_verification_oauth_verification_failed")
    ).toHaveLength(2)

    expect(await getUserId(app, browser)).toBe(userId)
    expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(1)
    expect(await app.database.count("session")).toBe(sessionCount)
    expect(await app.database.count("user")).toBe(2)

    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    await expectOk(browser.run("confirm_account_deletion"))
  })

  test("keeps the user's email address, and gets the new tokens", async () => {
    const { app, browser, userId } = await createSignedInApp()
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    await expectOk(browser.run("start_account_deletion"))

    expect(await verifyIdentityWithOAuth(app, browser, { emailAddress: "new@example.com" })).toBe(
      "ok"
    )

    expect((await app.auth.getUser(userId)).emailAddress).toBe("user@example.com")
    expect(await app.auth.getOAuthAccessToken(oauthAccount!.id)).toBe("access-token-2")
  })
})

describe("starting", () => {
  test("refuses providers and URLs that can't be used", async () => {
    const { config } = createProviderServer()

    const { app, browser } = await createSignedInApp({
      oauth: { acme: config, other: config, off: { ...config, enabled: false } }
    })

    await expectOk(browser.run("start_account_deletion"))

    const run = (provider: string, urls: Partial<typeof oauthURLs> = {}) =>
      browser.run("issue_identity_verification_oauth_authorization_url", {
        provider,
        ...oauthURLs,
        ...urls
      })

    expect(await run("nope")).toBe("oauth_provider_not_found")
    expect(await run("off")).toBe("oauth_provider_not_found")
    expect(await run("other")).toBe("oauth_account_not_found")
    expect(await run("acme", { redirectURL: "https://evil.com" })).toBe("invalid_redirect_url")
    expect(await run("acme", { errorURL: "https://evil.com" })).toBe("invalid_error_url")

    const { identityVerificationSession } =
      await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

    expect(JSON.stringify(identityVerificationSession)).not.toMatch(/oauth/i)
  })

  test("a provider without its settings leaves the one that was started", async () => {
    const { config } = createProviderServer()
    const other = { ...config }
    const { app, browser } = await createSignedInApp({ oauth: { acme: config, other } })
    const connectionURL = await startOAuthAccountConnection(app, browser, "other")
    expect(await openCallback(browser, app.provider.authorize(connectionURL))).toBe("ok")
    await expectOk(browser.run("start_account_deletion"))
    const callbackURL = app.provider.authorize(await startOAuthIdentityVerification(browser))
    Object.assign(other, { clientSecret: undefined })
    app.redeployProvider({})

    expect(
      await browser.run("issue_identity_verification_oauth_authorization_url", {
        provider: "other",
        ...oauthURLs
      })
    ).toBe("unexpected_error")

    expect(await openCallback(browser, callbackURL)).toBe("ok")
    expect(await isIdentityVerified(app)).toBe(true)
  })

  test("needs the signed-in session that started the action", async () => {
    const { app, browser } = await createSignedInApp()
    await expectOk(browser.run("start_account_deletion"))
    const callbackURL = app.provider.authorize(await startOAuthIdentityVerification(browser))
    const values = { provider: "acme", ...oauthURLs }
    const sessionToken = browser.cookies.get("__Host-session_token")!

    const phone = app.openBrowser()
    expect(await signInWithOAuth(app, phone)).toBe("ok")

    browser.cookies.set("__Host-session_token", phone.cookies.get("__Host-session_token")!)

    expect(await openCallback(browser, callbackURL)).toBe("session_mismatch")
    expect(await isIdentityVerified(app)).toBe(false)

    browser.cookies.set("__Host-session_token", sessionToken)
    const secondCallbackURL = app.provider.authorize(await startOAuthIdentityVerification(browser))
    browser.cookies.delete("__Host-session_token")
    expect(await openCallback(browser, secondCallbackURL)).toBe("invalid_session_token")
    expect(await isIdentityVerified(app)).toBe(false)

    browser.cookies.set("__Host-session_token", phone.cookies.get("__Host-session_token")!)

    expect(await browser.run("issue_identity_verification_oauth_authorization_url", values)).toBe(
      "session_mismatch"
    )
  })
})

describe("the callback", () => {
  test("can be used once, and only by the browser that started", async () => {
    const { app, browser } = await createSignedInApp()
    await expectOk(browser.run("start_account_deletion"))
    const callbackURL = app.provider.authorize(await startOAuthIdentityVerification(browser))
    expect(await openCallback(app.openBrowser(), callbackURL)).toBe("invalid_state")
    app.provider.tokenRequests.length = 0

    const results = await Promise.all(
      Array.from({ length: 4 }, () => openCallback(browser, callbackURL))
    )

    expect(results.filter((result) => result === "ok")).toHaveLength(1)
    expect(results).not.toContain("unexpected_error")
    expect(app.provider.tokenRequests).toHaveLength(1)
    expect(await openCallback(browser, callbackURL)).toBe("invalid_state")
  })

  test("only works for the last authorization URL", async () => {
    const { config } = createProviderServer()
    const { app, browser } = await createSignedInApp({ oauth: { acme: config, other: config } })
    await expectOk(browser.run("start_account_deletion"))
    const first = app.provider.authorize(await startOAuthIdentityVerification(browser))
    const second = app.provider.authorize(await startOAuthIdentityVerification(browser))
    expect(await openCallback(browser, first)).toBe("invalid_state")

    expect(await openCallback(browser, second.replace("/callback/acme", "/callback/other"))).toBe(
      "invalid_state"
    )

    expect(await openCallback(browser, second)).toBe("ok")
  })

  test.each([
    [10 * minute - 1000, "ok"],
    [10 * minute, "invalid_state"]
  ])("has to come within 10 minutes: %i ms", async (age, result) => {
    const { app, browser } = await createSignedInApp()
    await expectOk(browser.run("start_account_deletion"))
    advanceTime(20 * minute)
    const callbackURL = app.provider.authorize(await startOAuthIdentityVerification(browser))
    advanceTime(age)
    const response = await browser.visit(callbackURL)

    expect(response.headers.get("Location")).toBe(
      result === "ok" ? `${origin}/account` : `${origin}/sign-in?error=invalid_state`
    )

    if (result !== "ok") {
      expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    }
  })

  test("doesn't make the identity check last longer", async () => {
    const { app, browser } = await createSignedInApp()
    await expectOk(browser.run("start_account_deletion"))
    advanceTime(hour - minute)
    const callbackURL = app.provider.authorize(await startOAuthIdentityVerification(browser))
    advanceTime(minute)
    expect(await openCallback(browser, callbackURL)).toBe("invalid_state")
  })

  test("refuses it after another method was used or it was cancelled", async () => {
    const { app, browser } = await createSignedInApp()
    await expectOk(browser.run("start_account_deletion"))
    const first = app.provider.authorize(await startOAuthIdentityVerification(browser))
    const cookies = new Map(browser.cookies)
    await verifyIdentityWithEmailCode(app, browser)
    cookies.forEach((value, name) => browser.cookies.set(name, value))
    expect(await openCallback(browser, first)).toBe("invalid_state")

    await expectOk(browser.run("start_email_address_update"))
    const second = app.provider.authorize(await startOAuthIdentityVerification(browser))
    await expectOk(browser.run("cancel_identity_verification"))
    expect(await openCallback(browser, second)).toBe("invalid_state")
    expect(await app.database.countOperations("email_address_update")).toBe(0)
  })

  test.each(["cancelled", "finished with an email code"])(
    "changes nothing when it is %s while the provider answers",
    async (change) => {
      const { app, browser } = await createSignedInApp()

      const getRows = () =>
        app.database.query(
          "SELECT oauth_account.label, oauth_account.access_token, user.name, user.picture FROM oauth_account INNER JOIN user ON user.id = oauth_account.user_id"
        )

      const rows = await getRows()
      await expectOk(browser.run("start_account_deletion"))
      const authorizationURL = await startOAuthIdentityVerification(browser)
      const held = holdProfileResponse(app.provider)
      const user = { label: "hubot", name: "Ada", picture: "https://acme.test/1.png" }
      const callback = openCallback(browser, app.provider.authorize(authorizationURL, user))
      await held.started

      if (change === "cancelled") {
        await expectOk(browser.run("cancel_identity_verification"))
      } else {
        await verifyIdentityWithEmailCode(app, browser)
      }

      held.finish()
      expect(await callback).toBe("conflict")
      expect(await getRows()).toEqual(rows)
    }
  )

  test("succeeds even if the account's new label and tokens can't be stored", async () => {
    const { app, browser } = await createSignedInApp()
    await expectOk(browser.run("start_account_deletion"))

    await app.database.query(
      "CREATE TRIGGER fail BEFORE UPDATE ON oauth_account BEGIN SELECT RAISE(ABORT, 'broken'); END"
    )

    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    expect(browser.cookies.has("__Host-identity_verification_session_token")).toBe(false)
    expect(app.logs).toHaveLength(1)
    expect(app.logs[0]).toMatchObject({ message: expect.stringContaining("broken") })
    await expectOk(browser.run("confirm_account_deletion"))
  })

  test("leaves the other methods usable after an error", async () => {
    const { app, browser } = await createSignedInApp()
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("issue_identity_verification_email_code"))
    const emailCode = app.lastCode("sendIdentityVerificationEmailCode")
    const authorizationURL = await startOAuthIdentityVerification(browser)
    expect(await openCallback(browser, app.provider.deny(authorizationURL))).toBe("access_denied")
    expect(app.logs).toEqual([])

    app.provider.nextTokenResponse = () => new Response("down", { status: 502 })
    expect(await verifyIdentityWithOAuth(app, browser)).toBe("unexpected_error")
    expect(app.logs).toHaveLength(1)
    expect(await isIdentityVerified(app)).toBe(false)

    await expectOk(browser.run("verify_identity_verification_email_code", { emailCode }))
    expect(await isIdentityVerified(app)).toBe(true)
  })
})
