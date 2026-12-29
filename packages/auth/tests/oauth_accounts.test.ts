import { describe, expect, test, vi } from "vitest"
import { InvalidOAuthAccessTokenError, ItemNotFoundError } from "../src/index"
import {
  decryptOAuthToken,
  encryptOAuthTokens,
  getOAuthEncryptionKeys
} from "../src/oauth_token_encryption"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  connectOAuthAccount,
  createTestApp,
  expectOk,
  getUserId,
  hour,
  minute,
  oauthURLs,
  openCallback,
  origin,
  signInWithOAuth,
  signUp,
  startOAuthAccountConnection,
  startOAuthSignin,
  type TestApp,
  type TestAppOptions,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import { createProviderServer, holdProfileResponse, providerUser } from "./helpers/provider"

const emailAddress = "user@example.com"

async function createSignedInApp(
  options: TestAppOptions = {}
): Promise<{ app: TestApp; browser: Browser; userId: string }> {
  const app = await createTestApp({ methods: allMethodsWithOAuth, rateLimit: false, ...options })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  return { app, browser, userId }
}

describe("connecting", () => {
  test("needs an identity check, and leaves the email address alone", async () => {
    const { app, browser, userId } = await createSignedInApp()
    const values = { provider: "acme", ...oauthURLs }
    await expectOk(browser.run("start_oauth_account_connection", values))

    const { identityVerificationSession } =
      await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

    expect(identityVerificationSession.verifyingAction).toBe("oauth_account_connection")

    expect(await browser.run("issue_oauth_account_connection_authorization_url")).toBe(
      "identity_not_verified"
    )

    await verifyIdentityWithEmailCode(app, browser)
    const result = await browser.sendAction("issue_oauth_account_connection_authorization_url")
    const authorizationURL = result.ok ? result.values.authorizationURL : ""

    const response = await browser.visit(
      app.provider.authorize(authorizationURL, { emailAddress: "work@example.com" })
    )

    expect(response.headers.get("Location")).toBe(`${origin}/account`)
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
    expect((await app.auth.getUser(userId)).emailAddress).toBe(emailAddress)
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    expect(oauthAccount).toMatchObject({ provider: "acme", label: "octocat" })
    expect(await app.auth.getOAuthAccount(oauthAccount!.id)).toEqual(oauthAccount)

    expect(app.emails.at(-1)).toEqual({
      type: "sendOAuthAccountConnectedNotificationEmail",
      emailAddress,
      value: "acme octocat"
    })

    expect(await app.database.countOperations("oauth_account_connection")).toBe(0)
    expect(app.logs).toEqual([])
  })

  test("works for several accounts of one provider, which can all sign in", async () => {
    const { app, browser, userId } = await createSignedInApp()

    for (const id of ["1", "2"]) {
      const user = { id, label: `${id}@acme.test`, emailAddress: `${id}@acme.test` }
      expect(await connectOAuthAccount(app, browser, user)).toBe("ok")
    }

    const oauthAccounts = await app.auth.getUserOAuthAccounts(userId)
    expect(oauthAccounts.map(({ label }) => label).sort()).toEqual(["1@acme.test", "2@acme.test"])

    for (const id of ["1", "2"]) {
      const phone = app.openBrowser()
      expect(await signInWithOAuth(app, phone, { id })).toBe("ok")
      const { session } = await app.auth.validateRequestSessionToken(phone.openPage())
      expect(session.userId).toBe(userId)
    }
  })

  test("the same account again only updates its label", async () => {
    const { app, browser, userId } = await createSignedInApp()
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const emailCount = app.emails.length
    expect(await connectOAuthAccount(app, browser, { label: "hubot" })).toBe("ok")
    expect(await app.auth.getUserOAuthAccounts(userId)).toMatchObject([{ label: "hubot" }])
    expect(app.emails).toHaveLength(emailCount + 1)
    expect(await app.database.countOperations("oauth_account_connection")).toBe(0)
  })

  test("fills in the user's name and picture", async () => {
    const { app, browser, userId } = await createSignedInApp()
    expect(await connectOAuthAccount(app, browser, { name: "Ada" })).toBe("ok")
    expect(await app.auth.getUser(userId)).toMatchObject({ name: "Ada", picture: null })
    const picture = "https://acme.test/1.png"
    expect(await connectOAuthAccount(app, browser, { name: "Grace", picture })).toBe("ok")
    expect(await app.auth.getUser(userId)).toMatchObject({ name: "Ada", picture })
  })

  test("refuses an account of another user", async () => {
    const { app, browser, userId } = await createSignedInApp()
    const user = { emailAddress: "other@example.com" }
    expect(await signInWithOAuth(app, app.openBrowser(), user)).toBe("ok")
    expect(await connectOAuthAccount(app, browser, user)).toBe("oauth_account_already_used")
    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual([])
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
  })

  test("needs the same signed-in session", async () => {
    const { app, browser, userId } = await createSignedInApp()
    let authorizationURL = await startOAuthAccountConnection(app, browser)
    browser.cookies.delete("__Host-session_token")

    expect(await openCallback(browser, app.provider.authorize(authorizationURL))).toBe(
      "invalid_session_token"
    )

    const otherBrowser = app.openBrowser()
    await signUp(app, otherBrowser, { emailAddress: "other@example.com" })
    authorizationURL = await startOAuthAccountConnection(app, otherBrowser)
    const connectionCookie = "__Host-oauth_account_connection_session_token"
    browser.cookies.set(connectionCookie, otherBrowser.cookies.get(connectionCookie)!)
    await expectOk(browser.run("start_signup", { emailAddress: "third@example.com" }))
    const laterBrowser = app.openBrowser()
    expect(await signInWithOAuth(app, laterBrowser, { id: "5" })).toBe("ok")
    laterBrowser.cookies.set(connectionCookie, otherBrowser.cookies.get(connectionCookie)!)

    expect(
      await openCallback(laterBrowser, app.provider.authorize(authorizationURL, { id: "9" }))
    ).toBe("session_mismatch")

    const oauthAccounts = await app.auth.getUserOAuthAccounts(userId)
    expect(oauthAccounts.map(({ providerUserId }) => providerUserId)).toEqual(["5"])
  })

  test("a new authorization URL replaces the last one", async () => {
    const { app, browser } = await createSignedInApp()
    const first = await startOAuthAccountConnection(app, browser)
    const result = await browser.sendAction("issue_oauth_account_connection_authorization_url")
    const second = result.ok ? result.values.authorizationURL : ""
    expect(await openCallback(browser, app.provider.authorize(first))).toBe("invalid_state")
    expect(await openCallback(browser, app.provider.authorize(second))).toBe("ok")
  })

  test("ends when cancelled at the provider, in the app, or after an hour", async () => {
    const { app, browser, userId } = await createSignedInApp()
    let authorizationURL = await startOAuthAccountConnection(app, browser)
    const response = await browser.visit(app.provider.deny(authorizationURL))
    expect(response.headers.get("Location")).toBe(`${origin}/sign-in?error=access_denied`)
    expect(await app.database.countOperations("oauth_account_connection")).toBe(0)

    await expectOk(
      browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs })
    )

    await expectOk(browser.run("cancel_identity_verification"))
    expect(await app.database.countOperations("oauth_account_connection")).toBe(0)
    expect(await app.database.countOperations("identity_verification")).toBe(0)
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])

    await startOAuthAccountConnection(app, browser)
    await expectOk(browser.run("cancel_oauth_account_connection"))
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])

    authorizationURL = await startOAuthAccountConnection(app, browser)
    advanceTime(hour)

    expect(await openCallback(browser, app.provider.authorize(authorizationURL))).toBe(
      "invalid_state"
    )

    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual([])
  })

  test("refuses unknown providers and other sites", async () => {
    const { browser } = await createSignedInApp()

    const run = (values: Partial<typeof oauthURLs & { provider: string }>) =>
      browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs, ...values })

    expect(await run({ provider: "nope" })).toBe("oauth_provider_not_found")
    expect(await run({ redirectURL: "https://evil.com" })).toBe("invalid_redirect_url")
    expect(await run({ errorURL: "https://evil.com" })).toBe("invalid_error_url")
  })

  test("a failing notice doesn't stop it", async () => {
    const { app, browser } = await createSignedInApp()
    app.failingMessages.add("sendOAuthAccountConnectedNotificationEmail")
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    expect(app.logs).toHaveLength(1)
  })
})

async function expectNoRefreshLock(app: TestApp): Promise<void> {
  const [row] = await app.database.query("SELECT refresh_lock_expires_at FROM oauth_account")
  expect({ ...row }).toEqual({ refresh_lock_expires_at: null })
}

describe("cancelling while the provider answers", () => {
  const profile = { name: "Ada", picture: "https://acme.test/1.png" }

  test.each([false, true])("a connection, already connected: %s", async (connected) => {
    const { app, browser, userId } = await createSignedInApp()

    if (connected) {
      expect(await connectOAuthAccount(app, browser)).toBe("ok")
    }

    const oauthAccounts = await app.auth.getUserOAuthAccounts(userId)
    const authorizationURL = await startOAuthAccountConnection(app, browser)
    const held = holdProfileResponse(app.provider)

    const callback = openCallback(
      browser,
      app.provider.authorize(authorizationURL, { ...profile, label: "hubot" })
    )

    await held.started
    await expectOk(browser.run("cancel_oauth_account_connection"))
    held.finish()
    expect(await callback).toBe("conflict")
    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual(oauthAccounts)
    expect(await app.auth.getUser(userId)).toMatchObject({ name: null, picture: null })
  })

  test.each([false, true])("a sign-in, already connected: %s", async (connected) => {
    const { app, browser: signedInBrowser, userId } = await createSignedInApp()

    if (connected) {
      expect(await connectOAuthAccount(app, signedInBrowser)).toBe("ok")
    }

    const oauthAccounts = await app.auth.getUserOAuthAccounts(userId)
    const getTokens = () => app.database.query("SELECT access_token FROM oauth_account")
    const storedTokens = await getTokens()
    const browser = app.openBrowser()
    const authorizationURL = await startOAuthSignin(browser)
    const held = holdProfileResponse(app.provider)

    const callback = openCallback(
      browser,
      app.provider.authorize(authorizationURL, { ...profile, label: "hubot" })
    )

    await held.started
    await expectOk(browser.run("cancel_oauth_signin"))
    held.finish()
    expect(await callback).toBe("conflict")
    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual(oauthAccounts)
    expect(await getTokens()).toEqual(storedTokens)
    expect(await app.database.count("session")).toBe(1)
    expect(await app.auth.getUser(userId)).toMatchObject({ name: null, picture: null })
  })
})

describe("disconnecting", () => {
  test("works while every provider is turned off", async () => {
    const { app, browser, userId } = await createSignedInApp()
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)

    const laterApp = await createTestApp({
      methods: ["password", "oauth"],
      oauth: { acme: { ...app.provider.config, enabled: false } },
      rateLimit: false,
      createDatabase: async () => app.database
    })

    const laterBrowser = laterApp.openBrowser()
    for (const [name, value] of browser.cookies) laterBrowser.cookies.set(name, value)

    expect(await laterBrowser.run("start_oauth_signin", { provider: "acme", ...oauthURLs })).toBe(
      "oauth_provider_not_found"
    )

    await expectOk(
      laterBrowser.run("start_oauth_account_disconnection", { oauthAccountId: oauthAccount!.id })
    )

    await verifyIdentityWithEmailCode(laterApp, laterBrowser)
    await expectOk(laterBrowser.run("confirm_oauth_account_disconnection"))
    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual([])
  })

  test("needs an identity check, and only removes that account", async () => {
    const { app, browser, userId } = await createSignedInApp()
    expect(await connectOAuthAccount(app, browser, { id: "1", label: "first" })).toBe("ok")
    expect(await connectOAuthAccount(app, browser, { id: "2", label: "second" })).toBe("ok")
    const oauthAccounts = await app.auth.getUserOAuthAccounts(userId)
    const { id: oauthAccountId } = oauthAccounts.find(({ label }) => label === "first")!
    await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
    expect(await browser.run("confirm_oauth_account_disconnection")).toBe("identity_not_verified")
    await verifyIdentityWithEmailCode(app, browser)

    const { oauthAccountDisconnectionSession } =
      await app.auth.validateRequestOAuthAccountDisconnectionSessionToken(browser.openPage())

    expect(oauthAccountDisconnectionSession).toMatchObject({
      oauthAccountId,
      identityVerified: true
    })

    await expectOk(browser.run("confirm_oauth_account_disconnection"))
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
    expect(await app.auth.getUserOAuthAccounts(userId)).toMatchObject([{ label: "second" }])

    expect(app.emails.at(-1)).toEqual({
      type: "sendOAuthAccountDisconnectedNotificationEmail",
      emailAddress,
      value: "acme first"
    })

    await expect(app.auth.getOAuthAccount(oauthAccountId)).rejects.toThrow(ItemNotFoundError)
  })

  test("the last one doesn't lock the user out", async () => {
    const app = await createTestApp({ methods: ["password", "oauth"], rateLimit: false })
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(session.userId)
    const oauthAccountId = oauthAccount!.id
    await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
    await verifyIdentityWithEmailCode(app, browser)
    await expectOk(browser.run("confirm_oauth_account_disconnection"))
    await expectOk(browser.run("sign_out"))

    await expectOk(browser.run("start_password_reset", { emailAddress }))
    const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")
    await expectOk(browser.run("verify_password_reset_email_code", { emailCode }))
  })

  test("refuses another user's account", async () => {
    const { app, browser } = await createSignedInApp()
    const otherBrowser = app.openBrowser()
    const user = { emailAddress: "other@example.com" }
    expect(await signInWithOAuth(app, otherBrowser, user)).toBe("ok")

    const { session } = await app.auth.validateRequestSessionToken(otherBrowser.openPage())
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(session.userId)
    const oauthAccountId = oauthAccount!.id

    expect(await browser.run("start_oauth_account_disconnection", { oauthAccountId })).toBe(
      "oauth_account_not_found"
    )
  })

  test("can be cancelled, and a failing notice doesn't stop it", async () => {
    const { app, browser, userId } = await createSignedInApp()
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    const oauthAccountId = oauthAccount!.id
    await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
    await expectOk(browser.run("cancel_identity_verification"))
    expect(await app.database.countOperations("oauth_account_disconnection")).toBe(0)

    await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
    await verifyIdentityWithEmailCode(app, browser)
    await expectOk(browser.run("cancel_oauth_account_disconnection"))
    expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(1)

    app.failingMessages.add("sendOAuthAccountDisconnectedNotificationEmail")
    await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
    await verifyIdentityWithEmailCode(app, browser)
    await expectOk(browser.run("confirm_oauth_account_disconnection"))
    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual([])
    expect(app.logs).toHaveLength(1)
  })

  test("cancelling only clears its own cookie", async () => {
    const { app, browser, userId } = await createSignedInApp()
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    const oauthAccountId = oauthAccount!.id
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
    await verifyIdentityWithEmailCode(app, browser)

    const cookies = new Map(browser.cookies)

    expect([...cookies.keys()].sort()).toEqual([
      "__Host-account_deletion_session_token",
      "__Host-oauth_account_disconnection_session_token",
      "__Host-session_token"
    ])

    await expectOk(browser.run("cancel_oauth_account_disconnection"))
    cookies.delete("__Host-oauth_account_disconnection_session_token")
    expect(browser.cookies).toEqual(cookies)

    expect(await app.auth.getUserOAuthAccounts(userId)).toMatchObject([{ id: oauthAccountId }])
    expect(await getUserId(app, browser)).toBe(userId)
  })
})

describe("tokens", () => {
  async function getStoredTokens(app: TestApp): Promise<Record<string, unknown>> {
    const [row] = await app.database.query(
      "SELECT access_token, refresh_token, access_token_expires_at FROM oauth_account"
    )

    return row as Record<string, unknown>
  }

  test("are stored encrypted", async () => {
    const { app, browser, userId } = await createSignedInApp()
    app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const stored = JSON.stringify(await getStoredTokens(app))
    expect(stored).not.toContain("access-token")
    expect(stored).not.toContain("refresh-token")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    expect(JSON.stringify(oauthAccount)).not.toContain("oken")
    expect(await app.auth.getOAuthAccessToken(oauthAccount!.id)).toBe("access-token-1")
    expect(app.provider.tokenRequests).toHaveLength(1)
  })

  test("are refreshed a minute before they expire", async () => {
    const { app, browser, userId } = await createSignedInApp()
    app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    const getAccessToken = () => app.auth.getOAuthAccessToken(oauthAccount!.id)

    // Without a new refresh token, the last one stays.
    app.provider.tokenResponse = { expires_in: 3600 }

    for (const accessToken of ["access-token-2", "access-token-3"]) {
      advanceTime(59 * minute)
      expect(await getAccessToken()).toBe(accessToken)
      expect(await getAccessToken()).toBe(accessToken)

      expect(app.provider.tokenRequests.at(-1)!.body).toEqual({
        grant_type: "refresh_token",
        refresh_token: "refresh-token",
        client_id: "client-id",
        client_secret: "client-secret"
      })
    }

    app.provider.tokenResponse = { refresh_token: "new-refresh-token", expires_in: 3600 }
    advanceTime(hour)
    await getAccessToken()
    advanceTime(hour)
    await getAccessToken()
    expect(app.provider.tokenRequests.at(-1)!.body.refresh_token).toBe("new-refresh-token")

    advanceTime(hour)
    app.provider.nextTokenResponse = () => new Response("down", { status: 502 })
    await expect(getAccessToken()).rejects.toThrow("unexpected error")
    app.provider.nextTokenResponse = () => Response.json({ error: "invalid_grant" })
    await expect(getAccessToken()).rejects.toThrow(InvalidOAuthAccessTokenError)
  })

  test("can be used until they expire without a refresh token", async () => {
    const { app, browser, userId } = await createSignedInApp()
    app.provider.tokenResponse = { expires_in: 60 }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    const getAccessToken = () => app.auth.getOAuthAccessToken(oauthAccount!.id)
    expect(await getAccessToken()).toBe("access-token-1")
    advanceTime(minute)
    await expect(getAccessToken()).rejects.toThrow(InvalidOAuthAccessTokenError)
  })

  // Such as an environment variable that is missing after a deployment.
  test.each([
    ["clientId", undefined],
    ["clientId", ""],
    ["clientSecret", undefined],
    ["clientSecret", ""],
    ["tokenURL", undefined]
  ] as const)("aren't requested without %s (%j)", async (setting, missing) => {
    const { app, browser, userId } = await createSignedInApp()
    app.redeployProvider({ tokenEncryptionKey: "a".repeat(32) })
    app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    const authorizationURL = await startOAuthAccountConnection(app, browser)
    const { [setting]: value } = app.provider.config
    const message = `oauth.acme.${setting} is not set`
    // A refresh needs no scopes.
    app.redeployProvider({ [setting]: missing, scopes: undefined })

    expect(await openCallback(browser, app.provider.authorize(authorizationURL))).toBe(
      "unexpected_error"
    )

    expect(JSON.stringify(app.logs)).toContain(message)
    app.logs.length = 0
    advanceTime(hour)
    const error = await app.auth.getOAuthAccessToken(oauthAccount!.id).catch((error) => error)
    expect(error).not.toBeInstanceOf(InvalidOAuthAccessTokenError)
    expect(JSON.stringify(app.logs)).toContain(message)
    expect(app.provider.tokenRequests).toHaveLength(1)

    // The refresh token is still there.
    app.redeployProvider({ [setting]: value })
    expect(await app.auth.getOAuthAccessToken(oauthAccount!.id)).toBe("access-token-2")
  })

  test.each([undefined, ""])("are never encrypted with an empty key (%j)", async (clientSecret) => {
    const { app, browser, userId } = await createSignedInApp()
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    const message = "oauth.acme.clientSecret is not set"
    const config = { ...app.provider.config, clientSecret: clientSecret! }
    const tokens = { accessToken: "a", refreshToken: null, accessTokenExpiresAt: null }
    await expect(encryptOAuthTokens("acme", config, tokens)).rejects.toThrow(message)
    expect(() => getOAuthEncryptionKeys("acme", config)).toThrow(message)

    app.redeployProvider({ clientSecret })
    app.logs.length = 0
    const error = await app.auth.getOAuthAccessToken(oauthAccount!.id).catch((error) => error)
    expect(JSON.stringify(app.logs)).toContain(message)
    // Another sign-in wouldn't help.
    expect(error).not.toBeInstanceOf(InvalidOAuthAccessTokenError)
  })

  test("aren't encrypted with the client secret when their own key is missing", async () => {
    const { app, browser, userId } = await createSignedInApp()
    app.redeployProvider({ tokenEncryptionKey: "a".repeat(32) })
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    const message = "oauth.acme.tokenEncryptionKey is not set"
    app.redeployProvider({ tokenEncryptionKey: undefined })
    const tokens = { accessToken: "a", refreshToken: null, accessTokenExpiresAt: null }
    await expect(encryptOAuthTokens("acme", app.provider.config, tokens)).rejects.toThrow(message)

    app.logs.length = 0
    const error = await app.auth.getOAuthAccessToken(oauthAccount!.id).catch((error) => error)
    expect(error).not.toBeInstanceOf(InvalidOAuthAccessTokenError)
    expect(JSON.stringify(app.logs)).toContain(message)

    // It can still be left out.
    delete app.provider.config.tokenEncryptionKey
    app.redeployProvider({})
    expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")
  })

  test("the code isn't used up when there is no key to store the tokens with", async () => {
    const { app, browser } = await createSignedInApp()
    const getUser = vi.fn(app.provider.config.getUser)
    const started = app.openBrowser()
    const callbackURL = app.provider.authorize(await startOAuthSignin(started))
    const connectionURL = await startOAuthAccountConnection(app, browser)

    app.redeployProvider({ getUser, tokenEncryptionKey: undefined })
    expect(await openCallback(started, callbackURL)).toBe("unexpected_error")

    expect(await openCallback(browser, app.provider.authorize(connectionURL))).toBe(
      "unexpected_error"
    )

    expect(JSON.stringify(app.logs)).toContain("oauth.acme.tokenEncryptionKey is not set")
    expect(app.provider.tokenRequests).toEqual([])
    expect(getUser).not.toHaveBeenCalled()
  })

  test("only a refused refresh token asks for another sign-in", async () => {
    const { app, browser, userId } = await createSignedInApp()
    app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    const getAccessToken = () => app.auth.getOAuthAccessToken(oauthAccount!.id)
    advanceTime(hour)

    const respond = (error: string, status: number) => {
      app.provider.nextTokenResponse = () => Response.json({ error }, { status })
    }

    respond("temporarily_unavailable", 503)
    await expect(getAccessToken()).rejects.toThrow("unexpected error")
    respond("invalid_client", 401)
    await expect(getAccessToken()).rejects.toThrow("unexpected error")
    respond("invalid_grant", 302)
    await expect(getAccessToken()).rejects.toThrow("unexpected error")
    expect(await getAccessToken()).toBe("access-token-2")

    advanceTime(hour)
    respond("bad_refresh_token", 200)
    await expect(getAccessToken()).rejects.toThrow(InvalidOAuthAccessTokenError)
    const requestCount = app.provider.tokenRequests.length
    await expect(getAccessToken()).rejects.toThrow(InvalidOAuthAccessTokenError)
    expect(app.provider.tokenRequests).toHaveLength(requestCount)
  })

  // Like a provider that cancels every token when a refresh token is used twice.
  function rotateRefreshTokens(app: TestApp, delay: number): void {
    const usedRefreshTokens = new Set<string>()
    let cancelled = false
    let count = 0
    const fetch = app.provider.fetch.bind(app.provider)

    app.provider.fetch = async (url, init) => {
      const refreshToken = (init?.body as URLSearchParams | undefined)?.get("refresh_token")

      if (refreshToken) {
        cancelled ||= usedRefreshTokens.has(refreshToken)

        if (cancelled) {
          return Response.json({ error: "invalid_grant" }, { status: 400 })
        }

        usedRefreshTokens.add(refreshToken)
      }

      app.provider.tokenResponse = { refresh_token: `refresh-token-${++count}`, expires_in: 3600 }
      const response = await fetch(url, init)
      await new Promise((resolve) => setTimeout(resolve, refreshToken ? delay : 0))
      return response
    }
  }

  test.each([0, 3600])(
    "are refreshed once by two servers in %d ms",
    { timeout: 20_000 },
    async (delay) => {
      const { app, browser, userId } = await createSignedInApp()
      rotateRefreshTokens(app, delay)
      expect(await connectOAuthAccount(app, browser)).toBe("ok")
      const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)

      const otherApp = await createTestApp({
        methods: allMethodsWithOAuth,
        createDatabase: async () => app.database
      })

      otherApp.provider.fetch = app.provider.fetch.bind(app.provider)
      const getAccessToken = ({ auth }: TestApp) => auth.getOAuthAccessToken(oauthAccount!.id)

      for (const accessToken of ["access-token-2", "access-token-3"]) {
        const requestCount = app.provider.tokenRequests.length
        advanceTime(hour)

        expect(
          await Promise.all([getAccessToken(app), getAccessToken(app), getAccessToken(otherApp)])
        ).toEqual([accessToken, accessToken, accessToken])

        expect(app.provider.tokenRequests).toHaveLength(requestCount + 1)
      }
    }
  )

  test("can be refreshed after a server stops in the middle of it", async () => {
    const { app, browser, userId } = await createSignedInApp()
    app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    advanceTime(hour)
    const lockExpiresAt = Math.floor(Date.now() / 1000) + 30
    await app.database.query(`UPDATE oauth_account SET refresh_lock_expires_at = ${lockExpiresAt}`)

    const requestCount = app.provider.tokenRequests.length
    const accessToken = app.auth.getOAuthAccessToken(oauthAccount!.id)
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(app.provider.tokenRequests).toHaveLength(requestCount)
    advanceTime(30 * 1000)
    expect(await accessToken).toBe("access-token-2")
    expect(app.provider.tokenRequests).toHaveLength(requestCount + 1)

    await expectNoRefreshLock(app)
  })

  test("can be refreshed right after the provider was down", async () => {
    const { app, browser, userId } = await createSignedInApp()
    app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    advanceTime(hour)
    app.provider.nextTokenResponse = () => new Response("down", { status: 502 })
    await expect(app.auth.getOAuthAccessToken(oauthAccount!.id)).rejects.toThrow("unexpected error")

    await expectNoRefreshLock(app)
  })

  test("a refused refresh uses the tokens of a sign-in that finished first", async () => {
    const { app, browser, userId } = await createSignedInApp()
    app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    advanceTime(hour)

    const fetch = app.provider.fetch.bind(app.provider)

    app.provider.fetch = async (url, init) => {
      if ((init?.body as URLSearchParams | undefined)?.has("refresh_token")) {
        expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")
        return Response.json({ error: "invalid_grant" }, { status: 400 })
      }

      return await fetch(url, init)
    }

    expect(await app.auth.getOAuthAccessToken(oauthAccount!.id)).toBe("access-token-2")
    await expectNoRefreshLock(app)
  })

  test("are all new when several requests refresh one that is about to expire", async () => {
    const { app, browser, userId } = await createSignedInApp()
    rotateRefreshTokens(app, 400)
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    advanceTime(hour - 10 * 1000)
    const getAccessToken = () => app.auth.getOAuthAccessToken(oauthAccount!.id)

    expect(await Promise.all([getAccessToken(), getAccessToken(), getAccessToken()])).toEqual([
      "access-token-2",
      "access-token-2",
      "access-token-2"
    ])
  })

  test("are refreshed once by several requests when they last a minute", async () => {
    const { app, browser, userId } = await createSignedInApp()
    app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 60 }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    advanceTime(hour)
    const requestCount = app.provider.tokenRequests.length
    const getAccessToken = () => app.auth.getOAuthAccessToken(oauthAccount!.id)

    expect(await Promise.all([getAccessToken(), getAccessToken(), getAccessToken()])).toEqual([
      "access-token-2",
      "access-token-2",
      "access-token-2"
    ])

    expect(app.provider.tokenRequests).toHaveLength(requestCount + 1)
  })

  test("a slow refresh doesn't replace a newer sign-in", async () => {
    const { app, browser, userId } = await createSignedInApp()
    app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    advanceTime(hour)

    const fetch = app.provider.fetch.bind(app.provider)
    let finishRefresh!: () => void
    const finished = new Promise<void>((resolve) => (finishRefresh = resolve))
    let refreshing!: () => void
    const started = new Promise<void>((resolve) => (refreshing = resolve))

    app.provider.fetch = async (url, init) => {
      const response = await fetch(url, init)

      if ((init?.body as URLSearchParams | undefined)?.has("refresh_token")) {
        refreshing()
        await finished
      }

      return response
    }

    const refresh = app.auth.getOAuthAccessToken(oauthAccount!.id)
    await started
    expect(await signInWithOAuth(app, app.openBrowser(), { label: "hubot" })).toBe("ok")
    const stored = await getStoredTokens(app)
    finishRefresh()
    expect(await refresh).toBe("access-token-2")
    expect(await getStoredTokens(app)).toEqual(stored)
    expect(await app.auth.getUserOAuthAccounts(userId)).toMatchObject([{ label: "hubot" }])
    expect(await app.auth.getOAuthAccessToken(oauthAccount!.id)).toBe("access-token-3")
    await expectNoRefreshLock(app)
  })

  test("can't be refreshed without a refresh token", async () => {
    const { app, browser, userId } = await createSignedInApp()
    app.provider.tokenResponse = { expires_in: 3600 }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    advanceTime(hour)

    await expect(app.auth.getOAuthAccessToken(oauthAccount!.id)).rejects.toThrow(
      InvalidOAuthAccessTokenError
    )

    expect(await signInWithOAuth(app, browser)).toBe("ok")
    expect(await app.auth.getOAuthAccessToken(oauthAccount!.id)).toBe("access-token-2")
  })

  test("can't be read after the client secret changes, until the next sign-in", async () => {
    const { app, browser, userId } = await createSignedInApp()
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    const { config } = createProviderServer()

    const laterApp = await createTestApp({
      methods: allMethodsWithOAuth,
      oauth: { acme: { ...config, clientSecret: "new-client-secret" } },
      createDatabase: async () => app.database
    })

    const getAccessToken = () => laterApp.auth.getOAuthAccessToken(oauthAccount!.id)
    await expect(getAccessToken()).rejects.toThrow("the client secret has changed")
    expect(await signInWithOAuth(laterApp, laterApp.openBrowser())).toBe("ok")
    expect(await getAccessToken()).toMatch(/^access-token-/)
  })

  test("a refresh token from before the client secret changed needs the old secret", async () => {
    const { config } = createProviderServer()
    const oldClientSecret = "old-client-secret".padEnd(32, "x")

    const { app, browser, userId } = await createSignedInApp({
      methods: allMethodsWithOAuth,
      oauth: { acme: { ...config, clientSecret: oldClientSecret } }
    })

    app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)

    const redeploy = async (tokenEncryptionKey?: string[]) => {
      const laterApp = await createTestApp({
        methods: allMethodsWithOAuth,
        oauth: {
          acme: {
            ...config,
            clientSecret: "new-client-secret",
            ...(tokenEncryptionKey && { tokenEncryptionKey })
          }
        },
        createDatabase: async () => app.database
      })

      laterApp.provider.tokenResponse = { expires_in: 3600 }
      return laterApp
    }

    // The provider doesn't send a new refresh token.
    const withoutOldSecret = await redeploy()
    expect(await signInWithOAuth(withoutOldSecret, withoutOldSecret.openBrowser())).toBe("ok")
    const getAccessToken = () => withoutOldSecret.auth.getOAuthAccessToken(oauthAccount!.id)
    expect(await getAccessToken()).toMatch(/^access-token-/)
    advanceTime(hour)
    await expect(getAccessToken()).rejects.toThrow("the client secret has changed")

    const withOldSecret = await redeploy(["new-key".padEnd(32, "x"), oldClientSecret])

    expect(await withOldSecret.auth.getOAuthAccessToken(oauthAccount!.id)).toMatch(/^access-token-/)
  })
})

describe("getOAuthUser", () => {
  const extraFields = { name: "Ada", company: "Acme" }

  test("returns everything from getUser and updates the label", async () => {
    const { app, browser, userId } = await createSignedInApp()
    app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }

    expect(await connectOAuthAccount(app, browser, { label: "old-name", ...extraFields })).toBe(
      "ok"
    )

    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    expect(oauthAccount).not.toHaveProperty("company")

    expect(await app.auth.getOAuthUser(oauthAccount!.id)).toEqual({
      ...providerUser,
      ...extraFields,
      label: "old-name"
    })

    expect(await app.auth.getUser(userId)).toMatchObject({ name: "Ada", picture: null })

    // The fake provider gives the default user after a refresh.
    advanceTime(hour)
    expect(await app.auth.getOAuthUser(oauthAccount!.id)).toEqual(providerUser)

    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual([
      { ...oauthAccount, label: providerUser.label }
    ])
  })

  test("doesn't replace the label of a newer sign-in", async () => {
    const { app, browser, userId } = await createSignedInApp()
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    const held = holdProfileResponse(app.provider)
    const oauthUser = app.auth.getOAuthUser(oauthAccount!.id)
    await held.started
    expect(await signInWithOAuth(app, app.openBrowser(), { label: "hubot" })).toBe("ok")
    held.finish()
    expect((await oauthUser).label).toBe("octocat")
    expect(await app.auth.getUserOAuthAccounts(userId)).toMatchObject([{ label: "hubot" }])
  })

  test("throws when the provider doesn't answer, and keeps the label", async () => {
    const { app, browser, userId } = await createSignedInApp()
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }))
    await expect(app.auth.getOAuthUser(oauthAccount!.id)).rejects.toThrow("unexpected error")
    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual([oauthAccount])
    await expect(app.auth.getOAuthUser("unknown")).rejects.toThrow(ItemNotFoundError)
  })
})

describe("OAuth token security hardening", () => {
  test.each<unknown>(["", "   ", "Infinity", 60 * 60 * 24 * 365 * 100 + 1, true, false])(
    "ignores too large or invalid expires_in (%j)",
    async (expiresIn) => {
      const { app, browser } = await createSignedInApp()
      app.provider.tokenResponse = { expires_in: expiresIn }
      expect(await connectOAuthAccount(app, browser)).toBe("ok")

      const [row] = await app.database.query("SELECT access_token_expires_at FROM oauth_account")
      expect(row!.access_token_expires_at).toBeNull()
    }
  )

  test.each<[unknown, number]>([
    [3600, 3600],
    ["3600", 3600],
    [0, 0],
    [-1, 0],
    ["-100", 0]
  ])("accepts valid expires_in (%j)", async (expiresIn, expectedSeconds) => {
    advanceTime(0)
    const { app, browser } = await createSignedInApp()
    app.provider.tokenResponse = { expires_in: expiresIn }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")

    const [row] = await app.database.query("SELECT access_token_expires_at FROM oauth_account")
    expect(row!.access_token_expires_at).toBe(Math.floor(Date.now() / 1000) + expectedSeconds)
  })

  test.each([0, -1, -100])("refreshes a token that already expired (%j)", async (expiresIn) => {
    const { app, browser, userId } = await createSignedInApp()
    app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: expiresIn }
    expect(await connectOAuthAccount(app, browser)).toBe("ok")
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)

    app.provider.tokenResponse = { expires_in: 3600 }
    expect(await app.auth.getOAuthAccessToken(oauthAccount!.id)).toBe("access-token-2")
    expect(app.provider.tokenRequests.at(-1)!.body.grant_type).toBe("refresh_token")
  })

  test.each([0, -1])(
    "refuses a refreshed token that already expired (%j), and can refresh again",
    async (expiresIn) => {
      const { app, browser, userId } = await createSignedInApp()
      app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 0 }
      expect(await connectOAuthAccount(app, browser)).toBe("ok")
      const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)

      app.provider.tokenResponse = { refresh_token: "newer-token", expires_in: expiresIn }

      await expect(app.auth.getOAuthAccessToken(oauthAccount!.id)).rejects.toThrow(
        "unexpected error"
      )

      expect(JSON.stringify(app.logs.at(-1))).toContain("the provider returned an expired one")

      app.provider.tokenResponse = { expires_in: 3600 }
      expect(await app.auth.getOAuthAccessToken(oauthAccount!.id)).toBe("access-token-3")
      expect(app.provider.tokenRequests.at(-1)!.body.refresh_token).toBe("newer-token")
    }
  )

  test("rejects cross-provider oauth_account_connection callback mix-up", async () => {
    const acme = createProviderServer()
    const other = createProviderServer()

    const app = await createTestApp({
      methods: allMethodsWithOAuth,
      oauth: { acme: acme.config, other: other.config },
      rateLimit: false
    })

    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const authorizationURL = await startOAuthAccountConnection(app, browser, "acme")
    const callbackURL = new URL(acme.authorize(authorizationURL))
    // Replay the valid acme state against the "other" provider callback path.
    callbackURL.pathname = "/api/auth/callback/other"

    expect(await openCallback(browser, callbackURL.href)).toBe("invalid_state")
    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual([])
  })

  test("decryptOAuthToken rejects bit-flipped IV, ciphertext, or auth tag", async () => {
    const { config } = createProviderServer()

    const encrypted = await encryptOAuthTokens(
      "acme",
      config,
      { accessToken: "secret-access-token", refreshToken: null, accessTokenExpiresAt: null },
      "acme:user-1"
    )

    expect(
      await decryptOAuthToken(
        getOAuthEncryptionKeys("acme", config),
        encrypted.accessToken,
        "acme:user-1"
      )
    ).toBe("secret-access-token")

    const raw = Buffer.from(encrypted.accessToken, "base64")

    for (const offset of [0, 12, raw.length - 1]) {
      const tampered = Buffer.from(raw)
      tampered[offset] = tampered[offset]! ^ 0x01

      await expect(
        decryptOAuthToken(
          getOAuthEncryptionKeys("acme", config),
          tampered.toString("base64"),
          "acme:user-1"
        )
      ).rejects.toThrow()
    }
  })
})
