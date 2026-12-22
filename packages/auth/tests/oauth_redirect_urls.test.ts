import { describe, expect, test } from "vitest"
import {
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  expectOk,
  origin,
  signInWithOAuth,
  signUp,
  type TestApp,
  verifyIdentityWithEmailCode
} from "./helpers/app"

const appOrigin = "https://app.example.com"
const redirectURL = "/account?tab=security#passkeys"
const errorURL = "/sign-in?next=/account"

interface Values {
  redirectURL?: string
  errorURL?: string
}

const actions = [
  "start_oauth_signin",
  "start_oauth_account_connection",
  "issue_identity_verification_oauth_authorization_url"
] as const

type Action = (typeof actions)[number]

async function setup(action: Action, browserOrigin = origin) {
  const app = await createTestApp({
    methods: allMethodsWithOAuth,
    rateLimit: false,
    trustedOrigins: [appOrigin]
  })

  const browser = app.openBrowser({
    headers: {
      Origin: browserOrigin,
      "Sec-Fetch-Site": browserOrigin === origin ? "same-origin" : "same-site"
    }
  })

  if (action === "start_oauth_account_connection") {
    await signUp(app, browser)
  } else if (action === "issue_identity_verification_oauth_authorization_url") {
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    await expectOk(browser.run("start_account_deletion"))
  }

  return { app, browser }
}

async function start(app: TestApp, browser: Browser, action: Action, values: Values) {
  const started = await browser.sendAction(action, { provider: "acme", ...values })

  if (!started.ok) {
    throw new Error(`expected the action to succeed, got ${started.errorCode}`)
  }

  if (action !== "start_oauth_account_connection") {
    return (started.values as { authorizationURL: string }).authorizationURL
  }

  await verifyIdentityWithEmailCode(app, browser)
  const issued = await browser.sendAction("issue_oauth_account_connection_authorization_url")

  if (!issued.ok) {
    throw new Error(`expected the action to succeed, got ${issued.errorCode}`)
  }

  return issued.values.authorizationURL
}

const combinations: [string, Values][] = [
  ["neither URL", {}],
  ["undefined URLs", { redirectURL: undefined, errorURL: undefined }],
  ["only redirectURL", { redirectURL }],
  ["only errorURL", { errorURL }],
  ["both URLs", { redirectURL, errorURL }]
]

describe.each(actions)("%s", (action) => {
  describe.each([
    ["the same origin", origin],
    ["a trusted origin", appOrigin]
  ])("from %s", (_, browserOrigin) => {
    test.each(combinations)("comes back with %s", async (_, values) => {
      const { app, browser } = await setup(action, browserOrigin)
      const successURL = browserOrigin + (values.redirectURL ?? "/")

      const getFailureURL = (error: string) =>
        values.errorURL === undefined
          ? `${browserOrigin}/?error=${error}`
          : `${browserOrigin}/sign-in?next=%2Faccount&error=${error}`

      const open = async (callbackURL: string) =>
        (await browser.visit(callbackURL)).headers.get("Location")

      const authorizationURL = await start(app, browser, action, values)

      expect(
        await app.database.query(
          "SELECT redirect_url, error_url FROM verification WHERE redirect_url IS NOT NULL"
        )
      ).toEqual([{ redirect_url: successURL, error_url: browserOrigin + (values.errorURL ?? "/") }])

      expect(await open(app.provider.deny(authorizationURL))).toBe(getFailureURL("access_denied"))

      const withoutCode = new URL(app.provider.authorize(await start(app, browser, action, values)))

      withoutCode.searchParams.delete("code")
      expect(await open(withoutCode.href)).toBe(getFailureURL("unexpected_error"))

      expect(await open(app.provider.authorize(await start(app, browser, action, values)))).toBe(
        successURL
      )
    })
  })

  test("still refuses other sites when the other URL is left out", async () => {
    const { browser } = await setup(action)

    for (const url of ["https://evil.com", "//evil.com", "javascript:alert(1)", "https://"]) {
      const values = { provider: "acme" }

      expect(await browser.run(action, { ...values, redirectURL: url })).toBe(
        "invalid_redirect_url"
      )

      expect(await browser.run(action, { ...values, errorURL: url })).toBe("invalid_error_url")
    }
  })

  test("only replaces a URL that was left out", async () => {
    const { browser } = await setup(action)

    for (const key of ["redirectURL", "errorURL"]) {
      for (const value of [null, 1, true, {}, ["/"]]) {
        await expect(browser.run(action, { provider: "acme", [key]: value })).rejects.toThrow(
          "Unexpected response status code 400"
        )
      }
    }
  })

  test("can't be started from another site", async () => {
    const { app } = await setup(action)

    const browser = app.openBrowser({
      headers: { Origin: "https://evil.com", "Sec-Fetch-Site": "cross-site" }
    })

    await expect(browser.run(action, { provider: "acme" })).rejects.toThrow(
      "Unexpected response status code 403"
    )
  })
})

test("uses https by default behind a proxy", async () => {
  const app = await createTestApp({ methods: allMethodsWithOAuth })

  const browser = app.openBrowser({
    baseURL: "http://example.com",
    headers: { Origin: origin, "X-Forwarded-Proto": "https" }
  })

  const authorizationURL = await start(app, browser, "start_oauth_signin", {})
  const response = await browser.visit(app.provider.authorize(authorizationURL))
  expect(response.headers.get("Location")).toBe(`${origin}/`)
})
