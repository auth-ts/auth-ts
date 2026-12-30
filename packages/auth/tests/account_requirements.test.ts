import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest"
import type { DatabaseAdapter, Step } from "../src/adapters"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  connectOAuthAccount,
  createTestApp,
  expectOk,
  generateRecoveryCodes,
  minute,
  newPassword,
  openCallback,
  password,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startOAuthIdentityVerification,
  startOAuthSignin,
  type TestApp,
  type TestAppOptions,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifyIdentityWithPasskey
} from "./helpers/app"
import { createD1Database } from "./helpers/d1"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase,
  type TestDatabase
} from "./helpers/databases"
import { createDocumentDatabase } from "./helpers/document_database"
import {
  createMongoDatabase,
  type MongoServer,
  startMongo,
  startMongoTimeout
} from "./helpers/mongo_database"
import { createPasskey, type TestPasskey } from "./helpers/passkey"
import { verifySecondStep, verifyTwoFactorRegistration } from "./helpers/two_factor"

// Two apps share a database, and only one has the options. That happens while a new config is deployed.
// Each app has to follow what an account turned on, whichever one it was turned on with.

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"
const username = "davey"

const withoutOptions: TestAppOptions = {
  methods: allMethodsWithOAuth,
  phoneNumber: true,
  username: true,
  rateLimit: false
}

const withOptions: TestAppOptions = {
  ...withoutOptions,
  allowPasskeyOnly: true,
  twoFactor: { methods: ["totp"] }
}

const names = { plural: true, camelCase: true }
let mongo: MongoServer | null = null

beforeAll(async () => {
  mongo = await startMongo()
}, startMongoTimeout)

afterAll(async () => {
  await mongo?.stop()
})

interface Case {
  name: string
  options: TestAppOptions
  // Runs while the app is in use.
  migrate?: (database: TestDatabase) => Promise<void>
}

const sqlDatabases = {
  SQLite: { createDatabase: createSQLiteDatabase },
  "SQLite with other names": { createDatabase: createSQLiteDatabase, names },
  "Drizzle on D1": { createDatabase: createDrizzleD1Database },
  "Cloudflare D1": { createDatabase: createD1Database },
  Postgres: { createDatabase: createDrizzlePostgresDatabase },
  "Postgres with other names": { createDatabase: createDrizzlePostgresDatabase, names }
}

const cases: Case[] = [
  ...Object.entries(sqlDatabases).flatMap(([name, options]) => [
    {
      name: `${name}, with the columns`,
      options: {
        ...options,
        createDatabase: ((config) =>
          options.createDatabase({
            ...config,
            passkeyOnly: true,
            twoFactor: true,
            twoFactorTOTP: true
          })) as TestAppOptions["createDatabase"] & {}
      }
    },
    {
      name: `${name}, with columns that are added later`,
      options,
      async migrate(database: TestDatabase) {
        const type = name.startsWith("Postgres") ? "BOOLEAN" : "INTEGER"

        for (const column of ["passkey_only", "two_factor_enabled"]) {
          await database.query(
            `ALTER TABLE user ADD COLUMN ${column} ${type} NOT NULL DEFAULT FALSE`
          )
        }

        // Nobody has a method yet, so only the types of the columns matter.
        await database.query(
          "CREATE TABLE two_factor AS SELECT id, id AS user_id, name AS method FROM user WHERE FALSE"
        )
      }
    }
  ]),
  { name: "documents in memory", options: { createDatabase: createDocumentDatabase } },
  { name: "MongoDB", options: { createDatabase: () => createMongoDatabase(mongo!) } }
]

describe.each(cases)("an app without the options ($name)", ({ options, migrate }) => {
  let app: TestApp
  let browser: Browser
  let passkey: TestPasskey
  let userId: string

  beforeEach(async () => {
    app = await createTestApp({ ...withoutOptions, ...options })
    browser = app.openBrowser()
    passkey = createPasskey()
    userId = await signUp(app, browser)
    await expectOk(browser.run("set_username", { username }))
    await app.database.database.update("user", { where: { id: userId }, set: { phoneNumber } })
    await registerPasskey(app, browser, passkey)
    await expectOk(connectOAuthAccount(app, browser, { id: "1" }))
    // By now it has looked for accounts that need an option, and found none.
    await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
    await migrate?.(app.database)

    return async () => {
      // The only ones are about an account that needs an option.
      for (const { message } of app.logs.filter(({ type }) => type.includes("error"))) {
        expect(message).toMatch(/^this account .+ but createAuth doesn't have /)
      }

      await app.database.close()
    }
  })

  const turnOn = async (field: "passkeyOnly" | "twoFactorEnabled") =>
    await app.database.database.update("user", { where: { id: userId }, set: { [field]: true } })

  const identifiers = [{ emailAddress }, { phoneNumber }, { username }]

  async function signInWithPasskey(): Promise<string> {
    const { id, challenge } = await app.auth.createPasskeySigninAttempt()

    return await app.openBrowser().run("verify_passkey_signin_webauthn_signature", {
      passkeySigninAttemptId: id,
      ...passkey.sign(challenge)
    })
  }

  // Every way to sign in that isn't a passkey, up to the step that saves the session.
  async function startSignins(): Promise<Record<string, () => Promise<string>>> {
    const emailBrowser = app.openBrowser()
    await expectOk(emailBrowser.run("start_email_code_signin", { emailAddress }))
    const emailCode = app.lastCode("sendSigninEmailCode")
    const phoneBrowser = app.openBrowser()
    await expectOk(phoneBrowser.run("start_phone_code_signin", { phoneNumber }))
    const phoneCode = app.lastCode("sendSigninPhoneCode")
    const oauthBrowser = app.openBrowser()
    const authorizationURL = await startOAuthSignin(oauthBrowser)
    const linkingBrowser = app.openBrowser()
    const linkingURL = await startOAuthSignin(linkingBrowser)
    const { resetByEmail, resetByPhone } = await startResets()

    await expectOk(
      resetByEmail.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    )

    await expectOk(
      resetByPhone.run("verify_password_reset_phone_code", {
        phoneCode: app.lastCode("sendPasswordResetPhoneCode")
      })
    )

    return {
      password: () => app.openBrowser().run("sign_in", { emailAddress, password }),
      emailCode: () => emailBrowser.run("verify_email_code_signin_email_code", { emailCode }),
      phoneCode: () => phoneBrowser.run("verify_phone_code_signin_phone_code", { phoneCode }),
      oauth: () =>
        openCallback(oauthBrowser, app.provider.authorize(authorizationURL, { id: "1" })),
      // Its email address matches, so it would be connected.
      oauthLinking: () =>
        openCallback(
          linkingBrowser,
          app.provider.authorize(linkingURL, { id: "2", emailAddress, emailAddressVerified: true })
        ),
      resetByEmail: () => resetByEmail.run("set_password_reset_new_password", { newPassword }),
      resetByPhone: () => resetByPhone.run("set_password_reset_new_password", { newPassword })
    }
  }

  async function startResets(): Promise<{ resetByEmail: Browser; resetByPhone: Browser }> {
    const resetByEmail = app.openBrowser()
    await expectOk(resetByEmail.run("start_password_reset", { emailAddress }))
    const resetByPhone = app.openBrowser()
    await expectOk(resetByPhone.run("start_password_reset", { phoneNumber }))
    return { resetByEmail, resetByPhone }
  }

  // Right before the transaction with the step, after everything the request read.
  function beforeStep(
    matches: (step: Step) => boolean,
    run: () => Promise<unknown>
  ): () => boolean {
    const { database } = app.database
    const { transaction } = database
    let hasRun = false

    const spy = vi.spyOn(database, "transaction").mockImplementation((async (
      steps: readonly Step[]
    ) => {
      if (!hasRun && steps.some(matches)) {
        hasRun = true
        await run()
      }

      return await transaction.call(database, steps)
    }) as DatabaseAdapter["transaction"])

    return () => {
      spy.mockRestore()
      return hasRun
    }
  }

  const beforeSessionIsSaved = (run: () => Promise<unknown>) =>
    beforeStep((step) => "insert" in step && step.insert === "session", run)

  test("signs in every way while the account needs nothing", async () => {
    for (const [name, finish] of Object.entries(await startSignins())) {
      expect(await finish(), name).toBe("ok")

      // A reset ends the other one.
      if (name === "resetByEmail") {
        break
      }
    }

    expect(await signInWithPasskey()).toBe("ok")
  })

  test("only lets a passkey into a passkey-only account", async () => {
    await turnOn("passkeyOnly")
    const sessions = await app.database.count("session")
    const visitor = app.openBrowser()

    for (const identifier of identifiers) {
      expect(await visitor.run("sign_in", { ...identifier, password })).toBe("passkey_required")
      expect(await visitor.run("start_password_reset", identifier)).toBe("passkey_required")
    }

    expect(await visitor.run("start_email_code_signin", { emailAddress })).toBe("passkey_required")
    expect(await visitor.run("start_phone_code_signin", { phoneNumber })).toBe("passkey_required")
    expect(await signInWithOAuth(app, visitor, { id: "1" })).toBe("passkey_required")

    expect(await signInWithOAuth(app, visitor, { id: "2", emailAddress })).toBe("passkey_required")

    expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(1)
    expect(await app.database.count("session")).toBe(sessions)
    expect(await signInWithPasskey()).toBe("ok")
  })

  test("refuses what was started before the account only allowed passkeys", async () => {
    const signins = await startSignins()
    await turnOn("passkeyOnly")
    const sessions = await app.database.count("session")

    for (const [name, finish] of Object.entries(signins)) {
      expect(await finish(), name).toBe(
        /^(password|oauth)/.test(name) ? "passkey_required" : "conflict"
      )
    }

    expect(await app.database.count("session")).toBe(sessions)
    expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(1)

    await app.database.database.update("user", {
      where: { id: userId },
      set: { passkeyOnly: false }
    })

    // The resets didn't change the password either.
    await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
  })

  test.each([
    "password",
    "emailCode",
    "phoneCode",
    "oauth",
    "oauthLinking",
    "resetByEmail",
    "resetByPhone"
  ])("saves no session if it only allows passkeys right before that (%s)", async (name) => {
    const signins = await startSignins()
    const sessions = await app.database.count("session")
    const restore = beforeSessionIsSaved(() => turnOn("passkeyOnly"))
    expect(await signins[name]!()).toBe(name === "password" ? "passkey_required" : "conflict")
    expect(restore()).toBe(true)
    expect(await app.database.count("session")).toBe(sessions)
    expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(1)
  })

  test("asks for the second step after a password", async () => {
    const { resetByEmail, resetByPhone } = await startResets()
    await turnOn("twoFactorEnabled")
    const sessions = await app.database.count("session")

    for (const identifier of identifiers) {
      const visitor = app.openBrowser()
      expect(await visitor.run("sign_in", { ...identifier, password })).toBe("two_factor_required")

      expect([...visitor.cookies.keys()]).toEqual(["__Host-two_factor_verification_session_token"])
    }

    expect(
      await resetByEmail.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    ).toBe("two_factor_required")

    expect(
      await resetByPhone.run("verify_password_reset_phone_code", {
        phoneCode: app.lastCode("sendPasswordResetPhoneCode")
      })
    ).toBe("two_factor_required")

    for (const visitor of [resetByEmail, resetByPhone]) {
      expect(await visitor.run("set_password_reset_new_password", { newPassword })).toBe(
        "two_factor_not_verified"
      )
    }

    expect(await app.database.count("session")).toBe(sessions)

    // Only a password needs one.
    const { emailCode, phoneCode, oauth } = await (async () => {
      const emailBrowser = app.openBrowser()
      await expectOk(emailBrowser.run("start_email_code_signin", { emailAddress }))
      const phoneBrowser = app.openBrowser()
      await expectOk(phoneBrowser.run("start_phone_code_signin", { phoneNumber }))

      return {
        emailCode: await emailBrowser.run("verify_email_code_signin_email_code", {
          emailCode: app.lastCode("sendSigninEmailCode")
        }),
        phoneCode: await phoneBrowser.run("verify_phone_code_signin_phone_code", {
          phoneCode: app.lastCode("sendSigninPhoneCode")
        }),
        oauth: await signInWithOAuth(app, app.openBrowser(), { id: "1" })
      }
    })()

    expect({ emailCode, phoneCode, oauth }).toEqual({
      emailCode: "ok",
      phoneCode: "ok",
      oauth: "ok"
    })

    expect(await signInWithPasskey()).toBe("ok")
  })

  test.each([
    ["password", "two_factor_required"],
    ["resetByEmail", "conflict"],
    ["resetByPhone", "conflict"]
  ])("saves no session if a second step is needed right before that (%s)", async (name, error) => {
    const signins = await startSignins()
    const sessions = await app.database.count("session")
    const restore = beforeSessionIsSaved(() => turnOn("twoFactorEnabled"))
    expect(await signins[name]!()).toBe(error)
    expect(restore()).toBe(true)
    expect(await app.database.count("session")).toBe(sessions)

    await app.database.database.update("user", {
      where: { id: userId },
      set: { twoFactorEnabled: false }
    })

    await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
  })

  test("only lets a passkey confirm the identity for a passkey-only account", async () => {
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("issue_identity_verification_email_code"))
    const emailCode = app.lastCode("sendIdentityVerificationEmailCode")
    await turnOn("passkeyOnly")

    expect(await browser.run("verify_identity_verification_email_code", { emailCode })).toBe(
      "passkey_required"
    )

    expect(await browser.run("issue_identity_verification_phone_code")).toBe("passkey_required")
    expect(await browser.run("start_password_update")).toBe("passkey_required")
    expect(await browser.run("confirm_account_deletion")).toBe("identity_not_verified")
    await verifyIdentityWithPasskey(app, browser, passkey)
    await expectOk(browser.run("confirm_account_deletion"))
  })

  test("a password or a code alone doesn't confirm the identity with a second step", async () => {
    await expectOk(browser.run("start_password_update"))
    await expectOk(browser.run("issue_identity_verification_email_code"))
    const emailCode = app.lastCode("sendIdentityVerificationEmailCode")
    const authorizationURL = await startOAuthIdentityVerification(browser)
    await turnOn("twoFactorEnabled")

    expect(await browser.run("verify_password_update_user_password", { password })).toBe(
      "two_factor_required"
    )

    expect(await browser.run("verify_identity_verification_email_code", { emailCode })).toBe(
      "two_factor_required"
    )

    expect(await openCallback(browser, app.provider.authorize(authorizationURL, { id: "1" }))).toBe(
      "two_factor_required"
    )

    await expect(startOAuthIdentityVerification(browser)).rejects.toThrow("two_factor_required")

    expect(await browser.run("set_password_update_new_password", { newPassword })).toBe(
      "user_identity_not_verified"
    )

    await verifyIdentityWithPasskey(app, browser, passkey)

    // Only the password itself is enough to remove it.
    expect(await browser.run("set_password_update_new_password", { newPassword: null })).toBe(
      "user_identity_not_verified"
    )

    await expectOk(browser.run("set_password_update_new_password", { newPassword }))
  })

  // What gets the codes, or goes with the second step, can only be removed by an app with the option.
  const removals = {
    emailAddress: {
      error: "used_for_two_factor",
      lateError: "last_signin_method",
      async start() {
        await expectOk(browser.run("start_email_address_update"))
        await verifyIdentityWithPasskey(app, browser, passkey)
      },
      finish: () =>
        browser.run("set_email_address_update_new_email_address", { newEmailAddress: null })
    },
    phoneNumber: {
      error: "used_for_two_factor",
      lateError: "last_signin_method",
      async start() {
        await expectOk(browser.run("start_phone_number_update"))
        await verifyIdentityWithPasskey(app, browser, passkey)
      },
      finish: () =>
        browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: null })
    },
    passwordHash: {
      error: "unexpected_error",
      lateError: "conflict",
      async start() {
        await expectOk(browser.run("start_password_update"))
        await expectOk(browser.run("verify_password_update_user_password", { password }))
      },
      finish: () => browser.run("set_password_update_new_password", { newPassword: null })
    }
  }

  describe.each(Object.keys(removals) as (keyof typeof removals)[])("removing %s", (field) => {
    const { error, lateError, start, finish } = removals[field]

    const readUser = async () =>
      await app.database.database.findOne("user", {
        where: { id: userId },
        select: ["emailAddress", "phoneNumber", "passwordHash"]
      })

    test("works for an account without a second step", async () => {
      await start()
      await expectOk(finish())
      expect((await readUser())![field]).toBeNull()
    })

    test("is refused for one that has it", async () => {
      await start()
      const user = await readUser()
      await turnOn("twoFactorEnabled")
      expect(await finish()).toBe(error)
      expect(await readUser()).toEqual(user)
      expect((await app.auth.getUser(userId)).twoFactorEnabled).toBe(true)

      expect(app.logs.at(-1)!.message).toContain("password: { twoFactor }")
    })

    test("is refused if it's turned on right before that", async () => {
      await start()
      const user = await readUser()

      const restore = beforeStep(
        (step) => "update" in step && step.update === "user" && field in step.set,
        () => turnOn("twoFactorEnabled")
      )

      expect(await finish()).toBe(lateError)
      expect(restore()).toBe(true)
      expect(await readUser()).toEqual(user)
    })
  })

  test("a passkey-only account keeps its last passkey", async () => {
    await turnOn("passkeyOnly")

    const [{ id: passkeyId }] = (await app.auth.getUserPasskeys(userId)) as unknown as [
      { id: string }
    ]

    expect(await browser.run("start_passkey_deletion", { passkeyId })).toBe("last_signin_method")
  })
})

const twoFactor = { methods: ["totp" as const] }

// The tables are the ones of the last, so an app without an option shares them with one that has it.
const combinations: Record<string, TestAppOptions> = {
  "neither option": {},
  "only passkey-only": { allowPasskeyOnly: true },
  "only two-step": { twoFactor },
  "both, turned off": {
    allowPasskeyOnly: true,
    disabledMethods: ["passkey"],
    twoFactor: { ...twoFactor, enabled: false }
  },
  both: { allowPasskeyOnly: true, twoFactor }
}

describe.each([
  ["SQLite", createSQLiteDatabase],
  ["Drizzle on D1", createDrizzleD1Database],
  ["Postgres", createDrizzlePostgresDatabase],
  ["MongoDB", () => createMongoDatabase(mongo!)]
])("each combination of the options (%s)", (_, createDatabase) => {
  test("asks each account for what it needs, whether the app is new or in use", async () => {
    const app = await createTestApp({ ...withOptions, createDatabase })
    const { database } = app.database

    const reopen = async (options: TestAppOptions) =>
      await createTestApp({
        ...withoutOptions,
        ...options,
        createDatabase: async () => app.database
      })

    const used = new Map<string, TestApp>()

    for (const [name, options] of Object.entries(combinations)) {
      used.set(name, await reopen(options))
    }

    const accounts = [
      { passkeyOnly: false, twoFactorEnabled: false, result: "ok", missing: null },
      {
        passkeyOnly: true,
        twoFactorEnabled: false,
        result: "passkey_required",
        missing: "allowPasskeyOnly"
      },
      {
        passkeyOnly: false,
        twoFactorEnabled: true,
        result: "two_factor_required",
        missing: "twoFactor"
      },
      {
        passkeyOnly: true,
        twoFactorEnabled: true,
        result: "passkey_required",
        missing: "allowPasskeyOnly"
      }
    ].map((account, index) => ({ ...account, emailAddress: `user${index}@example.com` }))

    const userIds: string[] = []

    for (const { emailAddress } of accounts) {
      userIds.push(await signUp(app, app.openBrowser(), { emailAddress }))
    }

    // Nobody needs anything yet.
    for (const usedApp of used.values()) {
      for (const { emailAddress } of accounts) {
        await expectOk(usedApp.openBrowser().run("sign_in", { emailAddress, password }))
      }
    }

    for (const [index, { passkeyOnly, twoFactorEnabled }] of accounts.entries()) {
      const where = { id: userIds[index]! }
      await database.update("user", { where, set: { passkeyOnly, twoFactorEnabled } })
    }

    for (const [name, options] of Object.entries(combinations)) {
      for (const testedApp of [used.get(name)!, await reopen(options)]) {
        for (const [index, account] of accounts.entries()) {
          const { emailAddress, result, passkeyOnly, twoFactorEnabled, missing } = account
          const user = await testedApp.auth.getUser(userIds[index]!)
          expect(user).toMatchObject({ passkeyOnly, twoFactorEnabled })
          testedApp.logs.length = 0

          expect(await testedApp.openBrowser().run("sign_in", { emailAddress, password })).toBe(
            result
          )

          // Only an app without the option has something to say. The last one that opens has the logs.
          if (testedApp !== used.get(name)) {
            expect(testedApp.logs.map(({ message }) => message)).toEqual(
              missing === null || missing in options ? [] : [expect.stringContaining(missing)]
            )
          }
        }
      }
    }

    await app.database.close()
  })
})

// Statements that only lock aren't sent to D1. Sign-ins still can't slip past a change that ends the
// other sessions.
test.each([
  ["D1", createD1Database],
  ["MongoDB", () => createMongoDatabase(mongo!)]
])("a change at the same time as sign-ins leaves no session (%s)", async (_, createDatabase) => {
  const app = await createTestApp({ ...withOptions, createDatabase })

  const oldApp = await createTestApp({
    ...withoutOptions,
    createDatabase: async () => app.database
  })

  const { database } = app.database
  const userId = await signUp(app, app.openBrowser())

  for (const [flag, error] of [
    ["passkeyOnly", "passkey_required"],
    ["twoFactorEnabled", "two_factor_required"]
  ] as const) {
    const results = new Set<string>()

    for (let delay = 0; delay < 10; delay++) {
      const signins = [app, oldApp, app, oldApp].map(({ openBrowser }) =>
        openBrowser().run("sign_in", { emailAddress, password })
      )

      await new Promise((resolve) => setTimeout(resolve, delay * 3))

      await database.transaction([
        { update: "user", where: { id: userId }, set: { [flag]: true } },
        { delete: "session", where: { userId } }
      ])

      for (const result of await Promise.all(signins)) {
        results.add(result)
      }

      expect(await app.database.count("session")).toBe(0)
      await database.update("user", { where: { id: userId }, set: { [flag]: false } })
    }

    expect([...results].filter((result) => result !== "ok")).toEqual([error])
  }

  await app.database.close()
})

test.each([
  ["passkey_only", { allowPasskeyOnly: true }],
  ["two_factor_enabled", { twoFactor }]
])("an app with the option says that its column %s is missing", async (column, options) => {
  for (const createDatabase of [createSQLiteDatabase, createDrizzlePostgresDatabase]) {
    const app = await createTestApp({ ...withoutOptions, createDatabase })
    await signUp(app, app.openBrowser())

    const laterApp = await createTestApp({
      ...withoutOptions,
      ...options,
      createDatabase: async () => app.database
    })

    expect(await laterApp.openBrowser().run("sign_in", { emailAddress, password })).toBe(
      "unexpected_error"
    )

    expect(laterApp.logs[0]!.message).toContain(column)
    await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
    await app.database.close()
  }
})

describe.each([
  ["SQLite", createSQLiteDatabase],
  ["Drizzle on D1", createDrizzleD1Database],
  ["Postgres", createDrizzlePostgresDatabase]
])("while a new config is deployed (%s)", (_, createDatabase) => {
  test("both apps ask for what was turned on with the new one", async () => {
    const app = await createTestApp({ ...withOptions, createDatabase })

    const oldApp = await createTestApp({
      ...withoutOptions,
      createDatabase: async () => app.database
    })

    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await expectOk(oldApp.openBrowser().run("sign_in", { emailAddress, password }))

    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    const { totpKey, recoveryCodes } = await verifyTwoFactorRegistration(app, browser, "totp")
    expect((await oldApp.auth.getUser(userId)).twoFactorEnabled).toBe(true)
    advanceTime(minute)

    // Each request can reach another server.
    const visitor = oldApp.openBrowser()
    expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
    const next = app.openBrowser()
    visitor.cookies.forEach((value, name) => next.cookies.set(name, value))
    await expectOk(verifySecondStep(app, next, "totp", totpKey))

    // A new password ends what the last one had started, whichever app saves it.
    const pending = app.openBrowser()
    expect(await pending.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
    await expectOk(browser.run("start_password_update"))

    await expectOk(browser.run("verify_identity_verification_user_password", { password }))

    await expectOk(
      browser.run("verify_identity_verification_recovery_code", {
        recoveryCode: recoveryCodes![0]!
      })
    )

    const oldBrowser = oldApp.openBrowser()
    browser.cookies.forEach((value, name) => oldBrowser.cookies.set(name, value))
    await expectOk(oldBrowser.run("set_password_update_new_password", { newPassword }))

    expect(
      await pending.run("verify_two_factor_verification_recovery_code", {
        recoveryCode: recoveryCodes![1]!
      })
    ).toBe("invalid_two_factor_verification_session_token")

    await app.database.close()
  })

  test("a password reset can move between the apps", async () => {
    const app = await createTestApp({
      ...withoutOptions,
      createDatabase,
      twoFactor: { methods: ["email_code"] }
    })

    const oldApp = await createTestApp({
      ...withoutOptions,
      createDatabase: async () => app.database
    })

    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await app.database.database.update("user", { where: { id: userId }, set: { phoneNumber } })
    await expectOk(oldApp.openBrowser().run("sign_in", { emailAddress, password }))

    const isVerified = async ({ auth }: TestApp, visitor: Browser) => {
      const { passwordResetSession } = await auth.validateRequestPasswordResetToken(
        visitor.openPage()
      )

      expect(passwordResetSession.identityVerified).toBe(true)
      return passwordResetSession.twoFactorVerified
    }

    const moveTo = ({ openBrowser }: TestApp, { cookies }: Browser) => {
      const next = openBrowser()
      cookies.forEach((value, name) => next.cookies.set(name, value))
      return next
    }

    const verifyReset = async (resetApp: TestApp) => {
      const visitor = resetApp.openBrowser()
      await expectOk(visitor.run("start_password_reset", { emailAddress }))

      const result = await visitor.run("verify_password_reset_email_code", {
        emailCode: resetApp.lastCode("sendPasswordResetEmailCodeEmail")
      })

      return { visitor, result }
    }

    // Another code to the same address would prove nothing new.
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    await verifyTwoFactorRegistration(app, browser, "email_code")

    for (const resetApp of [app, oldApp]) {
      const { visitor, result } = await verifyReset(resetApp)
      expect(result).toBe("ok")
      expect(await isVerified(app, visitor)).toBe(true)
      expect(await isVerified(oldApp, visitor)).toBe(true)
      const saving = moveTo(oldApp, visitor)
      await expectOk(saving.run("set_password_reset_new_password", { newPassword: password }))
    }

    // A code to the phone doesn't replace the one to the email address.
    const phone = oldApp.openBrowser()
    await expectOk(phone.run("start_password_reset", { phoneNumber }))

    expect(
      await phone.run("verify_password_reset_phone_code", {
        phoneCode: oldApp.lastCode("sendPasswordResetPhoneCode")
      })
    ).toBe("two_factor_required")

    expect(await isVerified(oldApp, phone)).toBe(false)
    await app.database.close()
  })

  test("a passkey-only account stays one in both", async () => {
    const app = await createTestApp({ ...withOptions, createDatabase })

    const oldApp = await createTestApp({
      ...withoutOptions,
      createDatabase: async () => app.database
    })

    const browser = app.openBrowser()
    const passkey = createPasskey()
    const userId = await signUp(app, browser)
    await registerPasskey(app, browser, passkey)
    await expectOk(oldApp.openBrowser().run("sign_in", { emailAddress, password }))
    await generateRecoveryCodes(app, browser)
    await updatePasskeyOnly(app, browser, passkey, true)
    expect((await oldApp.auth.getUser(userId)).passkeyOnly).toBe(true)

    expect(await oldApp.openBrowser().run("sign_in", { emailAddress, password })).toBe(
      "passkey_required"
    )

    expect(await app.database.count("session")).toBe(1)
    await app.database.close()
  })
})
