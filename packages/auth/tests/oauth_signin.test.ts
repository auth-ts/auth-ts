import { describe, expect, test } from "vitest"
import type { OAuthUser } from "../src/index"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  expectOk,
  hour,
  minute,
  oauthURLs,
  openCallback,
  origin,
  password,
  signInWithOAuth,
  signUp,
  startOAuthSignin,
  type TestApp,
  type TestAppOptions
} from "./helpers/app"
import { createProviderServer } from "./helpers/provider"

const emailAddress = "user@example.com"

const createApp = (options: TestAppOptions = {}) =>
  createTestApp({ methods: allMethodsWithOAuth, ...options })

async function getUserId(app: TestApp, browser: Browser): Promise<string> {
  const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
  return authSession.userId
}

async function verifySignupCode(app: TestApp, browser: Browser): Promise<void> {
  await expectOk(
    browser.run("verify_signup_email_address_verification_code", {
      verificationCode: app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
    })
  )
}

describe("signing in", () => {
  test("sends the browser to the provider with state and PKCE", async () => {
    const app = await createApp({ basePath: "/api/auth" })
    const authorizationURL = new URL(await startOAuthSignin(app.openBrowser()))
    expect(authorizationURL.origin + authorizationURL.pathname).toBe("https://acme.test/authorize")

    expect(Object.fromEntries(authorizationURL.searchParams)).toEqual({
      response_type: "code",
      client_id: "client-id",
      redirect_uri: `${origin}/api/auth/callback/acme`,
      state: expect.stringMatching(/^[0-9a-f]{64}$/),
      code_challenge: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge_method: "S256",
      scope: "profile email"
    })
  })

  test("creates an account, then signs in to it", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const authorizationURL = await startOAuthSignin(browser)
    const response = await browser.visit(app.provider.authorize(authorizationURL))
    expect(response.status).toBe(302)
    expect(response.headers.get("Location")).toBe(`${origin}/account`)
    expect(response.headers.get("Cache-Control")).toContain("no-store")
    expect([...browser.cookies.keys()]).toEqual(["auth_session_token"])

    const cookie = browser.setCookies.find((cookie) => cookie.startsWith("auth_session_token="))
    expect(cookie).toContain("HttpOnly")
    expect(cookie).toContain("SameSite=Lax")
    expect(cookie).toContain("Secure")

    const userId = await getUserId(app, browser)
    expect(await app.auth.getUser(userId)).toMatchObject({ emailAddress })

    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual([
      {
        id: expect.any(String),
        userId,
        provider: "acme",
        providerUserId: "1234",
        label: "octocat",
        createdAt: expect.any(Date)
      }
    ])

    expect(app.emails).toEqual([])

    const phone = app.openBrowser()
    expect(await signInWithOAuth(app, phone)).toBe("ok")
    expect(await getUserId(app, phone)).toBe(userId)
    expect(app.emails.map(({ type }) => type)).toEqual(["sendSignedInNotificationEmail"])
    expect(await app.database.count("user")).toBe(1)
    expect(await app.database.count("oauth_signin_session")).toBe(0)
    expect(app.logs).toEqual([])
  })

  test("connects to the account that has the verified email address", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const userId = await signUp(app, app.openBrowser())
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    expect(await getUserId(app, browser)).toBe(userId)
    expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(1)

    expect(app.emails.slice(1)).toEqual([
      { type: "sendOAuthAccountConnectedNotificationEmail", emailAddress, value: "acme octocat" },
      { type: "sendSignedInNotificationEmail", emailAddress }
    ])
  })

  test("refuses an unverified email address that has an account", async () => {
    const app = await createApp()
    const userId = await signUp(app, app.openBrowser())
    const browser = app.openBrowser()

    expect(await signInWithOAuth(app, browser, { emailAddressVerified: false })).toBe(
      "email_address_already_used"
    )

    expect(browser.cookies.size).toBe(0)
    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual([])
    expect(await app.database.count("oauth_signin_session")).toBe(0)
  })

  test("keeps the account and its email address when the provider's changes", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    const userId = await getUserId(app, browser)
    await signUp(app, app.openBrowser(), { emailAddress: "other@example.com" })

    for (const emailAddress of ["new@example.com", "other@example.com", null]) {
      const user = { emailAddress, emailAddressVerified: emailAddress !== null, label: "hubot" }
      expect(await signInWithOAuth(app, browser, user)).toBe("ok")
      expect(await getUserId(app, browser)).toBe(userId)
    }

    expect((await app.auth.getUser(userId)).emailAddress).toBe(emailAddress)
    const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
    expect(oauthAccount!.label).toBe("hubot")
  })

  test("fills in the user's name and image, but never replaces them", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const signIn = (user: Partial<OAuthUser>) => signInWithOAuth(app, browser, user)
    expect(await signIn({ name: "", image: "" })).toBe("ok")
    expect(await signIn({ name: "Ada", image: "" })).toBe("ok")
    const userId = await getUserId(app, browser)
    expect(await app.auth.getUser(userId)).toMatchObject({ name: "Ada", image: null })
    expect(await signIn({ name: "Grace", image: "https://acme.test/1.png" })).toBe("ok")
    expect(await signIn({ name: null, image: "https://acme.test/2.png" })).toBe("ok")
    expect(await signIn({})).toBe("ok")

    expect(await app.auth.getUser(userId)).toMatchObject({
      name: "Ada",
      image: "https://acme.test/1.png"
    })
  })

  test("fills in the name and image of an account it connects to", async () => {
    const app = await createApp()
    const userId = await signUp(app, app.openBrowser())
    const user = { name: "Ada", image: "https://acme.test/1.png" }
    expect(await signInWithOAuth(app, app.openBrowser(), user)).toBe("ok")
    expect(await app.auth.getUser(userId)).toMatchObject(user)
  })

  test("keeps the name and image while a sign-up verifies its email address", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const user = { name: "Ada", image: "https://acme.test/1.png" }

    expect(await signInWithOAuth(app, browser, { ...user, emailAddressVerified: false })).toBe(
      "email_address_not_verified"
    )

    await verifySignupCode(app, browser)
    await expectOk(browser.run("complete_signup_without_passkey_registration"))
    expect(await app.auth.getUser(await getUserId(app, browser))).toMatchObject(user)
  })

  test("a failing notice doesn't stop the sign-in", async () => {
    const app = await createApp()
    await signUp(app, app.openBrowser())
    app.failingEmails.add("sendOAuthAccountConnectedNotificationEmail")
    app.failingEmails.add("sendSignedInNotificationEmail")
    expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")
    expect(app.logs).toHaveLength(2)

    expect(app.logs[0]).toMatchObject({
      type: "action_internal_error",
      action: "oauth_callback",
      message: expect.stringContaining("the email provider is down")
    })
  })
})

describe("an email address the provider hasn't verified", () => {
  test("is verified with a code", async () => {
    const app = await createApp()
    const browser = app.openBrowser()

    expect(await signInWithOAuth(app, browser, { emailAddressVerified: false })).toBe(
      "email_address_not_verified"
    )

    expect([...browser.cookies.keys()]).toEqual(["signup_session_token"])
    expect(await app.database.count("user")).toBe(0)
    await verifySignupCode(app, browser)
    await expectOk(browser.run("complete_signup_without_passkey_registration"))
    const userId = await getUserId(app, browser)
    expect(await app.auth.getUserOAuthAccounts(userId)).toMatchObject([{ providerUserId: "1234" }])
    expect(await app.database.count("oauth_signin_session")).toBe(0)
    expect(await app.database.count("signup_session")).toBe(0)
    expect(await signInWithOAuth(app, app.openBrowser(), { emailAddress: null })).toBe("ok")
  })

  test.each([null, "not an email address", "User@Example.com"])(
    "is asked for when it can't be used: %j",
    async (providerEmailAddress) => {
      const app = await createApp({ methods: ["password", "oauth"] })
      const browser = app.openBrowser()

      expect(
        await signInWithOAuth(app, browser, {
          emailAddress: providerEmailAddress,
          emailAddressVerified: true
        })
      ).toBe("email_address_not_set")

      const { oauthSigninSession } = await app.auth.validateRequestOAuthSigninSessionToken(
        browser.openPage()
      )

      expect(oauthSigninSession).toMatchObject({ provider: "acme", label: "octocat" })
      expect(JSON.stringify(oauthSigninSession)).not.toContain("access-token")

      const run = (emailAddress: string) =>
        browser.run("set_oauth_signin_email_address", { emailAddress })

      expect(await run("nope")).toBe("invalid_email_address")
      await expectOk(run(emailAddress))
      expect([...browser.cookies.keys()]).toEqual(["signup_session_token"])
      await verifySignupCode(app, browser)
      await expectOk(browser.run("complete_signup_without_passkey_registration"))
      const userId = await getUserId(app, browser)
      expect((await app.auth.getUser(userId)).emailAddress).toBe(emailAddress)
      expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(1)
    }
  )

  test("can't be someone else's, but another can be entered", async () => {
    const app = await createApp()
    await signUp(app, app.openBrowser())
    const browser = app.openBrowser()

    expect(await signInWithOAuth(app, browser, { emailAddress: null })).toBe(
      "email_address_not_set"
    )

    expect(await browser.run("set_oauth_signin_email_address", { emailAddress })).toBe(
      "email_address_already_used"
    )

    await expectOk(
      browser.run("set_oauth_signin_email_address", { emailAddress: "other@example.com" })
    )
  })

  test("can still get a password", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    await signInWithOAuth(app, browser, { emailAddressVerified: false })
    await verifySignupCode(app, browser)
    await expectOk(browser.run("set_signup_password", { password }))
    expect(await app.auth.getUserOAuthAccounts(await getUserId(app, browser))).toHaveLength(1)
    await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
  })

  test("a normal sign-up still needs a password when sign-in codes are off", async () => {
    const app = await createApp({ methods: ["password", "oauth"] })
    const browser = app.openBrowser()
    await expectOk(browser.run("start_signup", { emailAddress }))
    await verifySignupCode(app, browser)

    expect(await browser.run("complete_signup_without_passkey_registration")).toBe(
      "password_not_set"
    )

    await expectOk(browser.run("set_signup_password", { password }))
  })

  test("cancelling the sign-up deletes the sign-in", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    await signInWithOAuth(app, browser, { emailAddressVerified: false })
    await expectOk(browser.run("cancel_signup"))
    expect(await app.database.count("oauth_signin_session")).toBe(0)
    expect(browser.cookies.size).toBe(0)
  })

  test("two sign-ups with one provider account can't both finish", async () => {
    const app = await createApp()
    const browsers = [app.openBrowser(), app.openBrowser()]

    for (const [index, browser] of browsers.entries()) {
      await signInWithOAuth(app, browser, { emailAddress: null })
      const emailAddress = `user${index}@example.com`
      await expectOk(browser.run("set_oauth_signin_email_address", { emailAddress }))
      await verifySignupCode(app, browser)
    }

    const run = (browser: Browser) => browser.run("complete_signup_without_passkey_registration")
    expect(await run(browsers[0]!)).toBe("ok")
    expect(await run(browsers[1]!)).toBe("invalid_signup_session_token")
    expect(await app.database.count("user")).toBe(1)
    expect(await app.database.count("oauth_account")).toBe(1)
  })
})

describe("the callback refuses", () => {
  test("a browser that didn't start the sign-in", async () => {
    const app = await createApp()
    const callbackURL = app.provider.authorize(await startOAuthSignin(app.openBrowser()))
    const response = await app.openBrowser().visit(callbackURL)
    expect(response.headers.get("Location")).toBe(`${origin}/?error=invalid_state`)
    expect(await app.database.count("user")).toBe(0)
    expect(app.provider.tokenRequests).toEqual([])
  })

  test("a wrong or missing state, without ending the sign-in", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const callbackURL = app.provider.authorize(await startOAuthSignin(browser))

    for (const state of ["", "a".repeat(64)]) {
      const url = new URL(callbackURL)
      url.searchParams.set("state", state)
      expect(await openCallback(browser, url.href)).toBe("invalid_state")
      url.searchParams.delete("state")
      expect(await openCallback(browser, url.href)).toBe("invalid_state")
    }

    expect(await openCallback(browser, callbackURL)).toBe("ok")
  })

  test("the callback of another provider", async () => {
    const { config } = createProviderServer()
    const app = await createApp({ oauth: { acme: config, other: config } })
    const browser = app.openBrowser()
    const callbackURL = app.provider.authorize(await startOAuthSignin(browser))

    expect(
      await openCallback(browser, callbackURL.replace("/callback/acme", "/callback/other"))
    ).toBe("invalid_state")

    expect(app.provider.tokenRequests).toEqual([])
  })

  test("a callback that was already used", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const callbackURL = app.provider.authorize(await startOAuthSignin(browser))
    const cookies = new Map(browser.cookies)
    expect(await openCallback(browser, callbackURL)).toBe("ok")
    cookies.forEach((value, name) => browser.cookies.set(name, value))
    expect(await openCallback(browser, callbackURL)).toBe("invalid_state")
    expect(app.provider.tokenRequests).toHaveLength(1)
  })

  test("a callback opened four times at once", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const callbackURL = app.provider.authorize(await startOAuthSignin(browser))

    const results = await Promise.all(
      Array.from({ length: 4 }, () => openCallback(browser, callbackURL))
    )

    expect(results.filter((result) => result === "ok")).toHaveLength(1)
    expect(results).not.toContain("unexpected_error")
    expect(app.provider.tokenRequests).toHaveLength(1)
    expect(await app.database.count("auth_session")).toBe(1)
  })

  test.each([
    [10 * minute - 1000, "ok"],
    [10 * minute, "invalid_state"],
    [hour, "invalid_state"]
  ])("a sign-in older than 10 minutes: %i ms", async (age, result) => {
    const app = await createApp()
    const browser = app.openBrowser()
    const callbackURL = app.provider.authorize(await startOAuthSignin(browser))
    advanceTime(age)
    expect(await openCallback(browser, callbackURL)).toBe(result)
  })

  test("a code that belongs to another PKCE verifier", async () => {
    const app = await createApp()
    const browser = app.openBrowser()

    const stolenCode = new URL(
      app.provider.authorize(await startOAuthSignin(app.openBrowser()))
    ).searchParams.get("code")!

    const callbackURL = new URL(app.provider.authorize(await startOAuthSignin(browser)))
    callbackURL.searchParams.set("code", stolenCode)
    expect(await openCallback(browser, callbackURL.href)).toBe("unexpected_error")
    expect(app.logs[0]).toMatchObject({ message: expect.stringContaining("invalid_grant") })
    expect(await app.database.count("user")).toBe(0)
  })

  test("a cancelled sign-in", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const authorizationURL = await startOAuthSignin(browser)
    const response = await browser.visit(app.provider.deny(authorizationURL))
    expect(response.headers.get("Location")).toBe(`${origin}/sign-in?error=access_denied`)
    expect(browser.cookies.size).toBe(0)
    expect(await app.database.count("oauth_signin_session")).toBe(0)
    expect(app.logs).toEqual([])

    const callbackURL = app.provider.authorize(await startOAuthSignin(browser))
    await expectOk(browser.run("cancel_oauth_signin"))
    expect(browser.cookies.size).toBe(0)
    expect(await openCallback(browser, callbackURL)).toBe("invalid_state")
  })

  test.each(["/callback/nope", "/callback/toString", "/callback/%", "/callback/", "/callback/a/b"])(
    "an unknown provider: %s",
    async (path) => {
      const app = await createApp()
      expect((await app.openBrowser().visit(`${origin}/auth${path}`)).status).toBe(404)
    }
  )

  test("a POST request", async () => {
    const app = await createApp()
    const request = new Request(`${origin}/auth/callback/acme`, { method: "POST" })
    expect((await app.auth.handleRequest({ request })).status).toBe(404)
  })
})

describe("provider errors", () => {
  test.each<[string, () => Response]>([
    ["an error", () => Response.json({ error: "bad_verification_code" })],
    ["no JSON", () => new Response("down", { status: 502 })],
    ["null", () => Response.json(null)],
    ["no access token", () => Response.json({ token_type: "bearer" })],
    ["an empty access token", () => Response.json({ access_token: "" })],
    ["a status code", () => Response.json({ access_token: "a" }, { status: 500 })],
    ["a token that doesn't work", () => Response.json({ access_token: "secret-token" })]
  ])("a token endpoint that returns %s", async (_, respond) => {
    const app = await createApp()
    app.provider.nextTokenResponse = respond
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("unexpected_error")
    expect(browser.cookies.size).toBe(0)
    expect(await app.database.count("oauth_signin_session")).toBe(0)
    expect(app.logs).toHaveLength(1)

    expect(app.logs[0]).toMatchObject({
      type: "action_internal_error",
      action: "oauth_callback"
    })

    expect(JSON.stringify(app.logs)).not.toMatch(/secret-token|client-secret/)
    expect(await signInWithOAuth(app, browser)).toBe("ok")
  })

  test("an error other than access_denied is logged", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const authorizationURL = await startOAuthSignin(browser)

    expect(await openCallback(browser, app.provider.deny(authorizationURL, "server_error"))).toBe(
      "unexpected_error"
    )

    expect(app.logs[0]).toMatchObject({ message: expect.stringContaining("server_error") })
  })

  test("a callback without a code", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const callbackURL = new URL(app.provider.authorize(await startOAuthSignin(browser)))
    callbackURL.searchParams.delete("code")
    expect(await openCallback(browser, callbackURL.href)).toBe("unexpected_error")
  })

  test.each([
    { id: 1234 },
    { id: "" },
    { id: undefined },
    { label: undefined },
    { label: "" },
    { emailAddress: undefined },
    { emailAddressVerified: "true" },
    { name: 1 },
    { image: {} }
  ])("a getUser that returns %j", async (user) => {
    const app = await createApp()
    expect(await signInWithOAuth(app, app.openBrowser(), user as {})).toBe("unexpected_error")
    expect(await app.database.count("user")).toBe(0)
    expect(app.logs[0]).toMatchObject({ message: expect.stringContaining("getUser must return") })
  })
})

describe("starting", () => {
  test("refuses providers that are unknown or turned off", async () => {
    const { config } = createProviderServer()

    const app = await createApp({
      oauth: { acme: config, other: { ...config, enabled: false } }
    })

    const browser = app.openBrowser()

    for (const provider of ["other", "nope", "toString", ""]) {
      expect(await browser.run("start_oauth_signin", { provider, ...oauthURLs })).toBe(
        "oauth_provider_not_found"
      )
    }

    expect((await browser.visit(`${origin}/auth/callback/other`)).status).toBe(404)
  })

  test("only redirects to the site itself and trusted origins", async () => {
    const app = await createApp({ trustedOrigins: ["https://app.example.com"] })
    const browser = app.openBrowser()

    const run = (redirectURL: string, errorURL = "/sign-in") =>
      browser.run("start_oauth_signin", { provider: "acme", redirectURL, errorURL })

    for (const url of ["/", "account", `${origin}/a?b=c#d`, "https://app.example.com/account"]) {
      expect(await run(url)).toBe("ok")
      expect(await run("/", url)).toBe("ok")
    }

    for (const url of [
      "https://evil.com",
      "//evil.com",
      "/\\evil.com",
      "https://example.com.evil.com",
      "https://example.com@evil.com",
      "http://example.com",
      "javascript:alert(1)",
      "https://"
    ]) {
      expect(await run(url)).toBe("invalid_redirect_url")
      expect(await run("/", url)).toBe("invalid_error_url")
    }
  })

  test("keeps the query of the URLs it redirects to", async () => {
    const app = await createApp()
    const browser = app.openBrowser()

    const start = async () => {
      const result = await browser.sendAction("start_oauth_signin", {
        provider: "acme",
        redirectURL: "/account?tab=security#passkeys",
        errorURL: "/sign-in?next=/account"
      })

      return result.ok ? result.values.authorizationURL : ""
    }

    const denied = await browser.visit(app.provider.deny(await start()))

    expect(denied.headers.get("Location")).toBe(
      `${origin}/sign-in?next=%2Faccount&error=access_denied`
    )

    const response = await browser.visit(app.provider.authorize(await start()))
    expect(response.headers.get("Location")).toBe(`${origin}/account?tab=security#passkeys`)
  })

  test("uses the https origin behind a proxy", async () => {
    const app = await createApp()

    const browser = app.openBrowser({
      baseURL: "http://example.com",
      headers: { "X-Forwarded-Proto": "https" }
    })

    const { searchParams } = new URL(await startOAuthSignin(browser))
    expect(searchParams.get("redirect_uri")).toBe("https://example.com/auth/callback/acme")
  })
})

describe("provider options", () => {
  test("sends the client secret in the body or in a header", async () => {
    const app = await createApp()
    expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")

    expect(app.provider.tokenRequests).toEqual([
      {
        authorization: null,
        body: {
          grant_type: "authorization_code",
          client_id: "client-id",
          client_secret: "client-secret",
          code: expect.any(String),
          code_verifier: expect.stringMatching(/^[0-9a-f]{64}$/),
          redirect_uri: `${origin}/auth/callback/acme`
        }
      }
    ])

    const { config } = createProviderServer()

    const basicApp = await createApp({
      oauth: { acme: { ...config, tokenEndpointAuthMethod: "client_secret_basic" } }
    })

    expect(await signInWithOAuth(basicApp, basicApp.openBrowser())).toBe("ok")
    const [request] = basicApp.provider.tokenRequests
    expect(request!.authorization).toBe(`Basic ${btoa("client-id:client-secret")}`)
    expect(request!.body).not.toHaveProperty("client_secret")
  })

  test("form-encodes the client ID and secret for basic authentication", async () => {
    const { config } = createProviderServer()

    const app = await createApp({
      oauth: {
        acme: {
          ...config,
          clientId: "client:id",
          clientSecret: "a+b c%é=",
          tokenEndpointAuthMethod: "client_secret_basic"
        }
      }
    })

    expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")

    expect(app.provider.tokenRequests[0]!.authorization).toBe(
      `Basic ${btoa("client%3Aid:a%2Bb+c%25%C3%A9%3D")}`
    )
  })

  test("adds authorization parameters, but never replaces ours", async () => {
    const { config } = createProviderServer()

    const app = await createApp({
      oauth: {
        acme: {
          ...config,
          scopes: [],
          callbackURL: "https://login.example.com/auth/callback/acme",
          authorizationParams: { prompt: "consent", state: "mine", code_challenge_method: "plain" }
        }
      }
    })

    const { searchParams } = new URL(await startOAuthSignin(app.openBrowser()))
    expect(searchParams.get("prompt")).toBe("consent")
    expect(searchParams.getAll("state")).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/)])
    expect(searchParams.getAll("code_challenge_method")).toEqual(["S256"])
    expect(searchParams.has("scope")).toBe(false)
    expect(searchParams.get("redirect_uri")).toBe("https://login.example.com/auth/callback/acme")
  })
})

test("nothing sent to the browser has a token, the client secret or the verifier", async () => {
  const app = await createApp({
    logs: { actionResult: true, requestEmail: true, requestEvent: true }
  })

  const browser = app.openBrowser()

  const result = await browser.sendAction("start_oauth_signin", { provider: "acme", ...oauthURLs })
  const authorizationURL = result.ok ? result.values.authorizationURL : ""

  expect(result).toEqual({
    ok: true,
    requestId: expect.any(String),
    values: { authorizationURL }
  })

  const { headers } = await browser.visit(app.provider.authorize(authorizationURL))
  const [request] = app.provider.tokenRequests
  const secrets = ["access-token", "client-secret", request!.body.code_verifier!]
  const sent = JSON.stringify([result, ...headers, ...headers.getSetCookie(), app.logs])
  secrets.forEach((secret) => expect(sent).not.toContain(secret))

  const events = app.logs
    .filter(({ type }) => type === "action_event")
    .map(({ message }) => message)

  expect(events).toHaveLength(2)
})
