import { DatabaseSync } from "node:sqlite"
import { PGlite } from "@electric-sql/pglite"
import { describe, expect, test } from "vitest"
import { type Dialect, renameColumn, renameTable, toDialectStatement } from "../src/database_names"
import { generateSQL, type SchemaOptions } from "../src/schema"
import { createVerificationDeletionStatement } from "../src/verification"

const now = 1000

const cleanup = createVerificationDeletionStatement("verification.expires_at <= ?", [now])

function createOptions(dialect: Dialect, plural: boolean, camelCase: boolean): SchemaOptions {
  return {
    dialect,
    plural,
    camelCase,
    authMethods: { password: true, passkey: true, signinCode: true, oauth: true },
    passwordResetEmailCode: true,
    passwordResetPhoneCode: true,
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
  return `INSERT INTO verification (id, action, target_id, created_at, expires_at) VALUES ${rows.join(", ")}`
}

// Every tenth operation has expired.
const createOperations = (count: number) =>
  Array.from(
    { length: count },
    (_, index) =>
      `('operation${index}', 'account_deletion', NULL, 0, ${index % 10 === 0 ? now : now + 1})`
  )

// The related rows haven't expired, so they only end with their operation.
const createRelated = (count: number) =>
  Array.from({ length: count }, (_, index) => [
    `('identity${index}', 'identity_verification', 'operation${index}', 0, ${now + 1})`,
    `('code${index}', 'identity_verification_email_code', 'identity${index}', 0, ${now + 1})`,
    // Not the operation it's named after.
    `('application${index}', 'application', 'operation${index}', 0, ${now + 1})`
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
  const client = new PGlite()
  await client.exec(generateSQL(options))
  await client.exec(createInsert([...createOperations(1000), ...createRelated(100)]))
  await client.exec("ANALYZE; SET enable_seqscan = off")

  const explain = async (statement: string, params: unknown[]) => {
    const { rows } = await client.query<Record<string, string>>(
      `EXPLAIN ${toDialectStatement(statement, "postgresql", options)}`,
      params
    )

    return rows.map((row) => row["QUERY PLAN"]).join("\n")
  }

  const { statement, params } = createVerificationDeletionStatement("verification.id = ?", ["a"])
  expect(await explain(statement, params)).toContain("verification_target_id_index")

  expect(
    await explain("SELECT id FROM verification WHERE target_id IN (?, ?)", ["a", "b"])
  ).toContain("verification_target_id_index")

  await client.close()
})
