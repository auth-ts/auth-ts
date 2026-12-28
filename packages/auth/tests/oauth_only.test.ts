import { describe, expect, test } from "vitest"
import type { OAuthProvider } from "../src/index"
import {
  allMethodsWithOAuth,
  type Browser,
  createPasskeyRegistrationCredential,
  createTestApp,
  expectOk,
  getUserId,
  oauthURLs,
  openCallback,
  registerPasskey,
  signIdentityVerification,
  signInWithOAuth,
  signUp,
  type TestApp,
  type TestAppOptions,
  verifyIdentityWithOAuth
} from "./helpers/app"
import {
  createDrizzlePostgresDatabase,
  createDrizzleStablePostgresDatabase,
  createSQLiteDatabase
} from "./helpers/databases"
import { createPasskey, type TestPasskey } from "./helpers/passkey"
import { createProviderServer } from "./helpers/provider"

const { config } = createProviderServer()

const oauth: Record<string, OAuthProvider> = { acme: config, other: config }

async function createApp(options: TestAppOptions = {}): Promise<TestApp> {
  return await createTestApp({
    methods: ["passkey", "oauth"],
    emailAddress: false,
    notices: false,
    rateLimit: false,
    oauth,
    ...options
  })
}

async function addPasskey(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey = createPasskey()
): Promise<string> {
  await expectOk(browser.run("start_passkey_registration"))
  expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")

  await expectOk(
    browser.run(
      "set_passkey_registration_passkey_webauthn_credential",
      await createPasskeyRegistrationCredential(app, browser, passkey)
    )
  )

  await expectOk(browser.run("set_passkey_registration_passkey_name", { passkeyName: "Laptop" }))
  const passkeys = await app.auth.getUserPasskeys(await getUserId(app, browser))
  return passkeys.at(-1)!.id
}

async function connect(
  app: TestApp,
  browser: Browser,
  provider: string,
  id: string
): Promise<string> {
  await expectOk(browser.run("start_oauth_account_connection", { provider, ...oauthURLs }))
  expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
  const result = await browser.sendAction("issue_oauth_account_connection_authorization_url")
  const authorizationURL = result.ok ? result.values.authorizationURL : ""
  expect(await openCallback(browser, app.provider.authorize(authorizationURL, { id }))).toBe("ok")
  const accounts = await app.auth.getUserOAuthAccounts(await getUserId(app, browser))
  return accounts.find(({ providerUserId }) => providerUserId === id)!.id
}

async function getFirstAccountId(app: TestApp, browser: Browser): Promise<string> {
  const accounts = await app.auth.getUserOAuthAccounts(await getUserId(app, browser))
  return accounts.find(({ providerUserId }) => providerUserId === "1234")!.id
}

describe("an app that sends no emails", () => {
  test("creates an account, signs in and deletes it", async () => {
    const app = await createApp({ methods: ["oauth"] })
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    const userId = await getUserId(app, browser)
    expect((await app.auth.getUser(userId)).emailAddress).toBe("user@example.com")

    const phone = app.openBrowser()
    expect(await signInWithOAuth(app, phone)).toBe("ok")
    expect(await getUserId(app, phone)).toBe(userId)

    await expectOk(browser.run("start_account_deletion"))
    expect(await browser.run("confirm_account_deletion")).toBe("identity_not_verified")
    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    await expectOk(browser.run("confirm_account_deletion"))
    expect(await app.database.count("user")).toBe(0)
    expect(await app.database.count("oauth_account")).toBe(0)
    await app.auth.cleanDatabase()
    expect(app.emails).toEqual([])
    expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])
  })

  test("still connects accounts that have the same verified email address", async () => {
    const app = await createApp({ methods: ["oauth"] })
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    expect(await signInWithOAuth(app, app.openBrowser(), { id: "2" })).toBe("ok")
    expect(await app.auth.getUserOAuthAccounts(await getUserId(app, browser))).toHaveLength(2)
  })

  test("signs in with a passkey", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const passkey = createPasskey()
    expect(await signInWithOAuth(app, browser, { emailAddress: null })).toBe("ok")
    await addPasskey(app, browser, passkey)
    const { id, challenge } = await app.auth.createPasskeySigninAttempt()
    const phone = app.openBrowser()

    await expectOk(
      phone.run("verify_passkey_signin_webauthn_signature", {
        passkeySigninAttemptId: id,
        ...passkey.sign(challenge)
      })
    )

    expect(await getUserId(app, phone)).toBe(await getUserId(app, browser))
    await expectOk(phone.run("start_account_deletion"))

    await expectOk(
      phone.run(
        "verify_identity_verification_passkey_webauthn_signature",
        await signIdentityVerification(app, phone, passkey)
      )
    )

    await expectOk(phone.run("confirm_account_deletion"))
  })

  test("sends no passkey notices, even when they are configured", async () => {
    const app = await createApp({ notices: true })
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    const passkeyId = await addPasskey(app, browser)
    await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    await expectOk(browser.run("confirm_passkey_deletion"))
    expect(app.emails).toEqual([])
  })

  test("signs out everywhere", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("sign_out_all_devices"))
    expect(await app.database.count("session")).toBe(0)
  })

  test("refuses the actions that need emails", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")

    for (const action of [
      () => browser.run("start_signup", { emailAddress: "user@example.com" }),
      () => browser.run("set_signup_passkey_name", { passkeyName: "Laptop" }),
      () => browser.run("start_email_address_update"),
      () => browser.run("issue_identity_verification_email_code")
    ]) {
      await expect(action()).rejects.toThrow("Unexpected response status code 400")
    }
  })
})

test("an app without passwords, passkeys and codes has no sign-up by email", async () => {
  const app = await createApp({ methods: ["oauth"], emailAddress: true })
  const browser = app.openBrowser()

  await expect(browser.run("start_signup", { emailAddress: "user@example.com" })).rejects.toThrow(
    "Unexpected response status code 400"
  )

  expect(await signInWithOAuth(app, browser, { emailAddress: null })).toBe("ok")
  await expectOk(browser.run("start_email_address_update"))
  expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")

  await expectOk(
    browser.run("set_email_address_update_new_email_address", {
      newEmailAddress: "user@example.com"
    })
  )

  await expectOk(
    browser.run("verify_email_address_update_new_email_address_verification_code", {
      verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
    })
  )

  const { emailAddress } = await app.auth.getUser(await getUserId(app, browser))
  expect(emailAddress).toBe("user@example.com")
})

describe("a user without an email address", () => {
  const createEmailApp = () =>
    createApp({ methods: allMethodsWithOAuth, emailAddress: true, notices: true })

  test("gets no notices", async () => {
    const app = await createEmailApp()
    const browser = app.openBrowser()
    const passkey = createPasskey()
    const user = { emailAddress: null }
    expect(await signInWithOAuth(app, browser, user)).toBe("ok")
    expect(await signInWithOAuth(app, browser, user)).toBe("ok")
    const passkeyId = await addPasskey(app, browser, passkey)
    const { id, challenge } = await app.auth.createPasskeySigninAttempt()

    await expectOk(
      app.openBrowser().run("verify_passkey_signin_webauthn_signature", {
        passkeySigninAttemptId: id,
        ...passkey.sign(challenge)
      })
    )

    await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    await expectOk(browser.run("confirm_passkey_deletion"))
    const oauthAccountId = await connect(app, browser, "other", "2")
    await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    await expectOk(browser.run("confirm_oauth_account_disconnection"))
    expect(app.emails).toEqual([])
    expect(app.logs).toEqual([])
  })

  test("can't confirm it's them by email", async () => {
    const app = await createEmailApp()
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser, { emailAddress: null })).toBe("ok")
    await expectOk(browser.run("start_account_deletion"))

    expect(await browser.run("issue_identity_verification_email_code")).toBe(
      "email_address_not_set"
    )

    const { identityVerificationSession } =
      await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

    expect(identityVerificationSession).not.toHaveProperty("emailCodeSent")
    expect(app.emails).toEqual([])
  })

  test("can add one, which has to be free", async () => {
    const app = await createEmailApp()
    await signUp(app, app.openBrowser())
    app.emails.length = 0
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser, { emailAddress: null })).toBe("ok")
    const userId = await getUserId(app, browser)
    await expectOk(browser.run("start_email_address_update"))
    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")

    const set = (newEmailAddress: string) =>
      browser.run("set_email_address_update_new_email_address", { newEmailAddress })

    expect(await set("user@example.com")).toBe("email_address_already_used")
    await expectOk(set("new@example.com"))
    expect((await app.auth.getUser(userId)).emailAddress).toBeNull()

    await expectOk(
      browser.run("verify_email_address_update_new_email_address_verification_code", {
        verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
      })
    )

    expect(await getUserId(app, browser)).toBe(userId)
    expect((await app.auth.getUser(userId)).emailAddress).toBe("new@example.com")
    expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(1)

    expect(app.emails.map(({ type }) => type)).toEqual([
      "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail"
    ])

    await expectOk(
      app.openBrowser().run("start_email_code_signin", { emailAddress: "new@example.com" })
    )
  })
})

describe("the last way to sign in can't be removed", () => {
  test("an account that is the only one", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    const oauthAccountId = await getFirstAccountId(app, browser)

    expect(await browser.run("start_oauth_account_disconnection", { oauthAccountId })).toBe(
      "last_signin_method"
    )

    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
  })

  test("one of two accounts, or an account and a passkey", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    const oauthAccountId = await connect(app, browser, "other", "2")
    await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    await expectOk(browser.run("confirm_oauth_account_disconnection"))

    const passkey = createPasskey()
    const passkeyId = await addPasskey(app, browser, passkey)

    await expectOk(
      browser.run("start_oauth_account_disconnection", {
        oauthAccountId: await getFirstAccountId(app, browser)
      })
    )

    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    await expectOk(browser.run("confirm_oauth_account_disconnection"))

    expect(await browser.run("start_passkey_deletion", { passkeyId })).toBe("last_signin_method")
  })

  test("providers and passkeys that are turned off don't count", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    await connect(app, browser, "other", "2")
    await addPasskey(app, browser)

    const laterApp = await createApp({
      methods: ["oauth"],
      disabledMethods: ["passkey"],
      oauth: { acme: config, other: { ...config, enabled: false } },
      createDatabase: async () => app.database
    })

    const laterBrowser = laterApp.openBrowser()
    browser.cookies.forEach((value, name) => laterBrowser.cookies.set(name, value))

    expect(
      await laterBrowser.run("start_oauth_account_disconnection", {
        oauthAccountId: await getFirstAccountId(app, browser)
      })
    ).toBe("last_signin_method")
  })

  test("a passkey, when the only connected provider is turned off before it's confirmed", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    const userId = await getUserId(app, browser)
    const passkeyId = await addPasskey(app, browser)
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")

    const laterApp = await createApp({
      oauth: { acme: { ...config, enabled: false }, other: config },
      createDatabase: async () => app.database
    })

    const laterBrowser = laterApp.openBrowser()
    browser.cookies.forEach((value, name) => laterBrowser.cookies.set(name, value))
    const cookies = new Map(laterBrowser.cookies)

    expect([...cookies.keys()].sort()).toEqual([
      "__Host-account_deletion_session_token",
      "__Host-passkey_deletion_session_token",
      "__Host-session_token"
    ])

    expect(await laterBrowser.run("confirm_passkey_deletion")).toBe("last_signin_method")
    cookies.delete("__Host-passkey_deletion_session_token")
    expect(laterBrowser.cookies).toEqual(cookies)

    expect(await laterApp.auth.getUserPasskeys(userId)).toMatchObject([{ id: passkeyId }])
    expect(await getUserId(laterApp, laterBrowser)).toBe(userId)
  })

  test.each([
    ["password", "ok"],
    ["signinCode", "ok"],
    ["passkey", "last_signin_method"]
  ] as const)("an email address only counts with %s", async (method, result) => {
    const app = await createApp({ methods: [method, "oauth"], emailAddress: true })
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")

    expect(
      await browser.run("start_oauth_account_disconnection", {
        oauthAccountId: await getFirstAccountId(app, browser)
      })
    ).toBe(result)

    const otherBrowser = app.openBrowser()
    expect(await signInWithOAuth(app, otherBrowser, { id: "2", emailAddress: null })).toBe("ok")
    const [account] = await app.auth.getUserOAuthAccounts(await getUserId(app, otherBrowser))

    expect(
      await otherBrowser.run("start_oauth_account_disconnection", { oauthAccountId: account!.id })
    ).toBe("last_signin_method")
  })

  test.each([
    ["SQLite", createSQLiteDatabase],
    ["Postgres", createDrizzlePostgresDatabase]
  ])("two removals at once, on %s", async (_, createDatabase) => {
    const app = await createApp({ createDatabase })
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    const passkeyId = await addPasskey(app, browser)
    const oauthAccountId = await getFirstAccountId(app, browser)
    const phone = app.openBrowser()
    expect(await signInWithOAuth(app, phone)).toBe("ok")
    await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    await expectOk(phone.run("start_passkey_deletion", { passkeyId }))
    expect(await verifyIdentityWithOAuth(app, phone)).toBe("ok")

    const results = await Promise.all([
      browser.run("confirm_oauth_account_disconnection"),
      phone.run("confirm_passkey_deletion")
    ])

    // The first one also ends the other removal.
    expect(results.sort()).toEqual(["conflict", "ok"])
    const userId = await getUserId(app, browser)

    const left =
      (await app.auth.getUserPasskeyCount(userId)) +
      (await app.auth.getUserOAuthAccounts(userId)).length

    expect(left).toBe(1)

    // Neither can be used again.
    expect(await browser.run("cancel_oauth_account_disconnection")).toBe(
      "invalid_oauth_account_disconnection_session_token"
    )

    expect(await phone.run("cancel_passkey_deletion")).toBe(
      "invalid_passkey_deletion_session_token"
    )

    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
    expect([...phone.cookies.keys()]).toEqual(["__Host-session_token"])
    expect(app.logs).toEqual([])
    await app.database.close()
  })

  test.each([
    ["Drizzle 1.0", "40001", createDrizzlePostgresDatabase],
    ["Drizzle 0.45", "40001", createDrizzleStablePostgresDatabase],
    ["Drizzle 1.0", "40P01", createDrizzlePostgresDatabase],
    ["Drizzle 0.45", "40P01", createDrizzleStablePostgresDatabase]
  ])(
    "tries again when Postgres undoes a removal, with %s and %s",
    async (_, code, createDatabase) => {
      const app = await createApp({ createDatabase })
      const browser = app.openBrowser()
      expect(await signInWithOAuth(app, browser)).toBe("ok")
      const oauthAccountId = await connect(app, browser, "other", "2")
      await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
      expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")

      // The sequence keeps its value after a rollback, so only the first two tries fail.
      for (const statement of [
        "CREATE SEQUENCE tries",
        `CREATE FUNCTION fail() RETURNS trigger AS $$ BEGIN
        IF nextval('tries') < 3 THEN RAISE EXCEPTION 'conflict' USING ERRCODE = '${code}'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`,
        "CREATE TRIGGER fail BEFORE UPDATE ON user FOR EACH ROW EXECUTE FUNCTION fail()"
      ]) {
        await app.database.query(statement)
      }

      await expectOk(browser.run("confirm_oauth_account_disconnection"))

      expect(await app.database.query("SELECT last_value FROM tries")).toEqual([
        { last_value: "3" }
      ])

      expect(app.logs).toEqual([])
      await app.database.close()
    }
  )

  test("a passkey can go when the user has an email address", async () => {
    const app = await createTestApp({ methods: ["password", "passkey"], rateLimit: false })
    const browser = app.openBrowser()
    await signUp(app, browser)
    const passkeyId = await registerPasskey(app, browser)
    await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
  })
})
