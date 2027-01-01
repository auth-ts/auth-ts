import { afterAll, expect, test, vi } from "vitest"
import { sqlAdapter } from "../src/adapters/sql"
import { cleanDatabase, cleanRateLimits } from "../src/database_cleanup"
import { compileStep, type SQLStatement } from "../src/database_statements"
import type { SharedServer } from "../src/server"
import { createCleanupSteps } from "../src/verification"
import { type D1Database, keepStatements, openD1, runD1Batch } from "../tests/helpers/d1"
import { createSchemaSQL } from "../tests/helpers/databases"

// Compares the cleanup in batches with the same one in a single transaction, on a local Cloudflare D1
// with made-up data. Another request looks up a session every 25 ms, and waits while a statement runs.
// The times depend on the computer, and a hosted D1 has others.

const sessionCount = Number(process.env.AUTH_BENCHMARK_SESSIONS ?? 200_000)
const repeats = Number(process.env.AUTH_BENCHMARK_REPEATS ?? 2)
const lookupInterval = 25
const now = 1_800_000_000_000
const hour = 60 * 60 * 1000
const day = 24 * hour

// How many of 1000 records have expired. They're spread over the whole table.
const backlogs = { ordinary: 1, sparse: 20, large: 500 }
const strategies = { "one transaction": cleanInOneTransaction, batches: cleanInBatches }

interface Cost {
  calls: number
  rowsRead: number
  rowsWritten: number
  slowestCall: number
}

interface Driver {
  query(statement: string, params: unknown[]): Promise<unknown[][]>
  transaction(statements: SQLStatement[]): Promise<unknown[][][]>
}

const results: Record<string, Record<string, string | number>> = {}

// What the library did before it had batches, with the same conditions.
async function cleanInOneTransaction(driver: Driver): Promise<void> {
  const compile = (step: Parameters<typeof compileStep>[0]) => compileStep(step, "sqlite")
  await driver.transaction(createCleanupSteps(true, new Date(now)).map(compile))

  const { statement, params } = compile({
    delete: "rateLimit",
    where: { resetAt: { lte: now - day } },
    cleanup: true
  })

  await driver.query(statement, params)
}

async function cleanInBatches(driver: Driver): Promise<void> {
  const database = sqlAdapter(driver, { dialect: "sqlite" })
  const session = { maxAge: null }
  await cleanDatabase({ database, allowRememberDevice: true, session } as SharedServer)
  await cleanRateLimits(database)
}

// Different for every `i`, and in another order.
const createId = (i: string) =>
  `PRINTF('%08x%08x', (${i} * 2654435761) % 4294967296, (${i} * 2246822519) % 4294967296)`

async function fill(d1: D1Database, expired: number): Promise<void> {
  const numbers = (from: number, to: number) =>
    `WITH RECURSIVE numbers(i) AS (SELECT ${from} UNION ALL SELECT i + 1 FROM numbers WHERE i < ${to})`

  const expiresAt = (limit: number) =>
    `CASE WHEN (i * 48271) % 1000 < ${expired} THEN ${limit} - i ELSE ${now + day} + i END`

  const insert = async (count: number, statement: string) => {
    for (let from = 1; from <= count; from += 50_000) {
      await runD1Batch(d1, [
        `${numbers(from, Math.min(count, from + 50_000 - 1))} ${statement} FROM numbers`
      ])
    }
  }

  const schema = createSchemaSQL(
    {
      id: {},
      authMethods: { password: true, passkey: false, signinCode: true, oauth: false },
      passkeyOnly: false,
      twoFactor: true,
      twoFactorTOTP: false,
      emailAddress: true,
      phoneNumber: false,
      username: false,
      ipCountry: false,
      rateLimitsInDatabase: true
    },
    "sqlite"
  )

  await runD1Batch(d1, schema.split(";\n"))
  const userCount = Math.ceil(sessionCount / 4)

  await insert(
    userCount,
    `INSERT INTO user (id, created_at, updated_at) SELECT ${createId("i")}, 0, 0`
  )

  await insert(
    sessionCount,
    `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, user_agent) SELECT ${createId("i")}, ${createId(`(1 + i % ${userCount})`)}, ZEROBLOB(32), 0, 0, ${expiresAt(now - 2 * hour)}, '203.0.113.1', PRINTF('%.*c', 110, 'x')`
  )

  // Mostly remembered devices. One of 20 belongs to a session, which the cleanup then keeps if it's
  // still pending.
  await insert(
    sessionCount / 2,
    `INSERT INTO verification (id, action, user_id, session_id, secret_hash, created_at, updated_at, expires_at) SELECT ${createId("i")}, CASE WHEN i % 20 = 0 THEN 'account_deletion' ELSE 'remembered_device' END, ${createId(`(1 + i % ${userCount})`)}, CASE WHEN i % 20 = 0 THEN ${createId("(i * 2)")} END, ZEROBLOB(32), 0, 0, ${expiresAt(now)}`
  )

  await insert(
    sessionCount,
    `INSERT INTO rate_limit (key, count, reset_at) SELECT 'sign_in:' || ${createId("i")}, 1, ${expiresAt(now - day)}`
  )
}

// The same for two databases only if they have the same records, because both were filled the same way.
async function readRecords(d1: D1Database): Promise<unknown[]> {
  const rows = []

  for (const table of ["user", "session", "verification", "rate_limit"]) {
    rows.push(
      await d1
        .prepare(
          `SELECT COUNT(*) AS count, SUM(rowid) AS sum, SUM((rowid * rowid) % 1000003) AS squares FROM ${table}`
        )
        .first()
    )
  }

  return rows
}

const getPercentile = (values: number[], percentile: number) =>
  Math.round(values[Math.min(values.length - 1, Math.floor(values.length * percentile))] ?? 0)

const runs = Object.entries(backlogs).flatMap(([backlog, expired]) =>
  Array.from({ length: repeats }, (_, index) => ({ backlog, expired, run: index + 1 }))
)

// A million sessions take a few minutes.
const timeout = 10 * 60 * 1000

test.each(runs)("$backlog backlog, run $run", { timeout }, async ({ backlog, expired, run }) => {
  vi.useFakeTimers({ toFake: ["Date"], now })
  const records: unknown[] = []
  // So neither always runs on the warmer computer.
  const entries = Object.entries(strategies)

  for (const [name, clean] of run % 2 === 0 ? entries.toReversed() : entries) {
    const { databases, close } = await openD1(1)
    const d1 = databases[0]!
    await fill(d1, expired)
    const client = keepStatements(d1)
    const cost: Cost = { calls: 0, rowsRead: 0, rowsWritten: 0, slowestCall: 0 }

    async function call(statements: SQLStatement[]): Promise<unknown[][][]> {
      const startedAt = performance.now()

      const results = await client.batch<object>(
        statements.map(({ statement, params }) => client.prepare(statement).bind(...params))
      )

      cost.calls++
      cost.slowestCall = Math.max(cost.slowestCall, performance.now() - startedAt)

      return results.map(({ results, meta }) => {
        cost.rowsRead += meta.rows_read
        cost.rowsWritten += meta.rows_written
        return results.map((row) => Object.values(row))
      })
    }

    const driver: Driver = {
      query: async (statement, params) => (await call([{ statement, params }]))[0]!,
      transaction: call
    }

    const lookup = async () => {
      const startedAt = performance.now()
      const id = Math.floor(Math.random() * sessionCount) + 1

      await client
        .prepare(`SELECT secret_hash, expires_at FROM session WHERE id = ${createId(String(id))}`)
        .bind()
        .all()

      return performance.now() - startedAt
    }

    // The first ones are slower.
    for (let index = 0; index < 20; index++) {
      await lookup()
    }

    const lookups: Promise<number>[] = [lookup()]
    const interval = setInterval(() => lookups.push(lookup()), lookupInterval)
    const startedAt = performance.now()
    await clean(driver)
    const total = performance.now() - startedAt
    clearInterval(interval)
    const waits = (await Promise.all(lookups)).toSorted((a, b) => a - b)
    records.push(await readRecords(d1))
    await close()

    results[`${backlog} ${run}, ${name}`] = {
      calls: cost.calls,
      "rows read": cost.rowsRead,
      "rows written": cost.rowsWritten,
      "slowest call": Math.round(cost.slowestCall),
      total: Math.round(total),
      "lookup p50": getPercentile(waits, 0.5),
      "lookup p95": getPercentile(waits, 0.95),
      "lookup max": getPercentile(waits, 1)
    }
  }

  expect(records[0]).toEqual(records[1])
})

afterAll(() => {
  console.log(`${sessionCount} sessions, all times in milliseconds`)
  console.table(results)
})
