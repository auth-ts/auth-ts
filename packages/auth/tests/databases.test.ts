import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest"
import { createAuth, InvalidApplicationActionSessionTokenError } from "../src/index"
import {
  advanceTime,
  allMethodsWithOAuth,
  connectOAuthAccount,
  createPasskeyRegistrationCredential,
  createTestApp,
  day,
  expectOk,
  generateRecoveryCodes,
  getSessionDeletionValues,
  getUserId,
  hour,
  newPassword,
  password,
  registerAccountRecoveryPasskey,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startApplicationAction,
  type TestApp,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifyIdentityWithOAuth,
  verifyIdentityWithPasskey,
  signInWithPasskey
} from "./helpers/app"
import {
  type CreateTestDatabase,
  createDrizzleD1Database,
  createDrizzleNodeSQLiteDatabase,
  createDrizzlePostgresDatabase,
  createDrizzleSQLiteProxyDatabase,
  createDrizzleStablePostgresDatabase,
  createDrizzleStableSQLiteProxyDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys
} from "./helpers/databases"
import { createDocumentDatabase } from "./helpers/document_database"
import {
  createMongoDatabase,
  type MongoServer,
  startMongo,
  startMongoTimeout
} from "./helpers/mongo_database"
import { nameIds } from "./helpers/named_ids"
import { createPasskey } from "./helpers/passkey"
import type { IdOption } from "../src/ids"
import {
  createSurrealDatabase,
  hasSurreal,
  startSurreal,
  type SurrealServer
} from "./helpers/surreal_database"

const databases = {
  "sqlAdapter on SQLite": createSQLiteDatabase,
  "sqlAdapter on SQLite without foreign keys": createSQLiteDatabaseWithoutForeignKeys,
  "Drizzle 1.0 on node:sqlite": createDrizzleNodeSQLiteDatabase,
  "Drizzle 1.0 on the SQLite proxy": createDrizzleSQLiteProxyDatabase,
  "Drizzle 0.45 on the SQLite proxy": createDrizzleStableSQLiteProxyDatabase,
  "Drizzle on Cloudflare D1": createDrizzleD1Database,
  "Drizzle 1.0 on Postgres": createDrizzlePostgresDatabase,
  "Drizzle 0.45 on Postgres": createDrizzleStablePostgresDatabase
}

const names = [
  { plural: false, camelCase: false, sessions: "session" },
  { plural: true, camelCase: true, sessions: "sessions" },
  { plural: true, camelCase: false, sessions: "sessions" },
  { plural: false, camelCase: true, sessions: "session" }
]

let app: TestApp | null = null

afterEach(async () => {
  await app?.database.close()
  app = null
})

let mongo: MongoServer | null = null
let surreal: SurrealServer | null = null

beforeAll(async () => {
  mongo = await startMongo()
  surreal = hasSurreal ? await startSurreal() : null
}, startMongoTimeout)

afterAll(async () => {
  await mongo?.stop()
  surreal?.process.kill()
})

// These name their records themselves.
const documentDatabases: Record<string, CreateTestDatabase> = {
  "documents in memory": createDocumentDatabase,
  MongoDB: ({ id }) => createMongoDatabase(mongo!, id),
  ...(hasSurreal && { SurrealDB: ({ id }) => createSurrealDatabase(surreal!, id) })
}

let idCount = 0

// The names of the cookies have the IDs of sessions in them, whatever an app puts there.
const createCustomId: IdOption = (table) => `${table}_=; é${(idCount += 1)}`

const mixedIds: IdOption = {
  default: createCustomId,
  user: "integer",
  passkey: "uuid",
  oauthAccount: "integer",
  twoFactor: "integer"
}

const ids: Record<string, IdOption | undefined> = {
  random: undefined,
  integer: "integer",
  uuid: "uuid",
  custom: createCustomId,
  "custom UUIDs": { type: "uuid", generate: () => crypto.randomUUID().toUpperCase() },
  mixed: mixedIds,
  // The other way around.
  "integers in everything but users": { default: "integer", user: createCustomId }
}

const cases: {
  name: string
  sessions: string
  createDatabase: CreateTestDatabase
  options: { plural: boolean; camelCase: boolean }
  ids: string
}[] = [
  ...Object.entries(databases).flatMap(([name, createDatabase]) => [
    ...names.map(({ sessions, ...options }) => ({
      name,
      sessions,
      createDatabase: createDatabase as CreateTestDatabase,
      options,
      ids: "random"
    })),
    ...Object.keys(ids)
      .slice(1)
      .map((ids, index) => {
        const { sessions, ...options } = names[index % names.length]!
        return { name, sessions, createDatabase, options, ids }
      })
  ]),
  ...Object.entries(documentDatabases).flatMap(([name, createDatabase]) =>
    Object.keys(ids)
      // MongoDB and SurrealDB have nothing here that counts up.
      .filter((ids) => name === "documents in memory" || !/integer|mixed/.test(ids))
      .map((ids) => ({
        name,
        sessions: "session",
        createDatabase,
        options: { plural: false, camelCase: false },
        ids
      }))
  )
]

describe.each(cases)(
  "$name, plural: $options.plural, camelCase: $options.camelCase, IDs: $ids",
  ({ createDatabase, options, sessions, ids: idsName }) => {
    const id = ids[idsName]

    test("runs every flow", async () => {
      app = await createTestApp({
        methods: allMethodsWithOAuth,
        createDatabase,
        names: options,
        id,
        applicationActions: ["export_data"],
        clientIPCountryHeader: "CF-IPCountry"
      })

      expect(await app.database.tables()).toContain(sessions)
      const emailAddress = "user@example.com"
      const newEmailAddress = "new@example.com"
      const browser = app.openBrowser()
      const userId = await signUp(app, browser)

      expect(await app.openBrowser().run("start_signup", { emailAddress })).toBe(
        "email_address_already_used"
      )

      const passkey = createPasskey()
      const passkeyId = await registerPasskey(app, browser, passkey)
      await expectOk(signInWithPasskey(app, app.openBrowser(), passkey))

      const codeBrowser = app.openBrowser()
      await expectOk(codeBrowser.run("start_email_code_signin", { emailAddress }))

      // Confirming it's you used the first of the 5 attempts.
      for (let index = 0; index < 4; index++) {
        const result = await codeBrowser.run("verify_email_code_signin_email_code", {
          emailCode: "A"
        })

        expect(result).toBe("incorrect_email_code")
      }

      const emailCode = app.lastCode("sendSigninEmailCode")

      expect(await codeBrowser.run("verify_email_code_signin_email_code", { emailCode })).toBe(
        "rate_limited"
      )

      advanceTime(5 * 60 * 1000)
      await expectOk(codeBrowser.run("verify_email_code_signin_email_code", { emailCode }))

      await expectOk(browser.run("start_email_address_update"))
      await expectOk(browser.run("verify_email_address_update_user_password", { password }))
      await expectOk(browser.run("set_email_address_update_new_email_address", { newEmailAddress }))

      await expectOk(
        browser.run("verify_email_address_update_new_email_address_verification_code", {
          verificationCode: app.lastCode(
            "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail"
          )
        })
      )

      const exportData = { action: "export_data", operationId: "a" }
      await startApplicationAction(app, browser, "replaced")
      await startApplicationAction(app, browser, "a")

      await expectOk(
        browser.run("verify_application_action_user_password", { operationId: "a", password })
      )

      await app.auth.completeApplicationAction(browser.submitPage(), exportData)

      await expect(
        app.auth.completeApplicationAction(browser.submitPage(), exportData)
      ).rejects.toThrow(InvalidApplicationActionSessionTokenError)

      await expectOk(browser.run("start_password_update"))
      await expectOk(browser.run("verify_password_update_user_password", { password }))
      await expectOk(browser.run("set_password_update_new_password", { newPassword }))

      await expectOk(browser.run("start_password_reset", { emailAddress: newEmailAddress }))

      await expectOk(
        browser.run("verify_password_reset_email_code", {
          emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
        })
      )

      await expectOk(browser.run("set_password_reset_new_password", { newPassword: password }))

      const signinBrowser = app.openBrowser({
        headers: {
          "X-Real-IP": "203.0.113.1",
          "CF-IPCountry": "US",
          "User-Agent": "Test browser"
        }
      })

      await expectOk(signinBrowser.run("sign_in", { emailAddress: newEmailAddress, password }))
      await expectOk(signinBrowser.run("sign_out_all_devices"))
      expect(await app.database.count("session")).toBe(0)
      await expectOk(browser.run("sign_in", { emailAddress: newEmailAddress, password }))

      advanceTime(5 * 60 * 1000)
      await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
      await verifyIdentityWithEmailCode(app, browser)
      await expectOk(browser.run("confirm_passkey_deletion"))
      expect(await app.auth.getUserPasskeyCount(userId)).toBe(0)

      advanceTime(5 * 60 * 1000)
      app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }
      expect(await connectOAuthAccount(app, browser)).toBe("ok")
      const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
      const oauthAccountId = oauthAccount!.id
      const oauthBrowser = app.openBrowser()
      expect(await signInWithOAuth(app, oauthBrowser)).toBe("ok")
      advanceTime(hour)
      expect(await app.auth.getOAuthAccessToken(oauthAccountId)).toBe("access-token-3")
      await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
      await verifyIdentityWithEmailCode(app, browser)
      await expectOk(browser.run("confirm_oauth_account_disconnection"))

      for (const emailAddressVerified of [true, false]) {
        const id = String(emailAddressVerified)
        const oauthUser = { id, emailAddress: `${id}@example.com`, emailAddressVerified, name: id }
        expect(await signInWithOAuth(app, oauthBrowser, oauthUser)).toBe("ok")
      }

      expect(await app.database.count("oauth_account")).toBe(2)
      const oauthUserId = await getUserId(app, oauthBrowser)

      expect(await app.auth.getUser(oauthUserId)).toMatchObject({
        emailAddress: null,
        name: "false",
        picture: null
      })

      const [onlyOAuthAccount] = await app.auth.getUserOAuthAccounts(oauthUserId)

      expect(
        await oauthBrowser.run("start_oauth_account_disconnection", {
          oauthAccountId: onlyOAuthAccount!.id
        })
      ).toBe("last_signin_method")

      await expectOk(oauthBrowser.run("start_passkey_registration"))

      expect(await oauthBrowser.run("issue_identity_verification_email_code")).toBe(
        "email_address_not_set"
      )

      expect(await verifyIdentityWithOAuth(app, oauthBrowser, { id: "true" })).toBe(
        "oauth_account_not_connected"
      )

      expect(await verifyIdentityWithOAuth(app, oauthBrowser, { id: "false" })).toBe("ok")

      await expectOk(
        oauthBrowser.run(
          "set_passkey_registration_passkey_webauthn_credential",
          await createPasskeyRegistrationCredential(app, oauthBrowser)
        )
      )

      await expectOk(
        oauthBrowser.run("set_passkey_registration_passkey_name", { passkeyName: "Laptop" })
      )

      await expectOk(oauthBrowser.run("start_email_address_update"))
      expect(await verifyIdentityWithOAuth(app, oauthBrowser, { id: "false" })).toBe("ok")

      await expectOk(
        oauthBrowser.run("set_email_address_update_new_email_address", {
          newEmailAddress: "added@example.com"
        })
      )

      await expectOk(
        oauthBrowser.run("verify_email_address_update_new_email_address_verification_code", {
          verificationCode: app.lastCode(
            "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail"
          )
        })
      )

      expect((await app.auth.getUser(oauthUserId)).emailAddress).toBe("added@example.com")

      await expectOk(browser.run("start_signup", { emailAddress }))
      advanceTime(hour)
      await app.auth.cleanDatabase()
      expect(await app.database.countOperations("signup")).toBe(0)

      await expectOk(signinBrowser.run("sign_in", { emailAddress: newEmailAddress, password }))
      const [session] = await app.auth.getUserSessions(userId)

      expect(session).toMatchObject({
        createdAt: session!.updatedAt,
        ipAddress: "203.0.113.1",
        ipCountry: "US",
        userAgent: "Test browser"
      })

      await expectOk(browser.run("start_session_deletion", { sessionId: session!.id }))

      await expectOk(browser.run("verify_session_deletion_user_password", { password }))

      await expectOk(browser.run("confirm_session_deletion", getSessionDeletionValues(browser)))

      expect(await signinBrowser.run("sign_out")).toBe("invalid_session_token")
      await expectOk(browser.run("start_session_deletion", { allOtherDevices: true }))
      await verifyIdentityWithEmailCode(app, browser)

      await expectOk(browser.run("confirm_session_deletion", getSessionDeletionValues(browser)))

      expect(await app.auth.getUserSessions(userId)).toHaveLength(1)

      await expectOk(browser.run("start_account_deletion"))
      await expectOk(browser.run("verify_account_deletion_user_password", { password }))
      await expectOk(browser.run("confirm_account_deletion"))
      expect(await app.database.count("user")).toBe(2)
      expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])
    })
  }
)

describe.each(cases)(
  "$name, plural: $options.plural, camelCase: $options.camelCase, IDs: $ids",
  ({ createDatabase, options, ids: idsName }) => {
    test("manages every credential", async () => {
      app = await createTestApp({
        methods: allMethodsWithOAuth,
        allowPasskeyOnly: true,
        username: true,
        phoneNumber: true,
        rateLimit: false,
        createDatabase,
        names: options,
        id: ids[idsName]
      })

      const emailAddress = "user@example.com"
      const browser = app.openBrowser()
      const userId = await signUp(app, browser)
      await expectOk(browser.run("set_username", { username: "Davey" }))
      await expectOk(browser.run("start_username_update"))
      await expectOk(browser.run("verify_username_update_user_password", { password }))
      await expectOk(browser.run("set_username_update_new_username", { newUsername: "Codez" }))
      await expectOk(browser.run("start_username_update"))
      await verifyIdentityWithEmailCode(app, browser)
      await expectOk(browser.run("set_username_update_new_username", { newUsername: null }))

      await expectOk(browser.run("start_password_update"))
      await expectOk(browser.run("verify_password_update_user_password", { password }))
      await expectOk(browser.run("set_password_update_new_password", { newPassword: null }))
      await expectOk(browser.run("start_password_update"))
      await verifyIdentityWithEmailCode(app, browser)
      await expectOk(browser.run("set_password_update_new_password", { newPassword }))

      await expectOk(browser.run("start_phone_number_update"))
      await verifyIdentityWithEmailCode(app, browser)

      await expectOk(
        browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: "+14155550123" })
      )

      await expectOk(
        browser.run("verify_phone_number_update_new_phone_number_verification_code", {
          verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
        })
      )

      await expectOk(browser.run("start_phone_number_update"))
      await verifyIdentityWithEmailCode(app, browser)

      await expectOk(
        browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: null })
      )

      const passkey = createPasskey()
      const passkeyId = await registerPasskey(app, browser, passkey)
      await expectOk(browser.run("rename_passkey", { passkeyId, passkeyName: "Laptop" }))
      const recoveryCodes = await generateRecoveryCodes(app, browser)
      await updatePasskeyOnly(app, browser, passkey, true)
      expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(10)

      expect(await app.openBrowser().run("sign_in", { emailAddress, password: newPassword })).toBe(
        "passkey_required"
      )

      const visitor = app.openBrowser()
      await expectOk(visitor.run("start_account_recovery", { recoveryCode: recoveryCodes[0]! }))
      const newPasskey = createPasskey()
      await registerAccountRecoveryPasskey(app, visitor, newPasskey)
      await expectOk(visitor.run("set_account_recovery_passkey_name", { passkeyName: "Phone" }))
      expect(await browser.run("sign_out")).toBe("invalid_session_token")
      expect((await app.auth.getUserPasskeys(userId)).map(({ name }) => name)).toEqual(["Phone"])

      await expectOk(visitor.run("start_email_address_update"))
      await verifyIdentityWithPasskey(app, visitor, newPasskey)

      await expectOk(
        visitor.run("set_email_address_update_new_email_address", { newEmailAddress: null })
      )

      await updatePasskeyOnly(app, visitor, newPasskey, false)

      expect(await app.auth.getUser(userId)).toMatchObject({
        emailAddress: null,
        phoneNumber: null,
        username: null,
        displayUsername: null,
        passkeyOnly: false
      })

      expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])
    })
  }
)

// Each time has a session on either side of it.
test.each(Object.entries({ ...databases, ...documentDatabases }))(
  "the cleanup deletes the right sessions, also after maxAge is lowered, on %s",
  async (_, createDatabase) => {
    advanceTime(0)
    app = await createTestApp({ createDatabase: createDatabase as CreateTestDatabase })
    await app.database.acceptOwnIds()
    const database = nameIds(app.database.database, app.database.ids.session.storage)
    const now = Date.now()
    const maxAge = 30 * day
    const times = { createdAt: new Date(now - 10 * day), updatedAt: new Date(now - 10 * day) }

    const addSession = (id: string, expiresAt: number, createdAt = now - 10 * day) =>
      database.insert("session", {
        values: {
          ...times,
          id,
          userId: "a",
          secretHash: new Uint8Array(1),
          createdAt: new Date(createdAt),
          expiresAt: new Date(expiresAt)
        }
      })

    const addVerification = (sessionId: string, expiresAt: number) =>
      database.insert("verification", {
        values: {
          ...times,
          id: sessionId,
          action: "account_deletion",
          userId: "a",
          sessionId,
          expiresAt: new Date(expiresAt)
        }
      })

    const getSessions = async () =>
      (
        await database.findMany("session", { where: {}, select: ["id"], orderBy: [["id", "asc"]] })
      ).map(({ id }) => id)

    await database.insert("user", { values: { ...times, id: "a" } })
    await addSession("active", now + hour)
    await addSession("expired", now - 2 * hour)
    await addSession("grace", now - 2 * hour + 1)
    await addSession("pending", now - 2 * hour)
    await addVerification("pending", now + 1)
    await addSession("used", now - 2 * hour)
    await addVerification("used", now)
    await addSession("old", now + hour, now - maxAge - 2 * hour)
    await addSession("oldgrace", now + hour, now - maxAge - 2 * hour + 1)
    await addSession("oldpend", now + hour, now - maxAge - 2 * hour)
    await addVerification("oldpend", now + 1)

    await app.auth.cleanDatabase()
    const left = ["active", "grace", "old", "oldgrace", "oldpend", "pending"]
    expect(await getSessions()).toEqual(left)

    const stricterAuth = createAuth({
      database: app.database.database,
      session: { maxAge: maxAge / 1000 },
      password: { reset: { emailAddress: true } },
      emailAddress: { sendCode: async () => {} }
    })

    await stricterAuth.cleanDatabase()
    expect(await getSessions()).toEqual(left.filter((id) => id !== "old"))

    // The verifications and the two-hour delays end.
    advanceTime(1)
    await stricterAuth.cleanDatabase()
    expect(await getSessions()).toEqual(["active"])
    expect(await database.count("verification", { where: {} })).toBe(0)
    expect(await database.count("user", { where: {} })).toBe(1)
  }
)

test("a one-time code can't be used twice at the same moment", async () => {
  for (const createDatabase of [createSQLiteDatabase, createDrizzlePostgresDatabase]) {
    app = await createTestApp({ createDatabase })
    const emailAddress = "user@example.com"
    await signUp(app, app.openBrowser())
    const browser = app.openBrowser()
    await expectOk(browser.run("start_email_code_signin", { emailAddress }))
    const emailCode = app.lastCode("sendSigninEmailCode")

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        browser.run("verify_email_code_signin_email_code", { emailCode })
      )
    )

    expect(results.filter((result) => result === "ok")).toHaveLength(1)
    expect(results).not.toContain("unexpected_error")
    expect(await app.database.count("session")).toBe(2)
    await app.database.close()
  }

  app = null
})
