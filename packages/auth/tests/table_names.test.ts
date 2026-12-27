import { describe, expect, test } from "vitest"
import type { TableName } from "../src/database_adapter"
import type { Dialect } from "../src/database_names"
import { toDialectStatement } from "../src/database_statements"
import { createAuthDatabase, type DatabaseStatement } from "../src/index"
import { tables } from "../src/schema"
import { getAuthDatabase } from "../src/server"

// Every name is written out, because the functions that make them are what this tests.
const variants = [
  {
    plural: false,
    camelCase: false,
    createdAt: "created_at",
    resetAt: "reset_at",
    names: {
      user: "user",
      session: "session",
      verification: "verification",
      passkey: "passkey",
      oauthAccount: "oauth_account",
      twoFactor: "two_factor",
      recoveryCode: "recovery_code",
      rateLimit: "rate_limit"
    }
  },
  {
    plural: false,
    camelCase: true,
    createdAt: "createdAt",
    resetAt: "resetAt",
    names: {
      user: "user",
      session: "session",
      verification: "verification",
      passkey: "passkey",
      oauthAccount: "oauthAccount",
      twoFactor: "twoFactor",
      recoveryCode: "recoveryCode",
      rateLimit: "rateLimit"
    }
  },
  {
    plural: true,
    camelCase: false,
    createdAt: "created_at",
    resetAt: "reset_at",
    names: {
      user: "users",
      session: "sessions",
      verification: "verifications",
      passkey: "passkeys",
      oauthAccount: "oauth_accounts",
      twoFactor: "two_factors",
      recoveryCode: "recovery_codes",
      rateLimit: "rate_limits"
    }
  },
  {
    plural: true,
    camelCase: true,
    createdAt: "createdAt",
    resetAt: "resetAt",
    names: {
      user: "users",
      session: "sessions",
      verification: "verifications",
      passkey: "passkeys",
      oauthAccount: "oauthAccounts",
      twoFactor: "twoFactors",
      recoveryCode: "recoveryCodes",
      rateLimit: "rateLimits"
    }
  }
] satisfies { names: Record<TableName, string>; [option: string]: unknown }[]

const cases = variants.flatMap((variant) =>
  (["sqlite", "postgresql"] as const).map((dialect) => ({ dialect, ...variant }))
)

test("every table is tested", () => {
  expect(Object.values(variants[0]!.names)).toEqual(tables.map(({ name }) => name))
})

describe.each(cases)(
  "$dialect, plural: $plural, camelCase: $camelCase",
  ({ dialect, plural, camelCase, names, ...columns }) => {
    const isPostgres = dialect === "postgresql"
    const quote = (name: string) => (isPostgres ? `"${name}"` : name)
    const [first, second] = isPostgres ? ["$1", "$2"] : ["?", "?"]

    test.each(Object.entries(names))("%s is %s", async (table, name) => {
      const statements: DatabaseStatement[] = []

      const database = getAuthDatabase({
        database: createAuthDatabase({
          dialect,
          plural,
          camelCase,
          async query(statement, params) {
            statements.push({ statement, params })
            return statement.includes("(*)") ? [[0]] : []
          },
          transaction: () => Promise.reject(new Error("there is no transaction"))
        })
      })

      // The only table without an ID.
      const [key, time] =
        table === "rateLimit" ? (["key", "resetAt"] as const) : (["id", "createdAt"] as const)

      // The types only allow fields when the table is known.
      const as = <T>(value: object) => value as T
      const tableName = table as TableName
      const where = as<never>({ [key]: "a", [time]: { lt: 1 } })
      const select = as<never[]>([time])
      await database.findOne(tableName, { where, select })
      await database.findMany(tableName, { where, select, orderBy: as([[time, "desc"]]) })
      await database.count(tableName, { where })
      await database.insert(tableName, { values: as({ [key]: "a", [time]: 1 }) })
      await database.update(tableName, { where: as({ [key]: "a" }), set: as({ [time]: 2 }) })
      await database.delete(tableName, { where })

      const from = quote(name)
      const keyColumn = quote(key)
      const timeColumn = quote(columns[time])
      const condition = `${from}.${keyColumn} = ${first} AND ${from}.${timeColumn} < ${second}`
      const count = quote("count")

      expect(statements).toEqual([
        {
          statement: `SELECT ${from}.${timeColumn} AS value0 FROM ${from} WHERE ${condition} LIMIT 1`,
          params: ["a", 1]
        },
        {
          statement: `SELECT ${from}.${timeColumn} AS value0 FROM ${from} WHERE ${condition} ORDER BY ${from}.${timeColumn} DESC`,
          params: ["a", 1]
        },
        {
          statement: `SELECT ${count}(*) AS ${count} FROM ${from} WHERE ${condition}`,
          params: ["a", 1]
        },
        {
          statement: `INSERT INTO ${from} (${keyColumn}, ${timeColumn}) VALUES (${first}, ${second}) RETURNING 1`,
          params: ["a", 1]
        },
        {
          statement: `UPDATE ${from} SET ${timeColumn} = ${first} WHERE ${from}.${keyColumn} = ${second} RETURNING 1`,
          params: [2, "a"]
        },
        { statement: `DELETE FROM ${from} WHERE ${condition} RETURNING 1`, params: ["a", 1] }
      ])
    })
  }
)

test.each<{ dialect: Dialect; expected: string }>([
  {
    dialect: "sqlite",
    expected:
      "SELECT included0.userId AS value0 FROM users LEFT JOIN oauthAccounts AS included0 ON included0.userId = users.id WHERE users.username = ? AND users.name <> 'user_id = ? oauth_account' AND users.id = ?"
  },
  {
    dialect: "postgresql",
    expected: `SELECT included0."userId" AS value0 FROM "users" LEFT JOIN "oauthAccounts" AS included0 ON included0."userId" = "users"."id" WHERE "users"."username" = $1 AND "users"."name" <> 'user_id = ? oauth_account' AND "users"."id" = $2`
  }
])("only changes names and placeholders on $dialect", ({ dialect, expected }) => {
  const statement =
    "SELECT included0.user_id AS value0 FROM user LEFT JOIN oauth_account AS included0 ON included0.user_id = user.id WHERE user.username = ? AND user.name <> 'user_id = ? oauth_account' AND user.id = ?"

  expect(toDialectStatement(statement, dialect, { plural: true, camelCase: true })).toBe(expected)
})
