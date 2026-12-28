import { afterAll, beforeAll, describe, expect, test } from "vitest"
import type { Dialect } from "../src/database_names"
import { type IdOption, type IdStorage, resolveIds } from "../src/ids"
import { generateDrizzleSchema, generateSQL } from "../src/schema"
import {
  advanceTime,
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
  test("can switch to its own text", { timeout: 45_000 }, async () => {
    const id: IdOption = (table) => `${table}_${crypto.randomUUID()}`

    const [, migration] = await generateMigrations(
      dialect,
      [undefined, id].map((option) => createSchemas(dialect, option).drizzle)
    )

    expect(migration!.trim()).toBe("")

    const before = await createTestApp({ createDatabase })
    const browser = before.openBrowser()
    const userId = await signUp(before, browser)
    await registerPasskey(before, browser, createPasskey())

    // Some flows are unfinished while the tables change.
    await expectOk(browser.run("start_email_address_update"))
    await expectOk(browser.run("start_password_update"))
    await expectOk(browser.run("start_account_deletion"))

    const [{ count }] = (await before.database.query(
      "SELECT COUNT(*) AS count FROM verification"
    )) as [{ count: unknown }]

    expect(Number(count)).toBeGreaterThan(2)

    const after = await createTestApp({
      createDatabase: async () => ({
        ...before.database,
        database: { ...before.database.database, id } as never
      })
    })

    const current = after.openBrowser()
    await expectOk(current.run("sign_in", { emailAddress: "user@example.com", password }))
    expect(await getUserId(after, current)).toBe(userId)
    await registerPasskey(after, current, createPasskey())
    await expectOk(current.run("start_account_deletion"))
    await verifyIdentityWithEmailCode(after, current)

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

  // Also while servers with the old and the new option run at the same time.
  test("replaces a code from before the switch, in both directions", async () => {
    const strategies: IdOption[] = [
      {},
      (table) => `${table}_${crypto.randomUUID()}`,
      ...(dialect === "sqlite" ? ["uuid" as const] : [])
    ]

    const first = await createTestApp({ createDatabase, phoneNumber: true })

    for (const index of strategies.keys()) {
      const apps = await Promise.all(
        strategies.map((id) =>
          createTestApp({
            phoneNumber: true,
            createDatabase: async () => ({
              ...first.database,
              database: { ...first.database.database, id } as never
            })
          })
        )
      )

      const app = apps[index]!
      const phoneNumber = `+1415555010${index}`
      const browser = app.openBrowser()
      await expectOk(browser.run("start_signup", { phoneNumber }))
      const codes = [app.lastCode("sendSignupPhoneNumberVerificationCode")]

      for (const other of apps.toSpliced(index, 1)) {
        advanceTime(5 * 60 * 1000)
        const sameBrowser = other.openBrowser()
        browser.cookies.forEach((value, name) => sameBrowser.cookies.set(name, value))
        await expectOk(sameBrowser.run("send_signup_phone_number_verification_code"))
        codes.push(other.lastCode("sendSignupPhoneNumberVerificationCode"))

        const [row] = (await first.database.query(
          "SELECT COUNT(*) AS count FROM verification WHERE action = 'phone_number_verification_code'"
        )) as [{ count: unknown }]

        expect(Number(row.count)).toBe(index + 1)
      }

      const last = codes.pop()!

      for (const verificationCode of codes.filter((code) => code !== last)) {
        expect(
          await browser.run("verify_signup_phone_number_verification_code", { verificationCode })
        ).toBe("incorrect_verification_code")
      }

      await expectOk(
        browser.run("verify_signup_phone_number_verification_code", { verificationCode: last })
      )
    }

    await first.database.close()
  })
})
