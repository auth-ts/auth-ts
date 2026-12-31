import { beforeEach, describe, expect, test } from "vitest"
import { type AuthMethod, sessionTokenCookieNames } from "../src/action_definitions"
import { type Dialect, renameColumn, renameTable } from "../src/database_names"
import { InvalidSessionTokenError, ItemNotFoundError, type TwoFactorMethod } from "../src/index"
import { generateDrizzleSchema, generateSQL, type SchemaOptions } from "../src/schema"
import { toNamedId } from "./helpers/named_ids"
import {
  advanceTime,
  type Browser,
  createSignupPasskeyCredential,
  createTestApp,
  day,
  expectOk,
  getSessionId,
  getUserId,
  minute,
  newPassword,
  password,
  signInWithOAuth,
  signUp as signUpWithPassword,
  type TestApp,
  type TestAppOptions,
  verifyIdentityWithEmailCode,
  verifyIdentityWithOAuth,
  verifyIdentityWithPasskey,
  verifyIdentityWithPhoneCode,
  verifySignupEmailAddress,
  verifySignupPhoneNumber,
  signInWithPasskey
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase
} from "./helpers/databases"
import { createPasskey, type TestPasskey } from "./helpers/passkey"
import { createProviderServer } from "./helpers/provider"
import { verifySecondStep, verifyTwoFactorRegistration } from "./helpers/two_factor"

interface Configuration {
  methods: AuthMethod[]
  emailAddress: boolean
  phoneNumber: boolean
  twoFactor?: { methods: TwoFactorMethod[] }
  allowPasskeyOnly?: boolean
  username?: boolean
  clientIPCountryHeader?: string
  columns: { email_address: boolean; passkey_verification_challenge: boolean; ip_country: boolean }
}

const email = { emailAddress: true, phoneNumber: false }
const phone = { emailAddress: false, phoneNumber: true }
const none = { email_address: false, passkey_verification_challenge: false, ip_country: false }
const onlyEmail = { ...none, email_address: true }
const totp = { methods: ["totp" as const] }

const configurations: Record<string, Configuration> = {
  "email and password": { ...email, methods: ["password"], columns: onlyEmail },
  "phone and password": { ...phone, methods: ["password"], columns: none },
  "phone codes": { ...phone, methods: ["signinCode"], columns: none },
  "email codes": { ...email, methods: ["signinCode"], columns: onlyEmail },
  OAuth: { emailAddress: false, phoneNumber: false, methods: ["oauth"], columns: onlyEmail },
  "phone codes and OAuth": { ...phone, methods: ["signinCode", "oauth"], columns: onlyEmail },
  "email and passkeys": {
    ...email,
    methods: ["signinCode", "passkey"],
    columns: { ...onlyEmail, passkey_verification_challenge: true }
  },
  "phone and passkeys": {
    ...phone,
    methods: ["signinCode", "passkey"],
    columns: { ...none, passkey_verification_challenge: true }
  },
  "email, password and TOTP": {
    ...email,
    methods: ["password"],
    twoFactor: totp,
    columns: onlyEmail
  },
  "phone, password and TOTP": { ...phone, methods: ["password"], twoFactor: totp, columns: none },
  "phone and password with a country header": {
    ...phone,
    methods: ["password"],
    clientIPCountryHeader: "CF-IPCountry",
    columns: { ...none, ip_country: true }
  },
  everything: {
    emailAddress: true,
    phoneNumber: true,
    methods: ["password", "passkey", "signinCode", "oauth"],
    twoFactor: { methods: ["email_code", "phone_code", "totp"] },
    allowPasskeyOnly: true,
    username: true,
    clientIPCountryHeader: "CF-IPCountry",
    columns: { email_address: true, passkey_verification_challenge: true, ip_country: true }
  }
}

const names = [
  { plural: false, camelCase: false },
  { plural: false, camelCase: true },
  { plural: true, camelCase: false },
  { plural: true, camelCase: true }
]

function createSchemaOptions(
  { methods, twoFactor, ...configuration }: Configuration,
  dialect: Dialect
): SchemaOptions {
  return {
    dialect,
    authMethods: {
      password: methods.includes("password"),
      passkey: methods.includes("passkey"),
      signinCode: methods.includes("signinCode"),
      oauth: methods.includes("oauth")
    },
    passkeyOnly: configuration.allowPasskeyOnly === true,
    twoFactor: twoFactor !== undefined,
    twoFactorTOTP: twoFactor?.methods.includes("totp") === true,
    emailAddress: configuration.emailAddress,
    phoneNumber: configuration.phoneNumber,
    username: configuration.username === true,
    ipCountry: configuration.clientIPCountryHeader !== undefined,
    rateLimitsInDatabase: true
  }
}

describe.each(Object.entries(configurations))("%s", (_, configuration) => {
  const { columns } = configuration

  describe.each<Dialect>(["sqlite", "postgresql"])("in the %s schema", (dialect) => {
    test.each(names)("plural: $plural, camelCase: $camelCase", (options) => {
      const schemaOptions = { ...createSchemaOptions(configuration, dialect), ...options }
      const sql = generateSQL(schemaOptions).replaceAll('"', "")
      const drizzle = generateDrizzleSchema(schemaOptions)

      const getSQLTable = (table: string) =>
        new RegExp(`CREATE TABLE ${renameTable(table, options)} \\(\\n([^;]*?)\\n\\)`).exec(
          sql
        )![1]!

      const getDrizzleTable = (table: string) =>
        new RegExp(`Table\\("${renameTable(table, options)}", \\{\\n([^]*?)\\n\\}`).exec(
          drizzle
        )![1]!

      for (const [table, column, needed] of [
        ["user", "name", true],
        ["user", "picture", true],
        ["user", "image", false],
        ["user", "created_at", true],
        ["user", "updated_at", true],
        ["user", "email_address", columns.email_address],
        ["session", "ip_address", true],
        ["session", "user_agent", true],
        ["session", "updated_at", true],
        ["session", "ip_country", columns.ip_country],
        ["verification", "passkey_verification_challenge", columns.passkey_verification_challenge]
      ] as const) {
        const name = renameColumn(column, options)
        expect(new RegExp(`^ +${name} `, "m").test(getSQLTable(table)), column).toBe(needed)
        expect(getDrizzleTable(table).includes(`("${name}"`), column).toBe(needed)
      }

      const emailAddress = renameColumn("email_address", options)

      if (columns.email_address) {
        expect(sql).toContain(
          `CREATE UNIQUE INDEX ${renameColumn(`${renameTable("user", { ...options, camelCase: false })}_email_address_index`, options)} ON ${renameTable("user", options)}(${emailAddress});`
        )
      }
    })
  })
})

test("everything takes 79 columns", () => {
  const sql = generateSQL(createSchemaOptions(configurations.everything!, "sqlite"))
  const tables = [...sql.matchAll(/CREATE TABLE "?\w+"? \(\n([^;]*?)\n\)/g)]
  expect(tables).toHaveLength(8)
  expect(tables.flatMap(([, body]) => body!.split("\n"))).toHaveLength(79)
})

const databases = [
  ["SQLite", createSQLiteDatabase, undefined],
  ["D1", createDrizzleD1Database, { plural: true, camelCase: true }],
  ["Postgres", createDrizzlePostgresDatabase, undefined]
] as const

describe.each(databases)("on %s", (_, createDatabase, names) => {
  describe.each(Object.entries(configurations))("%s", (_, configuration) => {
    const { columns: _columns, ...options } = configuration
    const { methods, clientIPCountryHeader } = configuration
    const headers = { "CF-IPCountry": "US", "User-Agent": "Test browser" }
    const ipCountry = clientIPCountryHeader === undefined ? null : "US"
    let app: TestApp

    beforeEach(async () => {
      app = await createTestApp({
        ...options,
        createDatabase,
        names,
        rateLimit: false,
        session: { accountSwitching: true }
      })

      return async () => {
        expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])
        await app.database.close()
      }
    })

    const getIdentifier = (account: number) =>
      configuration.emailAddress
        ? { emailAddress: `user${account}@example.com` }
        : { phoneNumber: `+1415555012${account}` }

    async function signUp(browser: Browser, account: number, passkey?: TestPasskey) {
      const { emailAddress, phoneNumber } = getIdentifier(account)

      if (!configuration.emailAddress && !configuration.phoneNumber) {
        const user = {
          id: String(account),
          emailAddress: `oauth${account}@example.com`,
          name: "Davey"
        }

        await expectOk(signInWithOAuth(app, browser, { ...user, emailAddressVerified: true }))
        return
      }

      await (emailAddress === undefined
        ? verifySignupPhoneNumber(app, browser, phoneNumber!)
        : verifySignupEmailAddress(app, browser, emailAddress))

      if (passkey !== undefined) {
        await expectOk(
          browser.run(
            "set_signup_passkey_webauthn_credential",
            await createSignupPasskeyCredential(app, browser, passkey)
          )
        )

        await expectOk(browser.run("set_signup_passkey_name", { passkeyName: "Laptop" }))
      } else if (methods.includes("password")) {
        await expectOk(browser.run("set_signup_password", { password }))
      } else {
        await expectOk(browser.run("complete_code_signup"))
      }
    }

    async function verifyIdentity(browser: Browser): Promise<void> {
      if (configuration.emailAddress) {
        await verifyIdentityWithEmailCode(app, browser)
      } else if (configuration.phoneNumber) {
        await verifyIdentityWithPhoneCode(app, browser)
      } else {
        await expectOk(verifyIdentityWithOAuth(app, browser, { id: "1" }))
      }
    }

    test("signs up, switches accounts and extends a session", async () => {
      const browser = app.openBrowser({ headers })
      await signUp(browser, 1)
      const userId = await getUserId(app, browser)
      const sessionId = getSessionId(browser)

      const emailAddress = configuration.emailAddress
        ? "user1@example.com"
        : configuration.phoneNumber
          ? null
          : "oauth1@example.com"

      const phoneNumber = configuration.phoneNumber && emailAddress === null ? "+14155550121" : null

      expect(await app.auth.getUser(userId)).toMatchObject({
        emailAddress,
        phoneNumber,
        name: emailAddress === "oauth1@example.com" ? "Davey" : null
      })

      await signUp(browser, 2)

      expect(await app.auth.getDeviceSessions(browser.openPage())).toEqual([
        expect.objectContaining({ current: true }),
        expect.objectContaining({ id: sessionId, emailAddress, phoneNumber, current: false })
      ])

      await expectOk(browser.run("switch_account", { sessionId }))
      expect(await getUserId(app, browser)).toBe(userId)

      const getDetails = async () =>
        (await app.auth.getUserSessions(userId)).map(({ ipCountry, userAgent }) => ({
          ipCountry,
          userAgent
        }))

      expect(await getDetails()).toEqual([{ ipCountry, userAgent: "Test browser" }])

      advanceTime(2 * day)
      const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
      expect(session).toMatchObject({ ipCountry, userAgent: "Test browser" })
      expect(session.updatedAt.getTime()).toBeGreaterThan(session.createdAt.getTime())
      expect(await getDetails()).toEqual([{ ipCountry, userAgent: "Test browser" }])
    })

    test("signs in again every way it can", async () => {
      const passkey = methods.includes("passkey") ? createPasskey() : undefined
      await signUp(app.openBrowser({ headers }), 1, passkey)
      const { emailAddress, phoneNumber } = getIdentifier(1)
      const browsers: Browser[] = []

      const openBrowser = () => {
        advanceTime(minute)
        const browser = app.openBrowser({ headers })
        browsers.push(browser)
        return browser
      }

      if (methods.includes("oauth") && !configuration.emailAddress && !configuration.phoneNumber) {
        await expectOk(signInWithOAuth(app, openBrowser(), { id: "1" }))
      }

      if (methods.includes("signinCode") && emailAddress !== undefined) {
        const browser = openBrowser()
        await expectOk(browser.run("start_email_code_signin", { emailAddress }))

        await expectOk(
          browser.run("verify_email_code_signin_email_code", {
            emailCode: app.lastCode("sendSigninEmailCode")
          })
        )
      }

      if (methods.includes("signinCode") && phoneNumber !== undefined) {
        const browser = openBrowser()
        await expectOk(browser.run("start_phone_code_signin", { phoneNumber }))

        await expectOk(
          browser.run("verify_phone_code_signin_phone_code", {
            phoneCode: app.lastCode("sendSigninPhoneCode")
          })
        )
      }

      if (passkey !== undefined) {
        await expectOk(signInWithPasskey(app, openBrowser(), passkey))
      }

      if (methods.includes("password") && passkey === undefined) {
        const identifier =
          emailAddress === undefined ? { phoneNumber: phoneNumber! } : { emailAddress }

        await expectOk(openBrowser().run("sign_in", { ...identifier, password }))
        const browser = openBrowser()
        await expectOk(browser.run("start_password_reset", identifier))

        const { passwordResetSession } = await app.auth.validateRequestPasswordResetToken(
          browser.openPage()
        )

        const userEmailAddress = app.auth.getPasswordResetUserEmailAddress(passwordResetSession.id)

        if (emailAddress === undefined) {
          await expect(userEmailAddress).rejects.toThrow(ItemNotFoundError)

          await expectOk(
            browser.run("verify_password_reset_phone_code", {
              phoneCode: app.lastCode("sendPasswordResetPhoneCode")
            })
          )
        } else {
          expect(await userEmailAddress).toBe(emailAddress)

          await expectOk(
            browser.run("verify_password_reset_email_code", {
              emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
            })
          )
        }

        await expectOk(browser.run("set_password_reset_new_password", { newPassword }))
      }

      for (const browser of browsers) {
        const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
        expect(session.ipCountry).toBe(ipCountry)
      }
    })

    test("every server function works without the tables of other features", async () => {
      const browser = app.openBrowser({ headers })
      await signUp(browser, 1)
      const userId = await getUserId(app, browser)
      const { auth } = app

      expect(await auth.getUserPasskeys(userId)).toEqual([])
      expect(await auth.getUserPasskeyCount(userId)).toBe(0)
      expect(await auth.getUserRecoveryCodeCount(userId)).toBe(0)
      expect(await auth.getUserTwoFactorMethods(userId)).toEqual([])

      expect(await auth.getUserOAuthAccounts(userId)).toHaveLength(
        configuration.emailAddress || configuration.phoneNumber ? 0 : 1
      )

      for (const name of [
        "getPasskey",
        "getOAuthAccount",
        "getOAuthAccessToken",
        "getOAuthUser",
        "getEmailCodeSigninSessionUserEmailAddress",
        "getIdentityVerificationSessionUserEmailAddress",
        "getPasswordResetUserEmailAddress",
        "getPhoneCodeSigninSessionUserPhoneNumber",
        "getIdentityVerificationSessionUserPhoneNumber",
        "getPasswordResetUserPhoneNumber"
      ] as const) {
        await expect(auth[name]("a"), name).rejects.toThrow(ItemNotFoundError)
      }

      if (methods.includes("passkey")) {
        expect(
          (await auth.createPasskeySigninAttempt(app.openBrowser().openPage())).challenge
        ).toHaveLength(32)
      } else {
        await expect(auth.createPasskeySigninAttempt(app.openBrowser().openPage())).rejects.toThrow(
          "createPasskeySigninAttempt needs the passkey option"
        )
      }

      // A browser can still have cookies from before a feature was removed.
      const request = new Request(app.openBrowser().openPage(), {
        headers: {
          Cookie: Object.values(sessionTokenCookieNames)
            .map((name) => `__Host-${name}=a.AAAA`)
            .join("; ")
        }
      })

      const validators = Object.keys(auth).filter((name) => /^validateRequest.+Token$/.test(name))
      expect(validators).toHaveLength(24)

      for (const name of validators as Extract<
        keyof typeof auth,
        `validateRequest${string}Token`
      >[]) {
        await expect(auth[name](request), name).rejects.toThrow(/^invalid .+ token$/)
      }

      await auth.cleanDatabase()
      await auth.deleteUserSessions(userId)
      expect(await auth.getUserSessions(userId)).toEqual([])
    })

    // Without another method, the password confirms it's you.
    const passwordOnly = methods.every((method) => method === "password")

    test.skipIf(passwordOnly && configuration.twoFactor === undefined)(
      "verifies an identity",
      async () => {
        const passkey = methods.includes("passkey") ? createPasskey() : undefined
        const browser = app.openBrowser({ headers })
        await signUp(browser, 1, passkey)

        const start = async () => {
          await expectOk(browser.run("start_account_deletion"))

          const { identityVerificationSession } =
            await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

          return identityVerificationSession
        }

        const { id, passkeyVerificationChallenge } = await start()

        if (passkey === undefined) {
          expect(passkeyVerificationChallenge).toBeNull()
        } else {
          expect(passkeyVerificationChallenge).toHaveLength(32)
          await verifyIdentityWithPasskey(app, browser, passkey)
          await start()
        }

        if (!configuration.emailAddress && configuration.phoneNumber) {
          await expect(app.auth.getIdentityVerificationSessionUserEmailAddress(id)).rejects.toThrow(
            ItemNotFoundError
          )

          await expect(app.auth.getEmailCodeSigninSessionUserEmailAddress(id)).rejects.toThrow(
            ItemNotFoundError
          )
        }

        await verifyIdentity(browser)
        await expectOk(browser.run("confirm_account_deletion"))

        await expect(app.auth.validateRequestSessionToken(browser.openPage())).rejects.toThrow(
          InvalidSessionTokenError
        )
      }
    )

    test.runIf(configuration.twoFactor)("signs in with two steps", async () => {
      const browser = app.openBrowser({ headers })
      await signUp(browser, 1)
      await expectOk(browser.run("start_two_factor_registration"))
      await verifyIdentity(browser)
      const { totpKey } = await verifyTwoFactorRegistration(app, browser, "totp")
      advanceTime(minute)
      const otherBrowser = app.openBrowser({ headers })

      expect(
        await otherBrowser.run("sign_in", { ...getIdentifier(1), password } as {
          emailAddress: string
          password: string
        })
      ).toBe("two_factor_required")

      await expectOk(verifySecondStep(app, otherBrowser, "totp", totpKey))

      const { session } = await app.auth.validateRequestSessionToken(otherBrowser.openPage())

      expect(session.ipCountry).toBe(ipCountry)
    })
  })

  test("a feature that is turned off keeps its records", async () => {
    const options: TestAppOptions = { names, methods: ["password", "signinCode"] }
    const { config: provider } = createProviderServer()

    const app = await createTestApp({
      ...options,
      createDatabase,
      methods: ["password", "signinCode", "passkey", "oauth"],
      allowPasskeyOnly: true,
      twoFactor: totp
    })

    const createDatabaseAgain = { createDatabase: async () => app.database }
    const userId = await signUpWithPassword(app, app.openBrowser())
    const database = app.database.database
    const record = { userId, createdAt: new Date(1) }
    const bytes = new Uint8Array(16)
    const id = toNamedId("a", app.database.ids.passkey.storage)
    await app.database.acceptOwnIds()

    await database.insert("passkey", {
      values: {
        ...record,
        id,
        name: "Laptop",
        webauthnCredentialId: bytes,
        webauthnAuthenticatorId: bytes,
        cosePublicKey: bytes,
        backupEligible: false,
        signCount: 0
      }
    })

    await database.insert("oauthAccount", {
      values: {
        ...record,
        id,
        provider: "acme",
        providerUserId: "1",
        label: "a",
        accessToken: "a",
        updatedAt: record.createdAt
      }
    })

    await database.insert("recoveryCode", { values: { ...record, id, codeHash: bytes } })

    const { auth } = await createTestApp({
      ...options,
      ...createDatabaseAgain,
      methods: ["password", "signinCode", "oauth"],
      disabledMethods: ["passkey"],
      oauth: { acme: { ...provider, enabled: false } }
    })

    expect(await auth.getUserPasskeyCount(userId)).toBe(1)
    expect(await auth.getUserPasskeys(userId)).toMatchObject([{ id, name: "Laptop" }])
    expect(await auth.getPasskey(id)).toMatchObject({ userId })
    expect(await auth.getUserOAuthAccounts(userId)).toMatchObject([{ provider: "acme" }])
    expect(await auth.getOAuthAccount(id)).toMatchObject({ userId })
    // This one has neither option that saves recovery codes.
    expect(await auth.getUserRecoveryCodeCount(userId)).toBe(0)

    // Both options save them in the same table.
    for (const recoveryCodeOptions of [
      { disabledMethods: ["passkey" as const], allowPasskeyOnly: true },
      { twoFactor: { ...totp, enabled: false } }
    ]) {
      const { auth } = await createTestApp({
        ...options,
        ...createDatabaseAgain,
        ...recoveryCodeOptions
      })

      expect(await auth.getUserRecoveryCodeCount(userId)).toBe(1)
    }

    await app.database.close()
  })

  test("a missing table is an error when the feature is configured", async () => {
    const app = await createTestApp({
      names,
      methods: ["password", "signinCode", "passkey", "oauth"],
      twoFactor: totp,
      createDatabase: ({ authMethods, ...config }) =>
        createDatabase({
          ...config,
          authMethods: { ...authMethods, passkey: false, oauth: false },
          twoFactor: false
        })
    })

    for (const name of [
      "getUserPasskeys",
      "getUserPasskeyCount",
      "getPasskey",
      "getUserOAuthAccounts",
      "getOAuthAccount",
      "getUserRecoveryCodeCount",
      "getUserTwoFactorMethods"
    ] as const) {
      await expect(app.auth[name]("a"), name).rejects.toThrow("unexpected error")
      expect(app.logs.at(-1)).toMatchObject({ type: "request_error" })
    }

    await expect(app.auth.createPasskeySigninAttempt(app.openBrowser().openPage())).rejects.toThrow(
      "unexpected error"
    )

    expect(app.logs.at(-1)).toMatchObject({ type: "request_error" })

    await app.database.close()
  })

  test("an identity check from before passkeys can't use one", async () => {
    const options: TestAppOptions = { rateLimit: false, notices: false, names }
    const methods: AuthMethod[] = ["password", "signinCode", "passkey"]
    const app = await createTestApp({ ...options, methods, createDatabase })

    const withoutPasskeys = await createTestApp({
      ...options,
      methods: ["password", "signinCode"],
      disabledMethods: ["passkey"],
      createDatabase: async () => app.database
    })

    const browser = app.openBrowser()
    const passkey = createPasskey()
    await verifySignupEmailAddress(app, browser, "user@example.com")

    await expectOk(
      browser.run(
        "set_signup_passkey_webauthn_credential",
        await createSignupPasskeyCredential(app, browser, passkey)
      )
    )

    await expectOk(browser.run("set_signup_passkey_name", { passkeyName: "Laptop" }))

    const otherBrowser = withoutPasskeys.openBrowser()

    for (const [name, value] of browser.cookies) {
      otherBrowser.cookies.set(name, value)
    }

    await expectOk(otherBrowser.run("start_account_deletion"))

    for (const [name, value] of otherBrowser.cookies) {
      browser.cookies.set(name, value)
    }

    const { identityVerificationSession } =
      await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

    expect(identityVerificationSession.passkeyVerificationChallenge).toBeNull()

    for (const challenge of [new Uint8Array(), new Uint8Array(32)]) {
      expect(
        await browser.run(
          "verify_identity_verification_passkey_webauthn_signature",
          passkey.sign(challenge)
        )
      ).toBe("invalid_identity_verification_session_token")
    }

    expect(await browser.run("confirm_account_deletion")).toBe("identity_not_verified")
    await expectOk(browser.run("start_account_deletion"))
    await verifyIdentityWithPasskey(app, browser, passkey)
    await expectOk(browser.run("confirm_account_deletion"))
    await app.database.close()
  })
})
