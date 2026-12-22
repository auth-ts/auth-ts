import { describe, expect, test, vi } from "vitest"
import type { OAuthProvider, OAuthUser, SignupInfo } from "../src/index"
import {
  allMethodsWithOAuth,
  type Browser,
  connectOAuthAccount,
  createTestApp,
  expectOk,
  getUserId,
  openCallback,
  password,
  signInWithOAuth,
  signUp,
  startOAuthSignin,
  type TestApp,
  type TestAppOptions,
  verifyIdentityWithEmailCode,
  verifyIdentityWithOAuth
} from "./helpers/app"
import { createDrizzlePostgresDatabase, createSQLiteDatabase } from "./helpers/databases"
import { createProviderServer } from "./helpers/provider"

const emailAddress = "user@example.com"
const { config } = createProviderServer()

const oauth: Record<string, OAuthProvider> = {
  acme: { ...config, disableImplicitLinking: true },
  other: config,
  explicit: { ...config, disableImplicitLinking: false }
}

async function createApp(options: TestAppOptions = {}): Promise<TestApp> {
  return await createTestApp({
    methods: allMethodsWithOAuth,
    rateLimit: false,
    oauth,
    ...options
  })
}

async function signInWith(
  app: TestApp,
  browser: Browser,
  provider: string,
  user?: Partial<OAuthUser>
) {
  const authorizationURL = await startOAuthSignin(browser, provider)
  return await openCallback(browser, app.provider.authorize(authorizationURL, user))
}

async function readAccounts(app: TestApp) {
  return {
    users: await app.database.query("SELECT * FROM user"),
    oauthAccounts: await app.database.query("SELECT * FROM oauth_account"),
    authSessions: await app.database.query("SELECT * FROM auth_session")
  }
}

describe.each([
  ["SQLite", createSQLiteDatabase],
  ["Postgres", createDrizzlePostgresDatabase]
])("on %s", (_, createDatabase) => {
  test("refuses a new provider account whose email address has an account", async () => {
    const app = await createApp({ createDatabase })
    const userId = await signUp(app, app.openBrowser())
    expect(await signInWith(app, app.openBrowser(), "other")).toBe("ok")
    const before = await readAccounts(app)
    const emailCount = app.emails.length

    for (const emailAddressVerified of [true, false]) {
      const browser = app.openBrowser()
      const user = { name: "Ada", image: "https://acme.test/1.png", emailAddressVerified }
      expect(await signInWithOAuth(app, browser, user)).toBe("email_address_already_used")
      expect(browser.cookies.size).toBe(0)
    }

    expect(await readAccounts(app)).toEqual(before)
    expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(1)
    expect(await app.database.count("oauth_signin_session")).toBe(0)
    expect(app.emails).toHaveLength(emailCount)
    expect(app.logs).toEqual([])
    await app.database.close()
  })

  test("lets the user sign in and connect it themselves", async () => {
    const app = await createApp({ createDatabase })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const newBrowser = app.openBrowser()
    expect(await signInWithOAuth(app, newBrowser)).toBe("email_address_already_used")
    await expectOk(newBrowser.run("sign_in", { emailAddress, password }))
    expect(await connectOAuthAccount(app, newBrowser)).toBe("ok")

    expect(await signInWithOAuth(app, browser)).toBe("ok")
    expect(await getUserId(app, browser)).toBe(userId)
    expect(await app.database.count("user")).toBe(1)
    await app.database.close()
  })
})

test("each provider has its own setting, and connects by default", async () => {
  for (const [provider, result] of [
    ["acme", "email_address_already_used"],
    ["other", "ok"],
    ["explicit", "ok"]
  ] as const) {
    const app = await createApp()
    const userId = await signUp(app, app.openBrowser())
    expect(await signInWith(app, app.openBrowser(), provider)).toBe(result)
    expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(result === "ok" ? 1 : 0)
  }
})

test("false doesn't connect an unverified email address", async () => {
  const app = await createApp()
  const userId = await signUp(app, app.openBrowser())

  expect(
    await signInWith(app, app.openBrowser(), "explicit", { emailAddressVerified: false })
  ).toBe("email_address_already_used")

  expect(await app.auth.getUserOAuthAccounts(userId)).toEqual([])
})

test("a new email address, or none, still signs up", async () => {
  const app = await createApp()
  await signUp(app, app.openBrowser(), { emailAddress: "other@example.com" })

  const users: [Partial<OAuthUser>, string | null][] = [
    [{ id: "1" }, emailAddress],
    [{ id: "2", emailAddress: null, emailAddressVerified: false }, null],
    [{ id: "3", emailAddress: "new@example.com", emailAddressVerified: false }, null]
  ]

  for (const [user, storedEmailAddress] of users) {
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser, user)).toBe("ok")
    const userId = await getUserId(app, browser)
    expect((await app.auth.getUser(userId)).emailAddress).toBe(storedEmailAddress)
  }

  expect(await app.database.count("user")).toBe(4)
})

test("who can sign up is a separate decision", async () => {
  const allowSignup = vi.fn<(info: SignupInfo) => boolean>(
    ({ emailAddress }) => emailAddress === "new@example.com"
  )

  const app = await createApp({ allowSignup })
  allowSignup.mockReturnValueOnce(true).mockReturnValueOnce(true)
  const userId = await signUp(app, app.openBrowser())
  allowSignup.mockClear()

  expect(await signInWithOAuth(app, app.openBrowser())).toBe("email_address_already_used")
  expect(await signInWith(app, app.openBrowser(), "other")).toBe("ok")
  expect(allowSignup).not.toHaveBeenCalled()

  const refused = { id: "1", emailAddress: "refused@example.com" }
  expect(await signInWithOAuth(app, app.openBrowser(), refused)).toBe("signup_not_allowed")
  const allowed = { id: "2", emailAddress: "new@example.com" }
  expect(await signInWithOAuth(app, app.openBrowser(), allowed)).toBe("ok")
  expect(await app.auth.getUserOAuthAccounts(userId)).toMatchObject([{ provider: "other" }])
  expect(await app.database.count("user")).toBe(2)
})

test("a connected account can sign in, confirm it's them and be disconnected", async () => {
  const app = await createApp()
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  expect(await connectOAuthAccount(app, browser)).toBe("ok")
  expect(await connectOAuthAccount(app, browser, { id: "5678", label: "hubot" })).toBe("ok")

  const phone = app.openBrowser()
  expect(await signInWithOAuth(app, phone, { label: "renamed" })).toBe("ok")
  expect(await getUserId(app, phone)).toBe(userId)
  await expectOk(phone.run("start_passkey_registration"))
  expect(await verifyIdentityWithOAuth(app, phone, { label: "renamed" })).toBe("ok")

  const oauthAccounts = await app.auth.getUserOAuthAccounts(userId)
  expect(oauthAccounts.map(({ label }) => label).sort()).toEqual(["hubot", "renamed"])
  const oauthAccountId = oauthAccounts.find(({ label }) => label === "renamed")!.id
  await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
  await verifyIdentityWithEmailCode(app, browser)
  await expectOk(browser.run("confirm_oauth_account_disconnection"))
  expect(await signInWithOAuth(app, app.openBrowser())).toBe("email_address_already_used")
  expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(1)
})

test("works when OAuth is the only way to sign in", async () => {
  const app = await createApp({ methods: ["oauth"], emailAddress: false, notices: false })
  const browser = app.openBrowser()
  expect(await signInWith(app, browser, "other")).toBe("ok")
  expect(await signInWithOAuth(app, app.openBrowser())).toBe("email_address_already_used")
  expect(await signInWith(app, browser, "other")).toBe("ok")
  expect(await app.database.count("user")).toBe(1)
})

test("a provider that is turned off stays off", async () => {
  const app = await createApp({ oauth: { ...oauth, acme: { ...oauth.acme!, enabled: false } } })
  await expect(startOAuthSignin(app.openBrowser())).rejects.toThrow()
})
