import { readFileSync } from "node:fs"
import { afterAll, beforeAll, expect, test } from "vitest"
import { type Dialect, toCamelCase } from "../src/database_names"
import { generateSQL, type SchemaOptions, tables } from "../src/schema"
import { type D1, openD1 } from "./helpers/d1"
import { createMongoAdapter, startMongo, startMongoTimeout } from "./helpers/mongo_database"
import {
  createD1,
  databases,
  describeTables,
  fillTables,
  readRows
} from "./helpers/option_migrations"

// Before the first release, dates were whole seconds. The docs say how to convert them, and this
// runs what they say on tables with rows.

const docs = readFileSync(
  new URL("../../../apps/docs/content/docs/database.mdx", import.meta.url),
  "utf8"
)

function getCode(heading: string, language: string): string {
  const section = docs.split("## Convert dates in whole seconds\n")[1]!.split(/^## /m)[0]!
  const part = section.split(`### ${heading}\n`)[1]!.split(/^### /m)[0]!
  return new RegExp(`\`\`\`${language}.*\\n([^]*?)\`\`\``).exec(part)![1]!
}

// These had no `updated_at`.
const withoutUpdate = ["verification", "oauth_account"]

const dateColumns = tables.flatMap(({ name, columns }) =>
  columns.filter(({ type }) => type === "TIME").map((column) => `${name}.${column.name}`)
)

const everything: Omit<SchemaOptions, "dialect"> = {
  authMethods: { password: true, passkey: true, signinCode: true, oauth: true },
  passkeyOnly: true,
  twoFactor: true,
  twoFactorTOTP: true,
  emailAddress: true,
  phoneNumber: true,
  username: true,
  ipCountry: true,
  rateLimitsInDatabase: true
}

function generateOldSQL(sql: string): string {
  return sql
    .replaceAll("TIMESTAMPTZ(3)", "BIGINT")
    .replace(/CREATE TABLE "?(\w+)"? \([^;]*;/g, (statement: string, table: string) =>
      withoutUpdate.includes(table)
        ? statement.replace(/\n.*\bupdated_at\b[^\n,]*,?/, "")
        : statement
    )
    .replace(/,\n\)/g, "\n)")
}

let d1: D1

beforeAll(async () => {
  d1 = await openD1(1)
})

afterAll(() => d1.close())

test.each<[string, Dialect]>([
  ["SQLite", "sqlite"],
  ["Cloudflare D1", "sqlite"],
  ["Postgres", "postgresql"]
])("the SQL for %s keeps every row, with its dates in milliseconds", async (name, dialect) => {
  const database =
    name === "Cloudflare D1" ? createD1(d1.databases[0]!) : await databases[dialect].create()

  const sql = generateSQL({ ...everything, dialect })
  const oldSQL = generateOldSQL(sql)
  expect(oldSQL).not.toBe(sql)
  await database.run(oldSQL)
  await fillTables(database, dialect, [1, 2, 3])

  // Most accounts have no refresh lock.
  await database.run(
    "UPDATE oauth_account SET refresh_lock_expires_at = NULL WHERE id <> 'oauth_account1'"
  )

  const before = await readRows(database, dialect)

  await database.run(getCode(dialect === "sqlite" ? "SQLite and D1" : "Postgres", "sql"))
  const after = await readRows(database, dialect)
  expect([...after.keys()]).toEqual([...before.keys()])

  for (const [table, rows] of before) {
    expect(rows).toHaveLength(3)

    const expected = rows.map((row) => {
      const dates = Object.keys({ ...row, updated_at: null }).filter((column) =>
        dateColumns.includes(`${table}.${column}`)
      )

      return {
        ...row,
        ...Object.fromEntries(
          dates.map((column) => {
            const seconds =
              row[withoutUpdate.includes(table) && column === "updated_at" ? "created_at" : column]

            const time = seconds === null ? null : Number(seconds) * 1000
            return [column, time === null || dialect === "sqlite" ? time : new Date(time)]
          })
        )
      }
    })

    expect(after.get(table), table).toEqual(expected)
  }

  // It has the tables of a new app.
  const created = await databases[dialect].create()
  await created.run(sql)
  const converted = await describeTables(database, dialect)

  // SQLite can't add a required column without a default.
  const columns = converted.columns.map((column) =>
    dialect === "sqlite" &&
    withoutUpdate.includes(String(column.table)) &&
    column.column === "updated_at"
      ? { ...column, default: null }
      : column
  )

  expect({ ...converted, columns }).toEqual(await describeTables(created, dialect))
  await created.close()
  await database.close()
})

test(
  "the script for MongoDB converts every date, and can run again",
  { timeout: startMongoTimeout },
  async () => {
    const server = await startMongo()

    try {
      const { client } = server
      const db = client.db()
      const seconds = 1_700_000_000
      const times = { createdAt: seconds, updatedAt: seconds + 1, expiresAt: seconds + 2 }
      const { createdAt, expiresAt } = times

      for (const [name, values] of Object.entries({
        user: { createdAt, updatedAt: times.updatedAt },
        session: times,
        verification: { createdAt, expiresAt },
        passkey: { createdAt, webauthnCredentialId: "a" },
        // A number that isn't an integer in BSON.
        oauthAccount: { createdAt, provider: "a", accessTokenExpiresAt: 2 ** 40 },
        twoFactor: { createdAt },
        recoveryCode: { createdAt, codeHash: "a" },
        rateLimit: { count: 1, resetAt: 1_700_000_000_123 }
      })) {
        await db.collection<{ _id: string }>(name).insertOne({ _id: "a", ...values })
      }

      const body = /\ntry \{\n([^]*)\n\} finally/.exec(getCode("MongoDB", "ts"))![1]!
      const dates = /\nconst dates = (\{[^]*?\n\})/.exec(getCode("MongoDB", "ts"))![1]!

      const convert = Object.getPrototypeOf(async () => {}).constructor(
        "client",
        `const dates = ${dates}\n${body}`
      ) as (value: typeof client) => Promise<void>

      const readAll = () =>
        Promise.all(
          tables.map(async (table) => {
            const name = toCamelCase(table.name)
            return [name, await db.collection(name).findOne()] as const
          })
        ).then((records) => Object.fromEntries(records))

      await convert(client)
      const converted = await readAll()
      const at = (time: number) => new Date(time * 1000)

      expect(converted).toMatchObject({
        user: { createdAt: at(seconds), updatedAt: at(seconds + 1) },
        session: { createdAt: at(seconds), updatedAt: at(seconds + 1), expiresAt: at(seconds + 2) },
        verification: {
          createdAt: at(seconds),
          updatedAt: at(seconds),
          expiresAt: at(seconds + 2)
        },
        passkey: { createdAt: at(seconds) },
        oauthAccount: {
          createdAt: at(seconds),
          updatedAt: at(seconds),
          accessTokenExpiresAt: at(2 ** 40)
        },
        twoFactor: { createdAt: at(seconds) },
        recoveryCode: { createdAt: at(seconds) },
        rateLimit: { resetAt: 1_700_000_000_123 }
      })

      expect(converted.oauthAccount).not.toHaveProperty("refreshLockExpiresAt")

      await convert(client)
      expect(await readAll()).toEqual(converted)

      expect(
        await createMongoAdapter(client).findOne("session", {
          where: { id: "a" },
          select: ["expiresAt"]
        })
      ).toEqual({ expiresAt: at(seconds + 2) })
    } finally {
      await server.stop()
    }
  }
)
