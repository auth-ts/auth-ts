import { getTableConfig as getPostgresTableConfig, PgTable } from "drizzle-orm/pg-core"
import { getTableConfig as getSQLiteTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core"
import { is } from "drizzle-orm"
import { createJiti } from "jiti"
import { describe, expect, test } from "vitest"
import type { AuthMethod } from "../src/action_definitions"
import type { Dialect } from "../src/database_names"
import { generateDrizzleSchema, generateSQL, type SchemaOptions } from "../src/schema"

function createOptions(
  methods: AuthMethod[] = ["password", "passkey", "signinCode"],
  options: Partial<SchemaOptions> = {}
): SchemaOptions {
  return {
    dialect: "sqlite",
    authMethods: {
      password: methods.includes("password"),
      passkey: methods.includes("passkey"),
      signinCode: methods.includes("signinCode")
    },
    rateLimitsInDatabase: true,
    ...options
  }
}

function getTables(options: SchemaOptions): string[] {
  return [...generateSQL(options).matchAll(/^CREATE TABLE "?(\w+)"? \(/gm)].map(([, name]) => name!)
}

const everyTable = [
  "user",
  "passkey",
  "auth_session",
  "signup_session",
  "email_code_signin_session",
  "passkey_signin_attempt",
  "identity_verification_session",
  "email_address_update_session",
  "passkey_registration_session",
  "passkey_deletion_session",
  "account_deletion_session",
  "password_update_session",
  "password_reset_session",
  "rate_limit"
]

const passwordTables = ["password_update_session", "password_reset_session"]

const passkeyTables = [
  "passkey",
  "passkey_signin_attempt",
  "passkey_registration_session",
  "passkey_deletion_session"
]

test.each<[AuthMethod[], string[]]>([
  [["password", "passkey", "signinCode"], []],
  [["password"], [...passkeyTables, "email_code_signin_session", "identity_verification_session"]],
  [["signinCode"], [...passwordTables, ...passkeyTables]],
  [["passkey", "signinCode"], passwordTables],
  [["password", "passkey"], ["email_code_signin_session"]]
])("%j has the tables it needs", (methods, missing) => {
  const expected = everyTable.filter((table) => !missing.includes(table))
  expect(getTables(createOptions(methods)).sort()).toEqual(expected.sort())
})

test("the rate limit table is only there when limits are in the database", () => {
  const tables = getTables(createOptions(undefined, { rateLimitsInDatabase: false }))
  expect(tables).toHaveLength(13)
  expect(tables).not.toContain("rate_limit")
})

const cases = (["sqlite", "postgresql"] as Dialect[]).flatMap((dialect) =>
  [false, true].flatMap((plural) =>
    [false, true].map((camelCase) => ({ dialect, plural, camelCase }))
  )
)

describe.each(cases)("$dialect, plural: $plural, camelCase: $camelCase", (names) => {
  test("the Drizzle schema describes the same tables as the SQL", async () => {
    const options = createOptions(undefined, names)

    const schema = (await createJiti(import.meta.url, { fsCache: false }).evalModule(
      generateDrizzleSchema(options),
      { filename: `${import.meta.dirname}/auth-schema.ts`, async: true }
    )) as Record<string, unknown>

    const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1)

    const statements = Object.values(schema)
      .filter((table) => is(table, SQLiteTable) || is(table, PgTable))
      .map((table) => {
        const { name, columns, indexes, foreignKeys } = is(table, PgTable)
          ? getPostgresTableConfig(table)
          : getSQLiteTableConfig(table as SQLiteTable)

        return {
          name,
          columns: columns.map((column) => {
            const foreignKey = foreignKeys.find((key) =>
              key.reference().columns.some(({ name }) => name === column.name)
            )

            return [
              column.name,
              column.getSQLType().toUpperCase(),
              column.notNull && "NOT NULL",
              column.primary && "PRIMARY KEY",
              column.isUnique && "UNIQUE",
              foreignKey && `REFERENCES ON DELETE ${foreignKey.onDelete?.toUpperCase()}`,
              column.default !== undefined && `DEFAULT ${String(column.default)}`
            ]
              .filter(Boolean)
              .join(" ")
          }),
          indexes: indexes.map(({ config }) => config.name!).sort()
        }
      })

    const expected = getTables(options).map((name) => {
      const sql = generateSQL(options).replaceAll('"', "")
      const [, body] = new RegExp(`CREATE TABLE ${name} \\(\\n([^;]*?)\\n\\)`).exec(sql)!

      return {
        name,
        columns: body!
          .split(",\n")
          .map((line) => line.trim().replace(/REFERENCES \w+\(id\)/, "REFERENCES")),
        indexes: [...sql.matchAll(new RegExp(`CREATE INDEX (\\w+) ON ${name}\\(`, "g"))]
          .map(([, index]) => index!)
          .sort()
      }
    })

    expect(statements.sort(byName)).toEqual(expected.sort(byName))
  })
})
