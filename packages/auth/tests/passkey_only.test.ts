import { createHash } from "node:crypto"
import { describe, expect, test, vi } from "vitest"
import type { AuthMethod } from "../src/action_definitions"
import { SQLDatabase } from "../src/sql_database"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  connectOAuthAccount,
  createAccountRecoveryPasskeyCredential,
  createTestApp,
  expectOk,
  generateRecoveryCodes,
  getUserId,
  hour,
  minute,
  newPassword,
  oauthURLs,
  openCallback,
  password,
  registerAccountRecoveryPasskey,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startOAuthSignin,
  type TestApp,
  type TestAppOptions,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifyIdentityWithOAuth,
  verifyIdentityWithPasskey
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase
} from "./helpers/databases"
import { createPasskey, type TestPasskey } from "./helpers/passkey"
import { getStatement, recordSteps } from "./helpers/steps"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"
const username = "Davey"

const everything: TestAppOptions = {
  methods: allMethodsWithOAuth,
  allowPasskeyOnly: true,
  phoneNumber: true,
  username: true,
  rateLimit: false
}

interface Account {
  browser: Browser
  passkey: TestPasskey
  passkeyId: string
  userId: string
  recoveryCodes: string[]
}

async function createAccount(app: TestApp, passkeyOnly = true): Promise<Account> {
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await expectOk(browser.run("set_username", { username }))
  await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
  const passkey = createPasskey()
  const passkeyId = await registerPasskey(app, browser, passkey)
  const recoveryCodes = await generateRecoveryCodes(app, browser)

  if (passkeyOnly) {
    await updatePasskeyOnly(app, browser, passkey, true)
  }

  return { browser, passkey, passkeyId, userId, recoveryCodes }
}

async function signInWithPasskey(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey
): Promise<string> {
  const { id, challenge } = await app.auth.createPasskeySigninAttempt()

  return await browser.run("verify_passkey_signin_webauthn_signature", {
    passkeySigninAttemptId: id,
    ...passkey.sign(challenge)
  })
}

describe.each([
  ["SQLite", createSQLiteDatabase],
  ["Postgres", createDrizzlePostgresDatabase]
])("passkey-only accounts (%s)", (_, createDatabase) => {
  test("refuse every other way in, and allow it again when turned off", async () => {
    const app = await createTestApp({ ...everything, createDatabase })
    const { browser, passkey, userId } = await createAccount(app)
    expect((await app.auth.getUser(userId)).passkeyOnly).toBe(true)
    const visitor = app.openBrowser()

    for (const identifier of [{ emailAddress }, { phoneNumber }, { username }]) {
      expect(await visitor.run("sign_in", { ...identifier, password })).toBe("passkey_required")
      expect(await visitor.run("start_password_reset", identifier)).toBe("passkey_required")
    }

    expect(await visitor.run("start_email_code_signin", { emailAddress })).toBe("passkey_required")
    expect(await visitor.run("start_phone_code_signin", { phoneNumber })).toBe("passkey_required")

    // Its email address matches, so it would have been linked.
    expect(await signInWithOAuth(app, visitor, { id: "1", emailAddress })).toBe("passkey_required")
    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual([])
    await expectOk(signInWithPasskey(app, visitor, passkey))

    await updatePasskeyOnly(app, browser, passkey, false)
    expect((await app.auth.getUser(userId)).passkeyOnly).toBe(false)
    await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))

    expect(
      app.emails
        .filter(({ type }) => type === "sendPasskeyOnlyUpdatedNotificationEmail")
        .map(({ value }) => value)
    ).toEqual(["true", "false"])

    await app.database.close()
  })

  test("refuse what was started before it was turned on", async () => {
    const app = await createTestApp({ ...everything, createDatabase })
    const { browser, passkey, userId } = await createAccount(app, false)

    const oauthBrowser = app.openBrowser()
    const authorizationURL = await startOAuthSignin(oauthBrowser)
    const emailBrowser = app.openBrowser()
    await expectOk(emailBrowser.run("start_email_code_signin", { emailAddress }))
    const emailCode = app.lastCode("sendSigninEmailCode")
    const phoneBrowser = app.openBrowser()
    await expectOk(phoneBrowser.run("start_phone_code_signin", { phoneNumber }))
    const phoneCode = app.lastCode("sendSigninPhoneCode")
    const resetBrowser = app.openBrowser()
    await expectOk(resetBrowser.run("start_password_reset", { emailAddress }))

    await expectOk(
      resetBrowser.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    )

    const otherBrowser = app.openBrowser()
    await expectOk(otherBrowser.run("sign_in", { emailAddress, password }))
    await expectOk(browser.run("start_email_address_update"))
    await verifyIdentityWithEmailCode(app, browser)

    await updatePasskeyOnly(app, browser, passkey, true)
    expect(await getUserId(app, browser)).toBe(userId)
    expect(await otherBrowser.run("sign_out")).toBe("invalid_session_token")

    expect(await emailBrowser.run("verify_email_code_signin_email_code", { emailCode })).toBe(
      "invalid_email_code_signin_session_token"
    )

    expect(await phoneBrowser.run("verify_phone_code_signin_phone_code", { phoneCode })).toBe(
      "invalid_phone_code_signin_session_token"
    )

    expect(await resetBrowser.run("set_password_reset_new_password", { newPassword })).toBe(
      "invalid_password_reset_session_token"
    )

    expect(
      await openCallback(
        oauthBrowser,
        app.provider.authorize(authorizationURL, { id: "1", emailAddress })
      )
    ).toBe("passkey_required")

    expect(await browser.run("cancel_email_address_update")).toBe(
      "invalid_email_address_update_session_token"
    )

    expect(await app.database.count("session")).toBe(1)
    await app.database.close()
  })

  test("can be recovered with a code and a new passkey", async () => {
    const app = await createTestApp({ ...everything, createDatabase })
    const { browser, passkey, passkeyId, userId, recoveryCodes } = await createAccount(app)
    await expectOk(browser.run("start_passkey_registration"))
    const visitor = app.openBrowser()

    await expectOk(visitor.run("start_account_recovery", { recoveryCode: recoveryCodes[0]! }))
    expect([...visitor.cookies.keys()]).toEqual(["__Host-account_recovery_session_token"])
    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(9)

    expect(
      await app.openBrowser().run("start_account_recovery", { recoveryCode: recoveryCodes[0]! })
    ).toBe("incorrect_recovery_code")

    expect(
      await visitor.run("set_account_recovery_passkey_name", { passkeyName: "New laptop" })
    ).toBe("passkey_not_verified")

    const newPasskey = createPasskey()
    await registerAccountRecoveryPasskey(app, visitor, newPasskey)

    const result = await visitor.sendAction("set_account_recovery_passkey_name", {
      passkeyName: "New laptop"
    })

    if (!result.ok) {
      throw new Error(result.errorCode)
    }

    expect([...visitor.cookies.keys()]).toEqual(["__Host-session_token"])
    expect(result.values).not.toHaveProperty("sessionToken")
    expect(result.values.recoveryCodes).toHaveLength(10)
    expect(result.values.recoveryCodes.some((code) => recoveryCodes.includes(code))).toBe(false)

    const user = await app.auth.getUser(userId)
    expect(user).toMatchObject({ passkeyOnly: true, emailAddress, phoneNumber })

    expect(await app.database.query("SELECT password_hash FROM user")).toEqual([
      { password_hash: expect.any(Uint8Array) }
    ])

    const passkeys = await app.auth.getUserPasskeys(userId)
    expect(passkeys.map(({ name }) => name)).toEqual(["New laptop"])
    expect(passkeys[0]!.id).not.toBe(passkeyId)
    expect(await browser.run("sign_out")).toBe("invalid_session_token")
    expect(await app.database.count("session")).toBe(1)
    expect(await app.database.countOperations("passkey_registration")).toBe(0)
    expect(await signInWithPasskey(app, app.openBrowser(), passkey)).toBe("passkey_not_found")
    await expectOk(signInWithPasskey(app, app.openBrowser(), newPasskey))

    for (const recoveryCode of recoveryCodes) {
      expect(await app.openBrowser().run("start_account_recovery", { recoveryCode })).toBe(
        "incorrect_recovery_code"
      )
    }

    await expectOk(
      app
        .openBrowser()
        .run("start_account_recovery", { recoveryCode: result.values.recoveryCodes[0]! })
    )

    expect(app.emails.map(({ type }) => type)).toContain("sendAccountRecoveredNotificationEmail")

    // Anything sensitive still asks for the new passkey.
    expect(await visitor.run("start_password_update")).toBe("passkey_required")
    await expectOk(visitor.run("start_passkey_only_update", { passkeyOnly: false }))
    expect(await visitor.run("confirm_passkey_only_update")).toBe("identity_not_verified")
    await verifyIdentityWithPasskey(app, visitor, newPasskey)
    await expectOk(visitor.run("confirm_passkey_only_update"))
    await app.database.close()
  })

  test("a recovery code works once when sent four times at once", async () => {
    const app = await createTestApp({ ...everything, createDatabase })
    const { recoveryCodes } = await createAccount(app)

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        app.openBrowser().run("start_account_recovery", { recoveryCode: recoveryCodes[0]! })
      )
    )

    expect(results.sort()).toEqual([
      "incorrect_recovery_code",
      "incorrect_recovery_code",
      "incorrect_recovery_code",
      "ok"
    ])

    expect(await app.database.countOperations("account_recovery")).toBe(1)
    await app.database.close()
  })
})

test("a flow that finishes at the same moment is refused by the database", async () => {
  const app = await createTestApp(everything)
  await createAccount(app, false)

  const emailBrowser = app.openBrowser()
  await expectOk(emailBrowser.run("start_email_code_signin", { emailAddress }))
  const emailCode = app.lastCode("sendSigninEmailCode")
  const phoneBrowser = app.openBrowser()
  await expectOk(phoneBrowser.run("start_phone_code_signin", { phoneNumber }))
  const phoneCode = app.lastCode("sendSigninPhoneCode")
  const resetBrowser = app.openBrowser()
  await expectOk(resetBrowser.run("start_password_reset", { emailAddress }))

  await expectOk(
    resetBrowser.run("verify_password_reset_email_code", {
      emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
    })
  )

  const sessions = await app.database.count("session")
  await app.database.query("UPDATE user SET passkey_only = TRUE")

  expect(await emailBrowser.run("verify_email_code_signin_email_code", { emailCode })).toBe(
    "conflict"
  )

  expect(await phoneBrowser.run("verify_phone_code_signin_phone_code", { phoneCode })).toBe(
    "conflict"
  )

  expect(await resetBrowser.run("set_password_reset_new_password", { newPassword })).not.toBe("ok")
  expect(await app.database.count("session")).toBe(sessions)
  await app.database.query("UPDATE user SET passkey_only = FALSE")
  await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
})

test.each([
  ["SQLite", createSQLiteDatabase],
  ["D1", createDrizzleD1Database],
  ["Postgres", createDrizzlePostgresDatabase]
])("a password sign-in tells a deleted account from a passkey-only one (%s)", async (_, create) => {
  const app = await createTestApp({ ...everything, createDatabase: create })
  const { userId } = await createAccount(app, false)

  const signInAfter = (statement: string) => {
    vi.spyOn(SQLDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: SQLDatabase,
      statements
    ) {
      await app.database.query(statement)
      return this.transaction(statements)
    })

    return app.openBrowser().run("sign_in", { emailAddress, password })
  }

  expect(await signInAfter("UPDATE user SET passkey_only = TRUE")).toBe("passkey_required")
  await app.database.query("UPDATE user SET passkey_only = FALSE")
  expect(await signInAfter(`DELETE FROM user WHERE id = '${userId}'`)).toBe("unexpected_error")
  expect(await app.database.count("session")).toBe(0)
  await app.database.close()
})

test("only a passkey confirms identity", async () => {
  const app = await createTestApp(everything)
  const { browser, passkey, passkeyId } = await createAccount(app)

  for (const flow of ["email_address_update", "phone_number_update", "username_update"] as const) {
    await expectOk(browser.run(`start_${flow}`))
    expect(await browser.run(`verify_${flow}_user_password`, { password })).toBe("passkey_required")
    await expectOk(browser.run("cancel_identity_verification"))
  }

  await expectOk(browser.run("start_session_deletion", { allOtherDevices: true }))

  expect(await browser.run("verify_session_deletion_user_password", { password })).toBe(
    "passkey_required"
  )

  await expectOk(browser.run("start_account_deletion"))

  expect(await browser.run("verify_account_deletion_user_password", { password })).toBe(
    "passkey_required"
  )

  expect(await browser.run("issue_identity_verification_email_code")).toBe("passkey_required")
  expect(await browser.run("issue_identity_verification_phone_code")).toBe("passkey_required")

  expect(
    await browser.run("issue_identity_verification_oauth_authorization_url", {
      provider: "acme",
      ...oauthURLs
    })
  ).toBe("passkey_required")

  expect(await browser.run("start_password_update")).toBe("passkey_required")

  expect(await browser.run("start_passkey_deletion", { passkeyId })).toBe("last_signin_method")
  await expectOk(browser.run("rename_passkey", { passkeyId, passkeyName: "Laptop" }))

  // Contact details can go, since they aren't ways in.
  await expectOk(browser.run("start_email_address_update"))
  await verifyIdentityWithPasskey(app, browser, passkey)

  await expectOk(
    browser.run("set_email_address_update_new_email_address", { newEmailAddress: null })
  )
})

test("connected accounts stay, and can't be used to sign in", async () => {
  const app = await createTestApp(everything)
  const { browser, passkey, userId } = await createAccount(app, false)
  expect(await connectOAuthAccount(app, browser, { id: "7" })).toBe("ok")
  await updatePasskeyOnly(app, browser, passkey, true)
  expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(1)
  expect(await signInWithOAuth(app, app.openBrowser(), { id: "7" })).toBe("passkey_required")
})

test("turning it on needs a passkey, recovery codes and a passkey check", async () => {
  const app = await createTestApp(everything)
  const browser = app.openBrowser()
  await signUp(app, browser)

  expect(await browser.run("start_passkey_only_update", { passkeyOnly: false })).toBe("conflict")

  expect(await browser.run("start_passkey_only_update", { passkeyOnly: true })).toBe(
    "passkey_not_found"
  )

  const passkey = createPasskey()
  await registerPasskey(app, browser, passkey)

  expect(await browser.run("start_passkey_only_update", { passkeyOnly: true })).toBe(
    "recovery_codes_not_set"
  )

  await generateRecoveryCodes(app, browser)
  await expectOk(browser.run("start_passkey_only_update", { passkeyOnly: true }))
  expect(await browser.run("issue_identity_verification_email_code")).toBe("passkey_required")
  expect(await browser.run("confirm_passkey_only_update")).toBe("identity_not_verified")
  await verifyIdentityWithPasskey(app, browser, passkey)

  await app.database.query("DELETE FROM recovery_code")
  expect(await browser.run("confirm_passkey_only_update")).toBe("recovery_codes_not_set")
  await generateRecoveryCodes(app, browser)
  await expectOk(browser.run("confirm_passkey_only_update"))
  expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
})

test.each(["cancel_identity_verification", "cancel_passkey_only_update"] as const)(
  "%s leaves it as it was",
  async (action) => {
    const app = await createTestApp(everything)
    const { browser, passkey, userId } = await createAccount(app, false)
    await expectOk(browser.run("start_passkey_only_update", { passkeyOnly: true }))

    if (action === "cancel_passkey_only_update") {
      await verifyIdentityWithPasskey(app, browser, passkey)
    }

    await expectOk(browser.run(action))
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
    expect(await app.database.countOperations("passkey_only_update")).toBe(0)
    expect((await app.auth.getUser(userId)).passkeyOnly).toBe(false)
  }
)

const otherMethods: AuthMethod[] = ["password", "signinCode", "oauth"]

test("stays on if the app turns passkeys off", async () => {
  const app = await createTestApp(everything)
  const { passkey, userId } = await createAccount(app)

  const laterApp = await createTestApp({
    ...everything,
    methods: otherMethods,
    disabledMethods: ["passkey"],
    createDatabase: async () => app.database
  })

  expect((await laterApp.auth.getUser(userId)).passkeyOnly).toBe(true)
  expect(await laterApp.auth.getUserPasskeyCount(userId)).toBe(1)

  const visitor = laterApp.openBrowser()
  expect(await visitor.run("sign_in", { emailAddress, password })).toBe("passkey_required")

  expect(await visitor.run("start_email_code_signin", { emailAddress })).toBe("passkey_required")

  expect(await signInWithOAuth(laterApp, visitor, { id: "1", emailAddress })).toBe(
    "passkey_required"
  )

  // The state is still there when passkeys are turned on again.
  await laterApp.auth.cleanDatabase()
  await createTestApp({ ...everything, createDatabase: async () => app.database })
  expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(10)
  await expectOk(signInWithPasskey(app, app.openBrowser(), passkey))
})

const databases = [
  ["SQLite", createSQLiteDatabase, {}],
  ["SQLite with other names", createSQLiteDatabase, { plural: true, camelCase: true }],
  ["D1", createDrizzleD1Database, {}],
  ["Postgres", createDrizzlePostgresDatabase, {}],
  ["Postgres with other names", createDrizzlePostgresDatabase, { plural: true, camelCase: true }]
] as const

const configs: { config: string; options: TestAppOptions }[] = [
  { config: "no passkeys", options: { methods: otherMethods } },
  { config: "ordinary passkeys", options: { methods: allMethodsWithOAuth } },
  {
    config: "ordinary passkeys turned off",
    options: { methods: otherMethods, disabledMethods: ["passkey"] }
  }
]

describe.each(
  databases.flatMap(([name, createDatabase, names]) =>
    configs.map(({ config, options }) => ({
      name,
      config,
      createDatabase,
      names,
      withoutPasskeyOnly: { ...everything, ...options, allowPasskeyOnly: false }
    }))
  )
)("with $config ($name)", ({ createDatabase, names, withoutPasskeyOnly }) => {
  test("only the accounts that still need one are refused", async () => {
    const app = await createTestApp({ ...everything, createDatabase, names })
    const browser = app.openBrowser()
    await signUp(app, browser)
    const otherEmailAddress = "other@example.com"
    await signUp(app, app.openBrowser(), { emailAddress: otherEmailAddress })
    const passkey = createPasskey()
    await registerPasskey(app, browser, passkey)
    await generateRecoveryCodes(app, browser)
    await updatePasskeyOnly(app, browser, passkey, true)

    const laterApp = await createTestApp({
      ...withoutPasskeyOnly,
      names,
      createDatabase: async () => app.database
    })

    const visitor = laterApp.openBrowser()
    expect(await visitor.run("sign_in", { emailAddress, password })).toBe("passkey_required")

    expect(await visitor.run("start_email_code_signin", { emailAddress })).toBe("passkey_required")

    expect(await signInWithOAuth(laterApp, visitor, { id: "1", emailAddress })).toBe(
      "passkey_required"
    )

    // Each refusal says why.
    expect(laterApp.logs.filter(({ type }) => type.includes("error"))).toEqual(
      Array.from({ length: 3 }, () =>
        expect.objectContaining({
          type: "action_internal_error",
          message: expect.stringContaining(
            "createAuth doesn't have passkey: { allowPasskeyOnly: true }"
          )
        })
      )
    )

    await expectOk(visitor.run("sign_in", { emailAddress: otherEmailAddress, password }))

    expect(
      await signInWithOAuth(laterApp, laterApp.openBrowser(), {
        id: "2",
        emailAddress: otherEmailAddress
      })
    ).toBe("ok")

    await app.database.query("UPDATE user SET passkey_only = FALSE")
    await expectOk(visitor.run("sign_in", { emailAddress, password }))
    await app.database.close()
  })

  test("everything else works without the column", async () => {
    const app = await createTestApp({ ...withoutPasskeyOnly, createDatabase, names })
    const recorded = recordSteps()
    let browser = app.openBrowser()
    const userId = await signUp(app, browser)
    expect((await app.auth.getUser(userId)).passkeyOnly).toBe(false)
    await expectOk(browser.run("set_username", { username }))
    await expectOk(app.openBrowser().run("sign_in", { username, password }))

    const emailBrowser = app.openBrowser()
    await expectOk(emailBrowser.run("start_email_code_signin", { emailAddress }))

    await expectOk(
      emailBrowser.run("verify_email_code_signin_email_code", {
        emailCode: app.lastCode("sendSigninEmailCode")
      })
    )

    await expectOk(emailBrowser.run("start_password_reset", { emailAddress }))

    await expectOk(
      emailBrowser.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    )

    await expectOk(emailBrowser.run("set_password_reset_new_password", { newPassword }))
    browser = emailBrowser
    expect(await signInWithOAuth(app, app.openBrowser(), { id: "1", emailAddress })).toBe("ok")

    if (withoutPasskeyOnly.methods?.includes("passkey")) {
      const passkey = createPasskey()
      const passkeyId = await registerPasskey(app, browser, passkey)
      await expectOk(browser.run("rename_passkey", { passkeyId, passkeyName: "Phone" }))
      await expectOk(signInWithPasskey(app, app.openBrowser(), passkey))
      await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
      await verifyIdentityWithPasskey(app, browser, passkey)
      await expectOk(browser.run("confirm_passkey_deletion"))
      expect(await app.auth.getUserPasskeyCount(userId)).toBe(0)
    }

    await expectOk(browser.run("start_password_update"))

    await expectOk(browser.run("verify_password_update_user_password", { password: newPassword }))

    await expectOk(browser.run("set_password_update_new_password", { newPassword: null }))
    await expectOk(browser.run("start_username_update"))
    await verifyIdentityWithEmailCode(app, browser)
    await expectOk(browser.run("set_username_update_new_username", { newUsername: null }))
    await expectOk(browser.run("start_email_address_update"))
    await verifyIdentityWithEmailCode(app, browser)

    await expectOk(
      browser.run("set_email_address_update_new_email_address", { newEmailAddress: null })
    )

    expect(await signInWithOAuth(app, app.openBrowser(), { id: "1", emailAddress })).toBe("ok")
    await expectOk(browser.run("start_account_deletion"))
    expect(await verifyIdentityWithOAuth(app, browser, { id: "1" })).toBe("ok")
    await expectOk(browser.run("confirm_account_deletion"))
    await app.auth.cleanDatabase()
    expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])

    const statements = [...recorded.getSingleSteps(), ...recorded.getTransactions().flat()]
      // Names of actions are only values.
      .map((step) => getStatement(step).replace(/'[^']*'/g, "''"))

    recorded.restore()

    // The column is only named in a way that also works without it.
    const optional =
      /COALESCE\(passkey_only, FALSE\)|\(SELECT CAST\(NULL AS BOOLEAN\) AS passkey_only\b/g

    expect(
      statements.filter((statement) =>
        /passkey_only|recovery/.test(statement.replace(optional, ""))
      )
    ).toEqual([])

    await app.database.close()
  })
})

test("recovery codes are stored hashed and stay out of the logs", async () => {
  const app = await createTestApp({
    ...everything,
    logs: { actionResult: true, requestEmail: true, requestEvent: true }
  })

  const { browser, passkey, userId, recoveryCodes } = await createAccount(app)
  expect(recoveryCodes).toHaveLength(10)
  expect(new Set(recoveryCodes).size).toBe(10)
  expect(recoveryCodes.every((code) => /^[A-HJ-NP-Z2-9]{24}$/.test(code))).toBe(true)

  // Verify recovery codes are stored as raw SHA-256 hashes (never plaintext) and generated via CSPRNG.
  const storedHashes = (await app.database.query("SELECT code_hash FROM recovery_code")).map(
    (row) => Buffer.from(row.code_hash as Uint8Array).toString("hex")
  )

  const expectedHashes = recoveryCodes.map((code) =>
    createHash("sha256").update(code).digest("hex")
  )

  expect(storedHashes.sort()).toEqual(expectedHashes.sort())

  await expectOk(
    app.openBrowser().run("start_account_recovery", { recoveryCode: recoveryCodes[0]! })
  )

  const getRandomValuesSpy = vi.spyOn(crypto, "getRandomValues")
  const newCodes = await generateRecoveryCodes(app, browser, passkey)

  const fifteenByteCalls = getRandomValuesSpy.mock.calls.filter(
    ([buffer]) => buffer instanceof Uint8Array && buffer.byteLength === 15
  )

  expect(fifteenByteCalls).toHaveLength(10)
  getRandomValuesSpy.mockRestore()
  expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(10)
  // Replacing the codes also ends a recovery that used an old one.
  expect(await app.database.countOperations("account_recovery")).toBe(0)

  expect(
    await app.openBrowser().run("start_account_recovery", { recoveryCode: recoveryCodes[1]! })
  ).toBe("incorrect_recovery_code")

  const written = JSON.stringify([app.logs, app.emails])

  for (const code of [...recoveryCodes, ...newCodes]) {
    expect(written).not.toContain(code)
  }

  expect(written).toContain("recovery_code_generation_completed")
  expect(written).toContain("account_recovery_started")
  expect(written).toContain('"account_recovery_code_verification_failed"')
  expect(app.emails.at(-1)!.type).toBe("sendRecoveryCodesGeneratedNotificationEmail")
})

test("generating codes needs verification, and a passkey when only passkeys are allowed", async () => {
  const app = await createTestApp(everything)
  const { browser, passkey, userId } = await createAccount(app)
  await expectOk(browser.run("start_recovery_code_generation"))
  expect(await browser.run("confirm_recovery_code_generation")).toBe("identity_not_verified")
  expect(await browser.run("issue_identity_verification_email_code")).toBe("passkey_required")
  await verifyIdentityWithPasskey(app, browser, passkey)
  await expectOk(browser.run("cancel_recovery_code_generation"))
  expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(10)
})

test("a code isn't spent on an account that has another way in", async () => {
  const app = await createTestApp(everything)
  const { recoveryCodes, userId } = await createAccount(app, false)

  expect(
    await app.openBrowser().run("start_account_recovery", { recoveryCode: recoveryCodes[0]! })
  ).toBe("account_recovery_not_available")

  expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(10)
})

test("guessing codes is limited for each IP address", async () => {
  const app = await createTestApp({ ...everything, rateLimit: "database" })
  const headers = { "X-Real-IP": "203.0.113.1" }
  const guess = { recoveryCode: "A".repeat(24) }

  for (let index = 0; index < 5; index++) {
    expect(await app.openBrowser({ headers }).run("start_account_recovery", guess)).toBe(
      "incorrect_recovery_code"
    )
  }

  expect(await app.openBrowser({ headers }).run("start_account_recovery", guess)).toBe(
    "rate_limited"
  )

  const otherHeaders = { "X-Real-IP": "203.0.113.2" }

  expect(
    await app.openBrowser({ headers: otherHeaders }).run("start_account_recovery", guess)
  ).toBe("incorrect_recovery_code")
})

test("guessing codes from one IPv6 network counts as one IP address", async () => {
  const app = await createTestApp({ ...everything, rateLimit: "database" })

  const guess = (clientIPAddress: string) =>
    app
      .openBrowser({ headers: { "X-Real-IP": clientIPAddress } })
      .run("start_account_recovery", { recoveryCode: "A".repeat(24) })

  for (let index = 0; index < 5; index++) {
    expect(await guess(`2001:db8:1:2::${index}`)).toBe("incorrect_recovery_code")
  }

  expect(await guess("2001:db8:1:2:3:4:5:6")).toBe("rate_limited")
  expect(await guess("2001:db8:1:3::1")).toBe("incorrect_recovery_code")
})

describe("account recovery", () => {
  async function startRecovery(app: TestApp) {
    const account = await createAccount(app)
    const visitor = app.openBrowser()

    await expectOk(
      visitor.run("start_account_recovery", { recoveryCode: account.recoveryCodes[0]! })
    )

    return { ...account, visitor }
  }

  test("can't be used as a signed-in session", async () => {
    const app = await createTestApp(everything)
    const { visitor } = await startRecovery(app)

    visitor.cookies.set(
      "__Host-session_token",
      visitor.cookies.get("__Host-account_recovery_session_token")!
    )

    expect(await visitor.run("start_account_deletion")).toBe("invalid_session_token")
  })

  test("signs in for as long as the session option says", async () => {
    const app = await createTestApp({ ...everything, session: { expiresIn: 60 * 60 * 24 * 30 } })
    const { visitor } = await startRecovery(app)
    await registerAccountRecoveryPasskey(app, visitor, createPasskey())
    await expectOk(visitor.run("set_account_recovery_passkey_name", { passkeyName: "New laptop" }))

    const { session } = await app.auth.validateRequestSessionToken(visitor.openPage())

    expect(session.expiresAt.getTime() - session.createdAt.getTime()).toBe(1000 * 60 * 60 * 24 * 30)
  })

  test("needs a passkey that works", async () => {
    const app = await createTestApp(everything)
    const { visitor, passkey } = await startRecovery(app)

    const sign = async (key: TestPasskey, challenge?: Uint8Array) => {
      const activeChallenge =
        challenge ??
        (await app.auth.validateRequestAccountRecoverySessionToken(visitor.openPage()))
          .accountRecoverySession.passkeyVerificationChallenge

      const { webauthnCredentialId: _, ...signature } = key.sign(activeChallenge)
      return signature
    }

    const verify = "verify_account_recovery_passkey_webauthn_signature"
    expect(await visitor.run(verify, await sign(passkey))).toBe("webauthn_credential_not_set")

    expect(
      await visitor.run(
        "set_account_recovery_passkey_webauthn_credential",
        await createAccountRecoveryPasskeyCredential(app, visitor, passkey)
      )
    ).toBe("webauthn_credential_id_already_used")

    const [brokenPasskey, newPasskey] = [createPasskey(), createPasskey()]

    for (const key of [brokenPasskey, newPasskey]) {
      await expectOk(
        visitor.run(
          "set_account_recovery_passkey_webauthn_credential",
          await createAccountRecoveryPasskeyCredential(app, visitor, key)
        )
      )
    }

    expect(await visitor.run(verify, await sign(brokenPasskey))).toBe("invalid_webauthn_signature")

    expect(await visitor.run(verify, await sign(newPasskey, new Uint8Array(32)))).toBe(
      "invalid_webauthn_client_data_json"
    )

    await expectOk(visitor.run(verify, await sign(newPasskey)))
    expect(await visitor.run(verify, await sign(newPasskey))).toBe("passkey_already_verified")

    expect(
      await visitor.run(
        "set_account_recovery_passkey_webauthn_credential",
        createPasskey().createCredential()
      )
    ).toBe("passkey_already_verified")

    expect(await visitor.run("set_account_recovery_passkey_name", { passkeyName: "" })).toBe(
      "invalid_passkey_name"
    )
  })

  test("finishes once when sent four times at once", async () => {
    const app = await createTestApp(everything)
    const { visitor, userId } = await startRecovery(app)
    await registerAccountRecoveryPasskey(app, visitor, createPasskey())

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        visitor.run("set_account_recovery_passkey_name", { passkeyName: "New" })
      )
    )

    expect(results.filter((result) => result === "ok")).toHaveLength(1)
    expect(results).not.toContain("unexpected_error")
    expect(await app.auth.getUserPasskeyCount(userId)).toBe(1)
    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(10)
    expect(await app.database.count("session")).toBe(1)
  })

  test("changes nothing when cancelled, and keeps the code used", async () => {
    const app = await createTestApp(everything)
    const { visitor, browser, passkey, userId } = await startRecovery(app)
    await expectOk(visitor.run("cancel_account_recovery"))
    expect(visitor.cookies.size).toBe(0)
    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(9)
    expect(await getUserId(app, browser)).toBe(userId)
    await expectOk(signInWithPasskey(app, app.openBrowser(), passkey))
  })

  test("expires after an hour", async () => {
    advanceTime(0)
    const app = await createTestApp(everything)
    const { visitor } = await startRecovery(app)
    advanceTime(hour - minute)

    await expectOk(
      visitor.run(
        "set_account_recovery_passkey_webauthn_credential",
        await createAccountRecoveryPasskeyCredential(app, visitor)
      )
    )

    advanceTime(minute)

    expect(
      await visitor.run(
        "set_account_recovery_passkey_webauthn_credential",
        createPasskey().createCredential()
      )
    ).toBe("invalid_account_recovery_session_token")
  })

  test("ends when passkey-only sign-in is turned off", async () => {
    const app = await createTestApp(everything)
    const { visitor, browser, passkey } = await startRecovery(app)
    await registerAccountRecoveryPasskey(app, visitor, createPasskey())
    await updatePasskeyOnly(app, browser, passkey, false)

    expect(await visitor.run("set_account_recovery_passkey_name", { passkeyName: "New" })).toBe(
      "invalid_account_recovery_session_token"
    )
  })
})
