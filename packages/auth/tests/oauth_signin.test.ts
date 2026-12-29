import { describe, expect, test, vi } from "vitest"
import type { OAuthUser } from "../src/index"
import {
  advanceTime,
  allMethodsWithOAuth,
  createTestApp,
  expectOk,
  getUserId,
  hour,
  minute,
  oauthURLs,
  openCallback,
  origin,
  password,
  signInWithOAuth,
  signUp,
  startOAuthSignin,
  type TestAppOptions,
  verifySignupEmailAddress,
  getPageSessionIds
} from "./helpers/app"
import { createProviderServer } from "./helpers/provider"

const emailAddress = "user@example.com"

const createApp = (options: TestAppOptions = {}) =>
  createTestApp({ methods: allMethodsWithOAuth, ...options })

describe("signing in", () => {
  test("sends the browser to the provider with state and PKCE", async () => {
    const app = await createApp({ basePath: "/custom" })
    const authorizationURL = new URL(await startOAuthSignin(app.openBrowser()))
    expect(authorizationURL.origin + authorizationURL.pathname).toBe("https://acme.test/authorize")

    expect(Object.fromEntries(authorizationURL.searchParams)).toEqual({
      response_type: "code",
      client_id: "client-id",
      redirect_uri: `${origin}/custom/callback/acme`,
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
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])

    const cookie = browser.setCookies.find((cookie) => cookie.startsWith("__Host-session_token="))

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
    expect(await app.database.countOperations("oauth_signin")).toBe(0)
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
    expect(await app.database.countOperations("oauth_signin")).toBe(0)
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

  test("fills in the user's name and picture, but never replaces them", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const signIn = (user: Partial<OAuthUser>) => signInWithOAuth(app, browser, user)
    expect(await signIn({ name: "", picture: "" })).toBe("ok")
    expect(await signIn({ name: "Ada", picture: "" })).toBe("ok")
    const userId = await getUserId(app, browser)
    expect(await app.auth.getUser(userId)).toMatchObject({ name: "Ada", picture: null })
    expect(await signIn({ name: "Grace", picture: "https://acme.test/1.png" })).toBe("ok")
    expect(await signIn({ name: null, picture: "https://acme.test/2.png" })).toBe("ok")
    expect(await signIn({})).toBe("ok")

    expect(await app.auth.getUser(userId)).toMatchObject({
      name: "Ada",
      picture: "https://acme.test/1.png"
    })
  })

  test("fills in the name and picture of an account it connects to", async () => {
    const app = await createApp()
    const userId = await signUp(app, app.openBrowser())
    const user = { name: "Ada", picture: "https://acme.test/1.png" }
    expect(await signInWithOAuth(app, app.openBrowser(), user)).toBe("ok")
    expect(await app.auth.getUser(userId)).toMatchObject(user)
  })

  test("a failing notice doesn't stop the sign-in", async () => {
    const app = await createApp()
    await signUp(app, app.openBrowser())
    app.failingMessages.add("sendOAuthAccountConnectedNotificationEmail")
    app.failingMessages.add("sendSignedInNotificationEmail")
    expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")
    expect(app.logs).toHaveLength(2)

    expect(app.logs[0]).toMatchObject({
      type: "action_internal_error",
      action: "oauth_callback",
      message: expect.stringContaining("the email provider is down")
    })
  })
})

describe("without an email address that can be used", () => {
  test.each([
    { emailAddressVerified: false },
    { emailAddress: null },
    { emailAddress: "not an email address" },
    { emailAddress: "User@Example.com" },
    { emailAddress: "" }
  ])("creates an account with none: %j", async (user) => {
    const app = await createApp()
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser, { ...user, name: "Ada" })).toBe("ok")
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
    const userId = await getUserId(app, browser)
    expect(await app.auth.getUser(userId)).toMatchObject({ emailAddress: null, name: "Ada" })
    expect(await app.auth.getUserOAuthAccounts(userId)).toMatchObject([{ providerUserId: "1234" }])

    const phone = app.openBrowser()
    expect(await signInWithOAuth(app, phone, user)).toBe("ok")
    expect(await getUserId(app, phone)).toBe(userId)
    expect(app.emails).toEqual([])
    expect(app.logs).toEqual([])
  })

  test("many users can have none", async () => {
    const app = await createApp()

    for (const id of ["1", "2", "3"]) {
      expect(await signInWithOAuth(app, app.openBrowser(), { id, emailAddress: null })).toBe("ok")
    }

    expect(await app.database.count("user")).toBe(3)
  })

  test("a later verified address isn't added by signing in", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser, { emailAddressVerified: false })).toBe("ok")
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    expect((await app.auth.getUser(await getUserId(app, browser))).emailAddress).toBeNull()
  })

  test("the unverified address stays free for its owner", async () => {
    const app = await createApp()

    expect(await signInWithOAuth(app, app.openBrowser(), { emailAddressVerified: false })).toBe(
      "ok"
    )

    const userId = await signUp(app, app.openBrowser())
    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual([])
    expect(await app.database.count("user")).toBe(2)
  })

  test("a normal sign-up still needs a password when sign-in codes are off", async () => {
    const app = await createApp({ methods: ["password", "oauth"] })
    const browser = app.openBrowser()
    await verifySignupEmailAddress(app, browser, emailAddress)

    await expect(browser.run("complete_signup_without_passkey_registration")).rejects.toThrow(
      "Unexpected response status code 400"
    )

    await expectOk(browser.run("set_signup_password", { password }))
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
    expect(await app.database.count("session")).toBe(1)
  })

  test.each([
    [10 * minute - 1000, "ok"],
    [10 * minute, "invalid_state"],
    [hour, "invalid_state"]
  ])("a sign-in older than 10 minutes: %i ms", async (age, result) => {
    const app = await createApp()
    const browser = app.openBrowser()
    advanceTime(0)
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
    expect(await app.database.countOperations("oauth_signin")).toBe(0)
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
    const request = new Request(`${origin}/api/auth/callback/acme`, { method: "POST" })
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
    expect(await app.database.countOperations("oauth_signin")).toBe(0)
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
    { picture: {} }
  ])("a getUser that returns %j", async (user) => {
    const app = await createApp()
    expect(await signInWithOAuth(app, app.openBrowser(), user as {})).toBe("unexpected_error")
    expect(await app.database.count("user")).toBe(0)
    expect(app.logs[0]).toMatchObject({ message: expect.stringContaining("getUser must return") })
  })

  test.each(["octo\x00cat", "octo\ncat", "octo\rcat", "octo\x1fcat", "octo\x7fcat"])(
    "rejects control characters in OAuthUser.label (%j)",
    async (label) => {
      const app = await createApp()
      expect(await signInWithOAuth(app, app.openBrowser(), { label })).toBe("unexpected_error")
      expect(await app.database.count("user")).toBe(0)

      expect(app.logs[0]).toMatchObject({
        message: expect.stringContaining("getUser returned an invalid label")
      })
    }
  )

  test.each([
    "javascript:alert(1)",
    "data:image/svg+xml,<svg/>",
    "vbscript:msgbox(1)",
    "/relative.png",
    "not-a-url",
    "https:avatar.png",
    "https:/avatar.png",
    "https:///avatar.png",
    "https://acme.test/a.png\r\n"
  ])("rejects invalid OAuthUser.picture URL (%j)", async (picture) => {
    const app = await createApp()
    expect(await signInWithOAuth(app, app.openBrowser(), { picture })).toBe("unexpected_error")
    expect(await app.database.count("user")).toBe(0)

    expect(app.logs[0]).toMatchObject({
      message: expect.stringContaining("getUser returned an invalid picture URL")
    })
  })

  test("accepts http and https OAuthUser.picture URLs", async () => {
    const app = await createApp()

    expect(
      await signInWithOAuth(app, app.openBrowser(), {
        id: "1",
        emailAddress: "a@example.com",
        picture: "http://acme.test/a.png"
      })
    ).toBe("ok")

    expect(
      await signInWithOAuth(app, app.openBrowser(), {
        id: "2",
        emailAddress: "b@example.com",
        picture: "https://acme.test/b.png"
      })
    ).toBe("ok")
  })

  test("rejects duplicate state, code, and error callback query parameters", async () => {
    const app = await createApp()

    // Duplicate state fails with invalid_state and does not hit the token endpoint.
    const stateBrowser = app.openBrowser()
    const stateCallbackURL = new URL(app.provider.authorize(await startOAuthSignin(stateBrowser)))
    stateCallbackURL.searchParams.append("state", "second-state")
    const stateResponse = await stateBrowser.visit(stateCallbackURL.href)
    expect(stateResponse.status).toBe(302)
    expect(stateResponse.headers.get("Location")).toBe(`${origin}/?error=invalid_state`)
    expect(app.provider.tokenRequests).toHaveLength(0)

    // Duplicate code fails closed with unexpected_error.
    const codeBrowser = app.openBrowser()
    const codeCallbackURL = new URL(app.provider.authorize(await startOAuthSignin(codeBrowser)))
    codeCallbackURL.searchParams.append("code", "second-code")
    expect(await openCallback(codeBrowser, codeCallbackURL.href)).toBe("unexpected_error")

    expect(app.logs.at(-1)).toMatchObject({
      message: expect.stringContaining("duplicate query parameters")
    })

    // Duplicate error fails closed with unexpected_error.
    const errorBrowser = app.openBrowser()
    const errorCallbackURL = new URL(app.provider.deny(await startOAuthSignin(errorBrowser)))
    errorCallbackURL.searchParams.append("error", "other_error")
    expect(await openCallback(errorBrowser, errorCallbackURL.href)).toBe("unexpected_error")

    expect(app.logs.at(-1)).toMatchObject({
      message: expect.stringContaining("duplicate query parameters")
    })
  })

  test("refuses redirects from the token endpoint", async () => {
    const app = await createApp()
    const previousFetch = globalThis.fetch
    let tokenRedirect: RequestRedirect | undefined

    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (String(input) === app.provider.config.tokenURL) {
        tokenRedirect = init?.redirect
      }

      return await previousFetch(input, init)
    })

    expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")
    expect(tokenRedirect).toBe("manual")

    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (String(input) === app.provider.config.tokenURL) {
        return new Response(null, { status: 302, headers: { Location: "https://example.com" } })
      }

      return await previousFetch(input, init)
    })

    expect(await signInWithOAuth(app, app.openBrowser())).toBe("unexpected_error")
  })

  test("isolates accounts with the same providerUserId across different providers", async () => {
    const acme = createProviderServer()
    const other = createProviderServer()

    const otherConfig = {
      ...other.config,
      authorizationURL: "https://other.test/authorize",
      tokenURL: "https://other.test/token",
      getUser: async (accessToken: string) => {
        const response = await other.fetch("https://other.test/user", {
          headers: { Authorization: `Bearer ${accessToken}` }
        })

        return (await response.json()) as OAuthUser
      }
    }

    const app = await createApp({ oauth: { acme: acme.config, other: otherConfig } })
    const previousFetch = globalThis.fetch

    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (String(input).startsWith("https://acme.test/")) {
        return await acme.fetch(input, init)
      }

      if (String(input).startsWith("https://other.test/")) {
        return await other.fetch(input, init)
      }

      return await previousFetch(input, init)
    })

    const browserA = app.openBrowser()
    const authUrlA = await startOAuthSignin(browserA, "acme")

    expect(
      await openCallback(
        browserA,
        acme.authorize(authUrlA, { id: "same-id", emailAddress: "a@example.com" })
      )
    ).toBe("ok")

    const browserB = app.openBrowser()
    const authUrlB = await startOAuthSignin(browserB, "other")

    expect(
      await openCallback(
        browserB,
        other.authorize(authUrlB, { id: "same-id", emailAddress: "b@example.com" })
      )
    ).toBe("ok")

    const userA = await getUserId(app, browserA)
    const userB = await getUserId(app, browserB)
    expect(userA).not.toBe(userB)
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

    expect((await browser.visit(`${origin}/api/auth/callback/other`)).status).toBe(404)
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
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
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
    expect(searchParams.get("redirect_uri")).toBe("https://example.com/api/auth/callback/acme")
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
          redirect_uri: `${origin}/api/auth/callback/acme`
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
          callbackURL: "https://login.example.com/api/auth/callback/acme",
          authorizationParams: { prompt: "consent", state: "mine", code_challenge_method: "plain" }
        }
      }
    })

    const { searchParams } = new URL(await startOAuthSignin(app.openBrowser()))
    expect(searchParams.get("prompt")).toBe("consent")
    expect(searchParams.getAll("state")).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/)])
    expect(searchParams.getAll("code_challenge_method")).toEqual(["S256"])
    expect(searchParams.has("scope")).toBe(false)

    expect(searchParams.get("redirect_uri")).toBe(
      "https://login.example.com/api/auth/callback/acme"
    )
  })
})

test.each(["a/b", "a b", "%2e", "...", "é", "a?b#c"])(
  "the callback finds a provider named %j",
  async (name) => {
    const { config } = createProviderServer()
    const app = await createApp({ oauth: { [name]: config } })
    const browser = app.openBrowser()

    const result = await browser.sendAction("start_oauth_signin", { provider: name, ...oauthURLs })
    const authorizationURL = result.ok ? result.values.authorizationURL : ""
    expect(await openCallback(browser, app.provider.authorize(authorizationURL))).toBe("ok")
  }
)

test("uses the profile that was checked", async () => {
  const { config } = createProviderServer()

  // Each getter only has its value once.
  const getUser = async (accessToken: string) => {
    const user = await app.provider.config.getUser(accessToken)

    return Object.defineProperties(
      {},
      Object.fromEntries(
        Object.entries(user).map(([name, value]) => {
          let reads = 0
          return [name, { enumerable: true, get: () => (++reads === 1 ? value : undefined) }]
        })
      )
    ) as typeof user
  }

  const app = await createApp({ oauth: { acme: { ...config, getUser } } })
  const browser = app.openBrowser()
  expect(await signInWithOAuth(app, browser)).toBe("ok")
  const [account] = await app.auth.getUserOAuthAccounts(await getUserId(app, browser))
  expect(account).toMatchObject({ providerUserId: "1234", label: "octocat" })
  // The ID is also part of how the tokens are encrypted.
  expect(await app.auth.getOAuthAccessToken(account!.id)).toBe("access-token-1")
})

test("nothing sent to the browser has a token, the client secret or the verifier", async () => {
  const app = await createApp({
    logs: { actionResult: true, requestEmail: true, requestEvent: true }
  })

  const browser = app.openBrowser()

  const result = await browser.sendAction("start_oauth_signin", { provider: "acme", ...oauthURLs })
  const authorizationURL = result.ok ? result.values.authorizationURL : ""
  const { oauthSigninSessionId } = getPageSessionIds(browser)

  expect(result).toEqual({
    ok: true,
    requestId: expect.any(String),
    values: { authorizationURL, oauthSigninSessionId }
  })

  const { headers } = await browser.visit(app.provider.authorize(authorizationURL))
  const [request] = app.provider.tokenRequests
  const secrets = ["access-token", "client-secret", request!.body.code_verifier!]
  const sent = JSON.stringify([result, ...headers, ...headers.getSetCookie(), app.logs])
  secrets.forEach((secret) => expect(sent).not.toContain(secret))

  const events = app.logs.filter(({ type }) => type === "action_event").map(({ event }) => event)

  expect(events).toEqual(["oauth_signin_started", "oauth_signin_completed_with_signup"])
})

test.each([
  ["clientSecret", { clientSecret: undefined }],
  ["tokenEncryptionKey", { tokenEncryptionKey: undefined }],
  ["authorizationParams.audience", { authorizationParams: { audience: undefined } }]
])("nothing is saved or started without %s", async (name, missing) => {
  const app = await createTestApp({ methods: ["oauth"], logs: { requestEvent: true } })
  app.redeployProvider(missing)
  const values = { provider: "acme", ...oauthURLs }
  expect(await app.openBrowser().run("start_oauth_signin", values)).toBe("unexpected_error")
  expect(await app.database.countOperations("oauth_signin")).toBe(0)
  expect(JSON.stringify(app.logs)).toContain(`oauth.acme.${name} is not set`)
  expect(JSON.stringify(app.logs)).not.toContain("oauth_signin_started")
})
