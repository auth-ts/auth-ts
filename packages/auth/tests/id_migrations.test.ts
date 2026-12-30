import type { SQL } from "drizzle-orm"
import type { PgTransactionConfig } from "drizzle-orm/pg-core"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, test } from "vitest"
import { drizzleAdapter } from "../src/adapters/drizzle"
import type { Dialect } from "../src/database_names"
import { type IdOption, type IdStorage, resolveIds } from "../src/ids"
import { generateDrizzleSchema, generateSQL } from "../src/schema"
import {
  advanceTime,
  copyBrowser,
  createTestApp,
  expectOk,
  getUserId,
  password,
  registerPasskey,
  signUp,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import { type D1, openD1 } from "./helpers/d1"
import {
  type CreateTestDatabase,
  createDrizzlePostgresDatabase,
  createPostgres,
  createDrizzleNodeSQLiteDatabase
} from "./helpers/databases"
import { type DrizzleVersion, generateMigrations } from "./helpers/migrations"
import {
  createD1,
  createOptions,
  databases,
  describeTables,
  type MigratedDatabase
} from "./helpers/option_migrations"
import { createPasskey } from "./helpers/passkey"

const everything = {
  emailAddress: true,
  phoneNumber: true,
  username: true,
  password: true,
  passkey: true,
  signinCode: true,
  oauth: true,
  passkeyOnly: true,
  twoFactor: true,
  twoFactorTOTP: true,
  ipCountry: true,
  rateLimitsInDatabase: true
}

const createId = () => crypto.randomUUID()

// The tables whose IDs the database makes.
const modes: { name: string; id: IdOption; generated: Record<Dialect, number> }[] = [
  { name: "integers", id: "integer", generated: { sqlite: 7, postgresql: 7 } },
  { name: "UUIDs", id: "uuid", generated: { sqlite: 0, postgresql: 7 } },
  { name: "custom text", id: createId, generated: { sqlite: 0, postgresql: 0 } },
  {
    name: "custom UUIDs",
    id: { type: "uuid", generate: createId },
    generated: { sqlite: 0, postgresql: 0 }
  },
  {
    name: "a mix",
    id: { default: "uuid", user: "integer", session: createId },
    generated: { sqlite: 1, postgresql: 6 }
  },
  {
    name: "integers for the users",
    id: { user: "integer" },
    generated: { sqlite: 1, postgresql: 1 }
  }
]

// An app refers to users and sessions from its own tables with columns of the same type.
const appColumns: Record<Dialect, Record<IdStorage, { drizzle: string; sql: string }>> = {
  sqlite: {
    text: { drizzle: "text", sql: "TEXT" },
    uuid: { drizzle: "text", sql: "TEXT" },
    integer: { drizzle: "integer", sql: "INTEGER" }
  },
  postgresql: {
    text: { drizzle: "text", sql: "TEXT" },
    uuid: { drizzle: "uuid", sql: "UUID" },
    integer: { drizzle: "bigint", sql: "BIGINT" }
  }
}

function createSchemas(dialect: Dialect, id: IdOption | undefined) {
  const ids = resolveIds(id, dialect)
  const options = { ...createOptions(everything, dialect, {}), ids }
  const user = appColumns[dialect][ids.user.storage]
  const session = appColumns[dialect][ids.session.storage]

  const column = ({ drizzle }: { drizzle: string }, name: string) =>
    `${drizzle}("${name}"${drizzle === "bigint" ? ', { mode: "bigint" }' : ""})`

  return {
    drizzle: `${generateDrizzleSchema(options)}
export const note = ${dialect === "sqlite" ? "sqliteTable" : "pgTable"}("note", {
  userId: ${column(user, "user_id")}.notNull().references(() => user.id, { onDelete: "cascade" }),
  sessionId: ${column(session, "session_id")}.references(() => session.id, { onDelete: "set null" })
})
`,
    sql: `${generateSQL(options)}
CREATE TABLE note (user_id ${user.sql} NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  session_id ${session.sql} REFERENCES "session"(id) ON DELETE SET NULL);`
  }
}

// The descriptions of the columns leave this out on SQLite.
const generatedIds: Record<Dialect, string> = {
  sqlite: `SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE '%PRIMARY KEY AUTOINCREMENT%' ORDER BY 1`,
  postgresql: `SELECT table_name AS name, identity_generation, column_default FROM information_schema.columns
WHERE table_schema = 'public' AND column_name = 'id' AND (is_identity = 'YES' OR column_default IS NOT NULL) ORDER BY 1`
}

// drizzle-kit 1.0 leaves out NOT NULL. SQLite makes the ID when an integer primary key gets NULL, so
// it's never missing.
async function describeMigratedTables(database: MigratedDatabase, dialect: Dialect) {
  const { columns, ...others } = await describeTables(database, dialect)

  return {
    ...others,
    columns: columns.map((column) =>
      dialect === "sqlite" && column.column === "id" && column.type === "INTEGER"
        ? { ...column, required: 1 }
        : column
    )
  }
}

const versions: DrizzleVersion[] = ["0.45", "1.0"]
let d1: D1

beforeAll(async () => {
  d1 = await openD1(modes.length * versions.length)
})

afterAll(() => d1?.close())

const cases = (["sqlite", "postgresql"] as Dialect[]).flatMap((dialect) =>
  versions.flatMap((version, versionIndex) =>
    modes.map((mode, index) => ({
      ...mode,
      dialect,
      version,
      d1Index: versionIndex * modes.length + index
    }))
  )
)

test.concurrent.each(cases)(
  "Drizzle $version makes the same $dialect tables as the SQL with $name",
  { timeout: 45_000 },
  async ({ dialect, version, d1Index, id, generated }) => {
    const { drizzle, sql } = createSchemas(dialect, id)
    const [migration, unchanged] = await generateMigrations(dialect, [drizzle, drizzle], version)
    expect(unchanged).toBe("")
    const expected = await databases[dialect].create()
    await expected.run(sql)
    expect(await expected.query(generatedIds[dialect])).toHaveLength(generated[dialect])

    const migrated = [
      await databases[dialect].create(),
      ...(dialect === "sqlite" ? [createD1(d1.databases[d1Index]!)] : [])
    ]

    for (const database of migrated) {
      await database.run(migration!)

      expect(await describeMigratedTables(database, dialect)).toEqual(
        await describeMigratedTables(expected, dialect)
      )

      expect(await database.query(generatedIds[dialect])).toEqual(
        await expected.query(generatedIds[dialect])
      )
    }

    for (const database of [...migrated, expected]) {
      await database.close()
    }
  }
)

const switched: { name: string; dialect: Dialect; createDatabase: CreateTestDatabase }[] = [
  { name: "SQLite", dialect: "sqlite", createDatabase: createDrizzleNodeSQLiteDatabase },
  { name: "Postgres", dialect: "postgresql", createDatabase: createDrizzlePostgresDatabase }
]

describe.each(switched)("an app with users on $name", ({ dialect, createDatabase }) => {
  test("can switch to its own text, and back", { timeout: 60_000 }, async () => {
    const id: IdOption = (table) => `${table}_${crypto.randomUUID()}`

    const [, migration, others, reverted] = await generateMigrations(
      dialect,
      [undefined, id, { default: id, session: createId }, undefined].map(
        (option) => createSchemas(dialect, option).drizzle
      )
    )

    // The only change, and it reads the codes that are already there.
    expect(migration!.trim()).toMatch(
      /^CREATE UNIQUE INDEX [`"]verification_target_id_action_index[`"] ON [^;]*;?$/
    )

    expect(others!.trim()).toBe("")
    expect(reverted!.trim()).toMatch(/^DROP INDEX [`"]verification_target_id_action_index[`"];?$/)

    // Random strings, like the first migration.
    const before = await createTestApp({ createDatabase, id: {} })
    const browser = before.openBrowser()
    const userId = await signUp(before, browser)
    await registerPasskey(before, browser, createPasskey())

    // Some flows are unfinished while the tables change.
    await expectOk(browser.run("start_email_address_update"))
    await expectOk(browser.run("start_password_update"))
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("issue_identity_verification_email_code"))

    const [{ count }] = (await before.database.query(
      "SELECT COUNT(*) AS count FROM verification"
    )) as [{ count: unknown }]

    expect(Number(count)).toBeGreaterThan(3)
    // The helper adds quotes itself.
    await before.database.query(migration!.replaceAll('"', ""))

    const after = await createTestApp({
      createDatabase: async () => ({
        ...before.database,
        database: before.database.withIds!(id)
      })
    })

    const current = after.openBrowser()
    await expectOk(current.run("sign_in", { emailAddress: "user@example.com", password }))
    expect(await getUserId(after, current)).toBe(userId)
    await registerPasskey(after, current, createPasskey())
    await expectOk(current.run("start_account_deletion"))
    await verifyIdentityWithEmailCode(after, current)

    // The old session finishes what it started, with the code from before.
    await expectOk(
      copyBrowser(after, browser).run("verify_identity_verification_email_code", {
        emailCode: before.lastCode("sendIdentityVerificationEmailCode")
      })
    )

    // The same flow, started again by the old session.
    const old = after.openBrowser()
    await expectOk(old.run("sign_in", { emailAddress: "user@example.com", password }))
    await expectOk(old.run("start_account_deletion"))
    await verifyIdentityWithEmailCode(after, old)
    await expectOk(current.run("confirm_account_deletion"))
    expect(await after.auth.getUserPasskeys(userId)).toEqual([])

    const otherId = await signUp(after, after.openBrowser(), { emailAddress: "other@example.com" })
    expect(otherId).toMatch(/^user_/)
    await after.database.close()
  })
})

// A server can have its messages in another language. Only the code stays the same.
const createGermanPostgresDatabase: CreateTestDatabase = (config) =>
  createPostgres(config, (client, options) => {
    const db = drizzle({ client })

    const translate = async <T>(run: () => PromiseLike<T>): Promise<T> => {
      try {
        return await run()
      } catch (error) {
        const { code } = ((error as Error).cause ?? error) as { code?: string }

        throw Object.assign(new Error("doppelter Schlüsselwert verletzt Unique-Constraint"), {
          code
        })
      }
    }

    return drizzleAdapter(
      {
        execute: (query: SQL) => translate(() => db.execute(query)),
        transaction: <T>(
          run: Parameters<typeof db.transaction<T>>[0],
          config: PgTransactionConfig
        ) => translate(() => db.transaction(run, config)),
        refreshMaterializedView: db.refreshMaterializedView
      },
      options
    )
  })

describe.each([
  ...switched,
  {
    name: "Postgres with errors in German",
    dialect: "postgresql" as const,
    createDatabase: createGermanPostgresDatabase
  }
])("codes on $name", ({ dialect, createDatabase }) => {
  // Also while servers with the old and the new option run at the same time.
  test("replaces a code from before the switch, in every direction", async () => {
    const createText = (table: string) => `${table}_${crypto.randomUUID()}`

    const strategies: { id: IdOption; code: RegExp }[] = [
      { id: {}, code: /^[a-z0-9]{16}_phone_number_verification_code$/ },
      { id: { user: createText }, code: /^[a-z0-9]{16}_phone_number_verification_code$/ },
      { id: createText, code: /^verification_[0-9a-f-]{36}$/ },
      { id: { verification: () => crypto.randomUUID() }, code: /^[0-9a-f-]{36}$/ },
      // Postgres makes these itself, in a column of another type.
      ...(dialect === "sqlite" ? [{ id: "uuid" as const, code: /^[0-9a-f-]{36}$/ }] : [])
    ]

    // The index is there from before the first switch until long after the last.
    const first = await createTestApp({ createDatabase, phoneNumber: true, id: createText })

    const apps = await Promise.all(
      strategies.map(({ id }) =>
        createTestApp({
          phoneNumber: true,
          rateLimit: false,
          createDatabase: async () => ({
            ...first.database,
            database: first.database.withIds!(id)
          })
        })
      )
    )

    const readCodes = () =>
      first.database.query(
        "SELECT id, target_id FROM verification WHERE action = 'phone_number_verification_code'"
      )

    for (const [index, { code }] of strategies.entries()) {
      const app = apps[index]!
      const others = apps.toSpliced(index, 1)
      const phoneNumber = `+1415555010${index}`
      const browser = app.openBrowser()
      await expectOk(browser.run("start_signup", { phoneNumber }))
      const [row, ...rest] = await readCodes()
      expect(rest).toEqual([])
      expect(row!.id).toMatch(code)
      const codes = [app.lastCode("sendSignupPhoneNumberVerificationCode")]

      for (const other of others) {
        advanceTime(60 * 1000)

        await expectOk(
          copyBrowser(other, browser).run("send_signup_phone_number_verification_code")
        )

        codes.push(other.lastCode("sendSignupPhoneNumberVerificationCode"))
        // The same record.
        expect(await readCodes()).toEqual([row])
      }

      const last = codes.pop()!
      const verify = "verify_signup_phone_number_verification_code"

      for (const verificationCode of codes.filter((code) => code !== last)) {
        expect(await browser.run(verify, { verificationCode })).toBe("incorrect_verification_code")
      }

      await expectOk(browser.run(verify, { verificationCode: last }))
      await first.database.query("DELETE FROM verification")

      // One that is already sent also works after the switch.
      for (const other of others) {
        const started = app.openBrowser()
        await expectOk(started.run("start_signup", { phoneNumber }))

        await expectOk(
          copyBrowser(other, started).run(verify, {
            verificationCode: app.lastCode("sendSignupPhoneNumberVerificationCode")
          })
        )

        await first.database.query("DELETE FROM verification")
      }
    }

    await first.database.close()
  })
})
