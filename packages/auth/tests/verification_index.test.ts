import { DatabaseSync } from "node:sqlite"
import { describe, expect, test } from "vitest"
import { type Dialect, renameColumn, renameTable } from "../src/database_names"
import { compileStep, toDialectStatement } from "../src/database_statements"
import { generateSQL, type SchemaOptions } from "../src/schema"
import {
  createSessionVerificationsCondition,
  createVerificationDeletionStep
} from "../src/verification"
import { openPostgres } from "./helpers/postgres"

const now = 1000

const cleanup = compileStep(
  createVerificationDeletionStep({ expiresAt: { lte: new Date(now) } }),
  "sqlite"
)

function createOptions(dialect: Dialect, plural: boolean, camelCase: boolean): SchemaOptions {
  return {
    dialect,
    plural,
    camelCase,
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
}

function createInsert(rows: string[]): string {
  return `INSERT INTO verification (id, action, target_id, created_at, updated_at, expires_at) VALUES ${rows.join(", ")}`
}

// The times of the rows, which are milliseconds on SQLite.
const toPostgresTimes = (statement: string) =>
  statement.replace(/, (\d+)(?=[,)])/g, ", TO_TIMESTAMP($1 / 1000.0)")

// Every tenth operation has expired.
const createOperations = (count: number) =>
  Array.from(
    { length: count },
    (_, index) =>
      `('operation${index}', 'account_deletion', NULL, 0, 0, ${index % 10 === 0 ? now : now + 1})`
  )

// The related rows haven't expired, so they only end with their operation.
const createRelated = (count: number) =>
  Array.from({ length: count }, (_, index) => [
    `('identity${index}', 'identity_verification', 'operation${index}', 0, 0, ${now + 1})`,
    `('code${index}', 'identity_verification_email_code', 'identity${index}', 0, 0, ${now + 1})`,
    // Not the operation it's named after.
    `('application${index}', 'application', 'operation${index}', 0, 0, ${now + 1})`
  ]).flat()

const names = [
  { plural: false, camelCase: false },
  { plural: false, camelCase: true },
  { plural: true, camelCase: false },
  { plural: true, camelCase: true }
]

const statistics = [
  { analyzed: "never", related: 100, relatedLater: 0 },
  { analyzed: "without related rows", related: 0, relatedLater: 0 },
  { analyzed: "before there were related rows", related: 0, relatedLater: 100 },
  { analyzed: "with one related row", related: 1, relatedLater: 99 },
  { analyzed: "with related rows", related: 100, relatedLater: 0 }
]

describe.each(names)("plural: $plural, camelCase: $camelCase", ({ plural, camelCase }) => {
  test.each(statistics)(
    "cleanup finds related rows with the index on SQLite, analyzed $analyzed",
    ({ analyzed, related, relatedLater }) => {
      const options = createOptions("sqlite", plural, camelCase)
      const toStatement = (statement: string) => toDialectStatement(statement, "sqlite", options)
      const client = new DatabaseSync(":memory:")
      client.exec(generateSQL(options))
      const rows = createRelated(related + relatedLater)
      const before = [...createOperations(1000), ...rows.slice(0, related * 3)]
      const later = rows.slice(related * 3)
      client.exec(toStatement(createInsert(before)))

      if (analyzed !== "never") {
        client.exec("ANALYZE")
      }

      if (later.length > 0) {
        client.exec(toStatement(createInsert(later)))
      }

      const statement = toStatement(cleanup.statement)

      const plan = client
        .prepare(`EXPLAIN QUERY PLAN ${statement}`)
        .all(now)
        .map(({ detail }) => detail as string)

      const recursiveStep = plan.slice(plan.indexOf("RECURSIVE STEP") + 1)
      const table = renameTable("verification", options)

      const index = renameColumn(
        `${renameTable("verification", { plural })}_target_id_index`,
        options
      )

      expect(recursiveStep.slice(0, 2)).toEqual([
        "SCAN ended",
        `SEARCH ${table} USING INDEX ${index} (${renameColumn("target_id", options)}=?)`
      ])

      client.prepare(statement).run(now)

      const count = (condition: string) =>
        client
          .prepare(toStatement(`SELECT count(*) AS count FROM verification WHERE ${condition}`))
          .get()!.count

      const all = related + relatedLater
      expect(count("action = 'account_deletion'")).toBe(900)
      expect(count("action = 'identity_verification'")).toBe(all * 0.9)
      expect(count("action = 'identity_verification_email_code'")).toBe(all * 0.9)
      expect(count("action = 'application'")).toBe(all)
      client.close()
    }
  )
})

test("the index works on Postgres", async () => {
  const options = createOptions("postgresql", false, false)
  const { client, close } = await openPostgres()
  await client.exec(generateSQL(options))

  await client.exec(
    toPostgresTimes(createInsert([...createOperations(1000), ...createRelated(100)]))
  )

  await client.exec("ANALYZE; SET enable_seqscan = off")

  const explain = async (statement: string, params: unknown[]) => {
    const { rows } = await client.query<Record<string, string>>(
      `EXPLAIN ${toDialectStatement(statement, "postgresql", options)}`,
      params
    )

    return rows.map((row) => row["QUERY PLAN"]).join("\n")
  }

  const { statement, params } = compileStep(
    createVerificationDeletionStep({ id: "a" }),
    "postgresql"
  )

  expect(await explain(statement, params)).toContain("verification_target_id_index")

  expect(
    await explain("SELECT id FROM verification WHERE target_id IN (?, ?)", ["a", "b"])
  ).toContain("verification_target_id_index")

  await close()
})

const rowCount = 10_000

// Devices are remembered after their session ends, and a passkey sign-in has no user yet.
const distributions = [
  { rows: "only devices", devices: rowCount, signins: 0, operations: 0 },
  { rows: "only sign-ins", devices: 0, signins: rowCount, operations: 0 },
  { rows: "almost only sign-ins", devices: 9, signins: 9990, operations: 1 },
  { rows: "a mix", devices: 4000, signins: 5000, operations: 1000 },
  { rows: "only operations", devices: 0, signins: 0, operations: rowCount }
]

type Distribution = Omit<(typeof distributions)[number], "rows">

function createRowInserts({ devices, signins, operations }: Distribution): string[] {
  const createRows = (count: number, createRow: (index: number) => string) =>
    Array.from({ length: count }, (_, index) => createRow(index))

  const users = createRows(100, (index) => `('user${index}', 0, 0)`)

  const sessions = createRows(
    100,
    (index) => `('session${index}', 'user${index}', 'secret', 0, 0, ${now + 1})`
  )

  const verifications = [
    ...createRows(
      devices,
      (index) => `('device${index}', 'remembered_device', 'user${index % 100}', NULL, 0, 0, 0)`
    ),
    ...createRows(signins, (index) => `('signin${index}', 'passkey_signin', NULL, NULL, 0, 0, 0)`),
    ...createRows(
      operations,
      (index) =>
        `('operation${index}', 'account_deletion', 'user${index % 100}', 'session${index % 100}', 0, 0, 0)`
    )
  ]

  return [
    `INSERT INTO user (id, created_at, updated_at) VALUES ${users.join(", ")}`,
    `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at) VALUES ${sessions.join(", ")}`,
    `INSERT INTO verification (id, action, user_id, session_id, created_at, updated_at, expires_at) VALUES ${verifications.join(", ")}`
  ]
}

const signOut = compileStep(
  createVerificationDeletionStep(createSessionVerificationsCondition(["session1"])),
  "sqlite"
)

const endDevices = compileStep(
  createVerificationDeletionStep({
    userId: "user1",
    action: { in: ["two_factor_verification", "remembered_device"] }
  }),
  "sqlite"
)

// The last two only reach the verifications through their foreign keys.
const lookups = [
  { ...signOut, column: "session_id" },
  {
    statement: "DELETE FROM verification WHERE session_id = ?",
    params: ["session1"],
    column: "session_id"
  },
  { ...endDevices, column: "user_id" },
  {
    statement:
      "DELETE FROM verification WHERE user_id = ? AND (session_id IS NOT NULL OR action = 'remembered_device')",
    params: ["user1"],
    column: "user_id"
  },
  { statement: "DELETE FROM session WHERE id = ?", params: ["session1"], column: "session_id" },
  { statement: "DELETE FROM user WHERE id = ?", params: ["user1"], column: "user_id" }
]

function getIndexName(column: string, options: SchemaOptions): string {
  const table = renameTable("verification", { plural: options.plural })
  return renameColumn(`${table}_${column}_index`, options)
}

describe.each(names)("plural: $plural, camelCase: $camelCase", ({ plural, camelCase }) => {
  test.each(distributions)(
    "a user and a session are found with their index on SQLite, analyzed with $rows",
    (distribution) => {
      const options = createOptions("sqlite", plural, camelCase)
      const toStatement = (statement: string) => toDialectStatement(statement, "sqlite", options)
      const client = new DatabaseSync(":memory:")
      client.exec(generateSQL(options))

      for (const statement of createRowInserts(distribution)) {
        // Strict tables only take a blob.
        client.exec(toStatement(statement.replaceAll("'secret'", "X'00'")))
      }

      client.exec("ANALYZE")
      const table = renameTable("verification", options)

      for (const { statement, params, column } of lookups) {
        const plan = client
          .prepare(`EXPLAIN QUERY PLAN ${toStatement(statement)}`)
          .all(...params.map(String))
          .map(({ detail }) => detail as string)

        expect(
          plan.filter((step) => step.startsWith(`SCAN ${table}`)),
          statement
        ).toEqual([])

        expect(plan.join("\n"), statement).toContain(`INDEX ${getIndexName(column, options)} (`)
      }

      // The foreign keys delete them too.
      client.prepare(toStatement("DELETE FROM session WHERE id = ?")).run("session1")
      client.prepare(toStatement("DELETE FROM user WHERE id = ?")).run("user2")

      const { count } = client
        .prepare(
          toStatement(
            "SELECT count(*) AS count FROM verification WHERE session_id = 'session1' OR user_id = 'user2'"
          )
        )
        .get()!

      expect(count).toBe(0)
      client.close()
    }
  )

  test.each(distributions)(
    "a user and a session are found with their index on Postgres, analyzed with $rows",
    async (distribution) => {
      const options = createOptions("postgresql", plural, camelCase)
      const toStatement = (sql: string) => toDialectStatement(sql, "postgresql", options)
      const { client, close } = await openPostgres()
      await client.exec(generateSQL(options))

      for (const statement of createRowInserts(distribution)) {
        await client.exec(toPostgresTimes(toStatement(statement)))
      }

      await client.exec("ANALYZE")
      const table = renameTable("verification", options)

      const getScanCounts = async (): Promise<Record<string, number>> => {
        await client.exec("SELECT pg_stat_force_next_flush()")

        const { rows } = await client.query<{ name: string; count: number }>(
          `SELECT indexrelname AS name, idx_scan::int AS count FROM pg_stat_user_indexes WHERE relname = $1
UNION ALL SELECT 'table', seq_scan::int FROM pg_stat_user_tables WHERE relname = $1`,
          [table]
        )

        return Object.fromEntries(rows.map(({ name, count }) => [name, count]))
      }

      // Postgres's plans leave out what the foreign keys do, so this counts what was used.
      for (const { statement, params, column } of lookups) {
        const index = getIndexName(column, options)
        const before = await getScanCounts()

        await client.transaction(async (transaction) => {
          // A user has a hundred of these rows, and scanning for that many can be cheaper.
          await transaction.exec("SET LOCAL enable_seqscan = off")
          await transaction.query(toStatement(statement), params)
          await transaction.rollback()
        })

        const after = await getScanCounts()
        expect(after[index], statement).toBeGreaterThan(before[index]!)
        expect(after.table, statement).toBe(before.table)
      }

      await close()
    }
  )
})
