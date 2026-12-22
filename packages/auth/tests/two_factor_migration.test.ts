import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { type AuthDatabaseNames, type Dialect, renameColumn } from "../src/database_names"
import type { TwoFactorMethod } from "../src/index"
import { generateSQL } from "../src/schema"
import {
  advanceTime,
  createTestApp,
  expectOk,
  minute,
  password,
  signUp,
  type TestApp,
  type TestAppOptions,
  getTwoFactorDeletionValues
} from "./helpers/app"
import {
  type CreateTestDatabase,
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase
} from "./helpers/databases"
import {
  getTOTP,
  getTwoFactorMethods,
  verifySecondStep,
  verifyTwoFactorRegistration
} from "./helpers/two_factor"

const databaseGuide = join(import.meta.dirname, "../../../apps/docs/content/docs/database.mdx")

// What people copy from the guide.
async function readGuide(dialect: Dialect): Promise<{ migration: string[]; check: string }> {
  const [, section] = (await readFile(databaseGuide, "utf8")).split(
    "## Move accounts to more than one method"
  )

  const [sqlite, postgresql, check] = [...section!.matchAll(/```sql\n([^`]*)```/g)].map(([, sql]) =>
    sql!.replaceAll('"', "")
  )

  return {
    migration: (dialect === "sqlite" ? sqlite! : postgresql!).split("--> statement-breakpoint"),
    check: check!
  }
}

const databases: {
  name: string
  dialect: Dialect
  createDatabase: CreateTestDatabase
}[] = [
  { name: "SQLite", dialect: "sqlite", createDatabase: createSQLiteDatabase },
  { name: "D1", dialect: "sqlite", createDatabase: createDrizzleD1Database },
  { name: "Postgres", dialect: "postgresql", createDatabase: createDrizzlePostgresDatabase }
]

const everyName: Required<AuthDatabaseNames>[] = [
  { plural: false, camelCase: false },
  { plural: false, camelCase: true },
  { plural: true, camelCase: false },
  { plural: true, camelCase: true }
]

const totpMethods: TwoFactorMethod[] = ["email_code", "phone_code", "totp"]
const codeMethods: TwoFactorMethod[] = ["email_code", "phone_code"]

describe.each(
  databases.flatMap((database) =>
    everyName.flatMap((names) =>
      [true, false].map((withTOTP) => ({ ...database, names, withTOTP, ...names }))
    )
  )
)("$name, plural: $plural, camelCase: $camelCase, TOTP: $withTOTP", (options) => {
  const { dialect, names, withTOTP } = options
  const methods = withTOTP ? totpMethods : codeMethods
  let app: TestApp

  const appOptions: TestAppOptions = {
    methods: ["password"],
    phoneNumber: true,
    username: true,
    twoFactor: { methods, allowRememberDevice: true },
    rateLimit: false
  }

  beforeEach(async () => {
    app = await createTestApp({
      ...appOptions,
      createDatabase: options.createDatabase,
      names
    })
  })

  afterEach(() => app.database.close())

  // The table isn't one of ours any more, so its name has to be spelled out.
  const run = async (statement: string) =>
    await app.database.query(
      statement
        .replaceAll("totp_credential", names.plural ? "totp_credentials" : "totp_credential")
        .replaceAll(
          "two_factor_user_id_method_index",
          names.plural ? "two_factors_user_id_method_index" : "two_factor_user_id_method_index"
        )
    )

  // Puts back the tables from before, with what an account had in them.
  async function restorePreviousTables(): Promise<void> {
    const [bytes, time] = dialect === "sqlite" ? ["BLOB", "INTEGER"] : ["BYTEA", "BIGINT"]
    await run("ALTER TABLE user ADD COLUMN two_factor_method TEXT")

    await run(
      "UPDATE user SET two_factor_method = (SELECT method FROM two_factor WHERE two_factor.user_id = user.id)"
    )

    if (withTOTP) {
      await run(`CREATE TABLE totp_credential (
id TEXT NOT NULL PRIMARY KEY,
user_id TEXT NOT NULL UNIQUE REFERENCES user(id) ON DELETE CASCADE,
key ${bytes} NOT NULL,
last_used_time_step INTEGER NOT NULL,
created_at ${time} NOT NULL
)`)

      await run(
        "INSERT INTO totp_credential (id, user_id, key, last_used_time_step, created_at) SELECT id, user_id, key, last_used_time_step, created_at FROM two_factor WHERE method = 'totp'"
      )
    }

    await run("DROP TABLE two_factor")
    await run("ALTER TABLE user DROP COLUMN two_factor_enabled")
  }

  async function migrate(): Promise<void> {
    const { migration } = await readGuide(dialect)

    for (const statement of migration) {
      if (withTOTP) {
        await run(statement)
      } else if (!statement.includes("totp_credential")) {
        // What the guide says to leave out.
        await run(statement.replace(/ {5}(key|last_used_time_step) .*\n/g, ""))
      }
    }
  }

  async function createAccount(name: string, index: number, method: TwoFactorMethod | null) {
    const browser = app.openBrowser()
    const emailAddress = `${name}@example.com`
    const userId = await signUp(app, browser, { emailAddress })

    await app.database.query(
      `UPDATE user SET phone_number = '+1415555010${index}' WHERE id = '${userId}'`
    )

    if (method === null) {
      return { browser, userId, emailAddress, totpKey: "", recoveryCodes: [] }
    }

    await expectOk(browser.run("start_two_factor_registration"))
    await expectOk(browser.run("issue_identity_verification_email_code"))

    await expectOk(
      browser.run("verify_identity_verification_email_code", {
        emailCode: app.lastCode("sendIdentityVerificationEmailCode")
      })
    )

    const { totpKey, recoveryCodes } = await verifyTwoFactorRegistration(app, browser, method)
    return { browser, userId, emailAddress, totpKey, recoveryCodes: recoveryCodes! }
  }

  test("the guide keeps every method", async () => {
    const accounts = []

    for (const [index, method] of [...methods, null].entries()) {
      accounts.push({ method, ...(await createAccount(method ?? "nothing", index, method)) })
    }

    advanceTime(minute)

    // One is remembered, one is waiting for the second step and one is about to turn it off.
    const [{ browser: deletingBrowser, emailAddress }] = accounts as [(typeof accounts)[number]]
    const rememberedBrowser = app.openBrowser()
    const pendingBrowser = app.openBrowser()

    for (const browser of [rememberedBrowser, pendingBrowser]) {
      expect(await browser.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
    }

    await expectOk(
      verifySecondStep(app, rememberedBrowser, "email_code", "", { rememberDevice: true })
    )

    await expectOk(rememberedBrowser.run("sign_out"))

    await expectOk(
      deletingBrowser.run("start_two_factor_deletion", { twoFactorMethod: "email_code" })
    )

    // An authenticator code can't be used again after the migration.
    const totpAccount = accounts.find(({ method }) => method === "totp")
    const usedTOTP = totpAccount && getTOTP(totpAccount.totpKey)

    if (totpAccount && usedTOTP) {
      const browser = app.openBrowser()
      await browser.run("sign_in", { emailAddress: totpAccount.emailAddress, password })
      await expectOk(browser.run("verify_two_factor_verification_totp", { totp: usedTOTP }))
    }

    const readCredentials = async () =>
      await run(
        `SELECT id, user_id${withTOTP ? ", key, last_used_time_step" : ""}, created_at FROM two_factor WHERE method = 'totp'`
      )

    const credentials = await readCredentials()
    expect(credentials).toHaveLength(withTOTP ? 1 : 0)
    const recoveryCodeCount = await app.database.count("recovery_code")
    await restorePreviousTables()

    expect(await app.openBrowser().run("sign_in", { emailAddress, password })).toBe(
      "unexpected_error"
    )

    await migrate()
    expect(await app.database.countOrphans()).toBe(0)
    app.logs.length = 0

    for (const { method, userId } of accounts) {
      expect(await getTwoFactorMethods(app, userId)).toEqual(method === null ? [] : [method])
    }

    expect(await readCredentials()).toEqual(credentials)
    expect(await app.database.count("two_factor")).toBe(methods.length)
    expect(await app.database.count("recovery_code")).toBe(recoveryCodeCount)
    const { check } = await readGuide(dialect)
    expect(await app.database.query(check)).toEqual([])

    if (totpAccount && usedTOTP) {
      const browser = app.openBrowser()
      const values = { emailAddress: totpAccount.emailAddress, password }
      expect(await browser.run("sign_in", values)).toBe("two_factor_required")

      expect(await browser.run("verify_two_factor_verification_totp", { totp: usedTOTP })).toBe(
        "incorrect_totp"
      )
    }

    await expectOk(rememberedBrowser.run("sign_in", { emailAddress, password }))
    await expectOk(verifySecondStep(app, pendingBrowser, "email_code", ""))

    expect(
      await deletingBrowser.run(
        "confirm_two_factor_deletion",
        getTwoFactorDeletionValues(deletingBrowser)
      )
    ).toBe("invalid_two_factor_deletion_session_token")

    advanceTime(minute)

    for (const { method, totpKey, emailAddress, recoveryCodes } of accounts) {
      const browser = app.openBrowser()
      const result = await browser.run("sign_in", { emailAddress, password })
      expect(result).toBe(method === null ? "ok" : "two_factor_required")

      if (method === null) {
        continue
      }

      await expectOk(verifySecondStep(app, browser, method, totpKey))
      const recoveryBrowser = app.openBrowser()
      await recoveryBrowser.run("sign_in", { emailAddress, password })

      await expectOk(
        recoveryBrowser.run("verify_two_factor_verification_recovery_code", {
          recoveryCode: recoveryCodes[0]!
        })
      )
    }

    expect(app.logs.filter(({ type }) => type.includes("error"))).toEqual([])
  })

  test("an authenticator app without a key still needs a recovery code", async () => {
    if (!withTOTP) {
      return
    }

    const { userId, emailAddress, recoveryCodes } = await createAccount("totp", 0, "totp")
    await restorePreviousTables()
    await run("DELETE FROM totp_credential")
    await migrate()
    const { check } = await readGuide(dialect)
    expect(await app.database.query(check)).toEqual([{ id: userId }])

    const browser = app.openBrowser()
    expect(await browser.run("sign_in", { emailAddress, password })).toBe("two_factor_required")

    expect(await browser.run("verify_two_factor_verification_totp", { totp: "000000" })).toBe(
      "recovery_code_required"
    )

    await expectOk(
      browser.run("verify_two_factor_verification_recovery_code", {
        recoveryCode: recoveryCodes[0]!
      })
    )
  })

  test("the guide creates the table and columns of a new app", async () => {
    await restorePreviousTables()
    await migrate()

    const sql = generateSQL({
      dialect,
      ...names,
      authMethods: { password: true, passkey: false, signinCode: false, oauth: false },
      passkeyOnly: false,
      twoFactor: true,
      twoFactorTOTP: withTOTP,
      emailAddress: true,
      phoneNumber: true,
      username: true,
      ipCountry: false,
      rateLimitsInDatabase: false
    })

    const indexName = renameColumn(
      `two_factor${names.plural ? "s" : ""}_user_id_method_index`,
      names
    )

    expect(sql).toContain(indexName)

    if (dialect === "sqlite") {
      // Table and index names are in capitals, or they would be renamed.
      const indexes = await app.database.query(
        `SELECT NAME AS name FROM SQLITE_MASTER WHERE TYPE = 'index' AND NAME = '${indexName}'`
      )

      expect(indexes).toEqual([{ name: indexName }])
    } else {
      const indexes = await app.database.query(
        `SELECT INDEXNAME AS name FROM PG_INDEXES WHERE INDEXNAME = '${indexName}'`
      )

      expect(indexes).toEqual([{ name: indexName }])
    }

    const insert = (id: string, method: string) =>
      app.database.query(
        `INSERT INTO two_factor (id, user_id, method, created_at) VALUES ('${id}', '${userId}', '${method}', 0)`
      )

    const { userId } = await createAccount("new", 0, null)
    await insert("a", "email_code")
    await insert("b", "phone_code")
    await expect(insert("c", "phone_code")).rejects.toThrow()
    await expect(insert("a", "totp")).rejects.toThrow()

    await expect(app.database.query("UPDATE user SET two_factor_enabled = NULL")).rejects.toThrow()

    await app.database.query("DELETE FROM user")
    expect(await app.database.count("two_factor")).toBe(0)
  })
})
