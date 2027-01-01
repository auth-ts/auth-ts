import { afterEach, describe, expect, test, vi } from "vitest"
import type { IdOption } from "../src/ids"
import { DatabaseConstraintError } from "../src/database_adapter"
import { cleanDatabase, cleanRateLimits } from "../src/database_cleanup"
import { compileStep, type SQLStatement } from "../src/database_statements"
import type { SharedServer } from "../src/server"
import type { SQLDriver } from "../src/sql_database"
import { createCleanupSteps } from "../src/verification"
import { advanceTime, createTestApp, day, hour } from "./helpers/app"
import { createD1Database } from "./helpers/d1"
import {
  type CreateTestDatabase,
  createDrizzleNodeSQLiteDatabase,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase,
  type SchemaConfig,
  type TestDatabase
} from "./helpers/databases"

const batchSize = 1000
const maxAge = 30 * day
const now = 1_800_000_000_000
// Six kinds of each, see `fill`.
const recordCount = 6600

const schemaConfig: SchemaConfig = {
  authMethods: { password: true, passkey: false, signinCode: true, oauth: false },
  passkeyOnly: false,
  twoFactor: true,
  twoFactorTOTP: false,
  emailAddress: true,
  phoneNumber: false,
  username: false,
  ipCountry: false,
  rateLimitsInDatabase: true
}

const engines: Record<string, CreateTestDatabase> = {
  "node:sqlite": createSQLiteDatabase,
  "Drizzle on node:sqlite": createDrizzleNodeSQLiteDatabase,
  "local D1": createD1Database
}

const idOptions: Record<string, IdOption> = { text: {}, integer: "integer", uuid: "uuid" }

// SQL for the ID of record `i`. These aren't in the order of the rowid, and no integer fits in a number.
const ids: Record<string, string> = {
  text: "'x' || ((i * 7919) % 100003)",
  integer: "(i + 9007199254740992)",
  uuid: "PRINTF('%08x-0000-4000-8000-%012x', (i * 2654435761) % 4294967296, i)"
}

const count = (total: number) =>
  `WITH RECURSIVE numbers(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM numbers WHERE i < ${total})`

let database: TestDatabase

async function open(createDatabase: CreateTestDatabase, config: Partial<SchemaConfig> = {}) {
  vi.useFakeTimers({ toFake: ["Date"], now })
  database = await createDatabase({ ...schemaConfig, id: {}, ...config })
  return database
}

afterEach(async () => {
  vi.restoreAllMocks()
  await database.close()
})

// The functions that the adapter calls. What a test does itself doesn't go through them.
function getDriver(): SQLDriver {
  return (database.database as unknown as { driver: SQLDriver }).driver
}

/** Collects every statement, and runs `before` with its number first. */
function record(before: (call: number) => unknown = () => {}) {
  const driver = getDriver()
  const query = driver.query.bind(driver)
  const statements: (SQLStatement & { rowCount: number })[] = []
  let call = 0

  vi.spyOn(driver, "query").mockImplementation(async (statement, params) => {
    await before(++call)
    const rows = await query(statement, params)
    statements.push({ statement, params, rowCount: rows.length })
    // SQLite can return them in any order.
    return rows.toReversed()
  })

  return { statements, transaction: vi.spyOn(driver, "transaction") }
}

const getTable = ({ statement }: SQLStatement) => /^DELETE FROM (\w+) /.exec(statement)?.[1]

const clean = (allowRememberDevice = true, sessionMaxAge: number | null = null) =>
  cleanDatabase({
    database: database.database,
    allowRememberDevice,
    session: { maxAge: sessionMaxAge === null ? null : sessionMaxAge / 1000 }
  } as SharedServer)

// A rowid starts below zero, and has gaps. An integer ID is the rowid itself.
const rowid = (strategy: string) =>
  strategy === "integer" ? { name: "", value: "" } : { name: "rowid, ", value: "i * 7 - 9000, " }

async function fill(strategy = "text", total = recordCount): Promise<void> {
  const id = ids[strategy]!
  const { name, value } = rowid(strategy)
  const userId = id.replaceAll("i *", "1 *").replaceAll("(i +", "(1 +").replace(", i)", ", 1)")

  await database.query(`DELETE FROM verification`)
  await database.query(`DELETE FROM session`)
  await database.query(`DELETE FROM user`)

  await database.query(
    `INSERT INTO user (id, created_at, updated_at) VALUES (${userId}, ${now}, ${now})`
  )

  // 0: expired, 1: in its two hours, 2: active, 3: active but too old, 4: expired with a pending
  // verification, 5: expired with a verification that has expired too
  await database.query(
    `${count(total)} INSERT INTO session (${name}id, user_id, secret_hash, created_at, updated_at, expires_at) SELECT ${value}${id}, ${userId}, x'00', CASE i % 6 WHEN 3 THEN ${now - 2 * hour - maxAge} ELSE ${now - day} END, 0, CASE WHEN i % 6 IN (0, 4, 5) THEN ${now - 2 * hour} WHEN i % 6 = 1 THEN ${now - 2 * hour + 1} ELSE ${now + hour} END FROM numbers`
  )

  await database.query(
    `${count(total)} INSERT INTO verification (${name}id, action, session_id, created_at, updated_at, expires_at) SELECT ${value}${id}, CASE WHEN i % 6 < 2 THEN 'remembered_device' ELSE 'account_deletion' END, CASE WHEN i % 6 > 3 THEN ${id} END, 0, 0, CASE WHEN i % 6 IN (0, 3, 5) THEN ${now} ELSE ${now + 1} END FROM numbers`
  )
}

async function fillRateLimits(expired: number, active = 0): Promise<void> {
  await database.query(
    `${count(expired + active)} INSERT INTO rate_limit (key, count, reset_at) SELECT 'key' || i, 1, CASE WHEN i > ${expired} THEN ${now - day + 1} ELSE ${now - day} END FROM numbers`
  )
}

async function read(table: string, field = "id"): Promise<string[]> {
  const rows = await database.query(
    `SELECT CAST(${field} AS TEXT) AS value FROM ${table} ORDER BY rowid`
  )

  return rows.map(({ value }) => value as string)
}

const readAll = async () => ({
  verifications: await read("verification"),
  sessions: await read("session")
})

// Which of the six kinds are left.
async function expectKinds(strategy: string, sessions: number[], verifications: number[]) {
  const select = async (kinds: number[]) =>
    (
      await database.query(
        `${count(recordCount)} SELECT CAST(${ids[strategy]!} AS TEXT) AS value FROM numbers WHERE i % 6 IN (${kinds.join(", ")}) ORDER BY i`
      )
    ).map(({ value }) => value)

  expect(await readAll()).toEqual({
    sessions: await select(sessions),
    verifications: await select(verifications)
  })
}

const cases = Object.keys(engines).flatMap((engine) =>
  Object.keys(idOptions).flatMap((strategy) =>
    [false, true].map((isRenamed) => ({ engine, strategy, isRenamed }))
  )
)

describe.each(cases)("$engine, $strategy IDs, renamed: $isRenamed", (options) => {
  const { engine, strategy, isRenamed } = options

  test("batches delete what one transaction would", async () => {
    await open(engines[engine]!, {
      plural: isRenamed,
      camelCase: isRenamed,
      id: idOptions[strategy]
    })

    for (const [allowRememberDevice, sessionMaxAge] of [
      [true, null],
      [false, maxAge]
    ] as const) {
      const steps = createCleanupSteps(
        allowRememberDevice,
        new Date(),
        sessionMaxAge === null ? null : sessionMaxAge / 1000
      )

      await fill(strategy)

      // The statements without batches, as they still run next to other steps.
      for (const step of steps) {
        const { statement, params } = compileStep(step, "sqlite", database.ids)
        const values = params.map((param) => (typeof param === "string" ? `'${param}'` : param))
        await database.query(statement.replaceAll("?", () => String(values.shift())))
      }

      const expected = await readAll()
      await fill(strategy)
      const { statements, transaction } = record()
      await clean(allowRememberDevice, sessionMaxAge)

      expect(await readAll()).toEqual(expected)

      await expectKinds(
        strategy,
        sessionMaxAge === null ? [1, 2, 3, 4] : [1, 2, 4],
        allowRememberDevice ? [1, 2, 4] : [2, 4]
      )

      // Every verification that has expired is gone before the first session.
      expect(transaction).not.toHaveBeenCalled()

      const getBatches = (table: string, rowCounts: number[]) =>
        rowCounts.map((rowCount) => [isRenamed ? `${table}s` : table, rowCount])

      expect(statements.map((item) => [getTable(item), item.rowCount])).toEqual([
        ...getBatches(
          "verification",
          allowRememberDevice ? [1000, 1000, 1000, 300] : [1000, 1000, 1000, 1000, 400]
        ),
        ...getBatches(
          "session",
          sessionMaxAge === null ? [1000, 1000, 200] : [1000, 1000, 1000, 300]
        )
      ])

      vi.restoreAllMocks()
    }
  })
})

describe.each(Object.entries(engines))("%s", (_, createDatabase) => {
  test.each([
    { expired: 0, batches: [0] },
    { expired: 999, batches: [999] },
    { expired: 1000, batches: [1000, 0] },
    { expired: 1001, batches: [1000, 1] },
    { expired: 2000, batches: [1000, 1000, 0] }
  ])("$expired expired rate limits take $batches.length batches", async ({ expired, batches }) => {
    await open(createDatabase)
    await fillRateLimits(expired, 5)
    const { statements, transaction } = record()
    await cleanRateLimits(database.database)
    expect(statements.map(({ rowCount }) => rowCount)).toEqual(batches)
    expect(transaction).not.toHaveBeenCalled()
    expect(await read("rate_limit", "key")).toHaveLength(5)
  })

  test("the result is the same for any number of records", async () => {
    await open(createDatabase)
    await fillRateLimits(1500)
    const step = { delete: "rateLimit", where: { count: 1 }, cleanup: true } as const
    expect(await database.database.transaction([step, step])).toStrictEqual([undefined, undefined])
    await fillRateLimits(1500)
    expect(await database.database.delete("rateLimit", { where: {}, cleanup: true })).toBe(0)
    expect(await database.count("rate_limit")).toBe(0)
  })

  // As a number, the last rowid of the first batch would be 57 higher, and the next ones left out.
  test("no rowid is rounded or left out", async () => {
    await open(createDatabase, { id: "integer" })

    const insert = (values: string) =>
      database.query(
        `INSERT INTO verification (id, action, created_at, updated_at, expires_at) ${values}`
      )

    const values = `'signup', 0, 0, ${now}`
    const first = 2n ** 60n - 798n
    await insert(`VALUES (-9223372036854775808, ${values}), (-1, ${values}), (0, ${values})`)
    await insert(`${count(1999)} SELECT ${first} + i, ${values} FROM numbers`)
    await insert(`VALUES (9223372036854775807, ${values})`)
    const { statements } = record()
    await clean()
    expect(statements.slice(0, 3).map(({ rowCount }) => rowCount)).toEqual([1000, 1000, 3])
    expect(statements[1]!.params[0]).toBe(String(first + 997n))
    expect(BigInt(Number(first + 997n))).toBe(first + 997n + 57n)
    expect(await database.count("verification")).toBe(0)
  })

  test("continues after the highest rowid, also at the very last one", async () => {
    await open(createDatabase, { id: "integer" })

    await database.query(
      `${count(1000)} INSERT INTO verification (id, action, created_at, updated_at, expires_at) SELECT 9223372036854775807 - i + 1, 'signup', 0, 0, 0 FROM numbers`
    )

    const { statements } = record()
    await clean()
    expect(statements.slice(0, 2).map(({ rowCount }) => rowCount)).toEqual([1000, 0])
    expect(statements[1]!.params[0]).toBe("9223372036854775807")
  })

  test("what an interrupted cleanup deleted stays deleted, and the next one does the rest", async () => {
    await open(createDatabase)
    await fill()

    record((call) => {
      if (call === 3) {
        throw new Error("lost connection")
      }
    })

    await expect(clean(false, maxAge)).rejects.toThrow("lost connection")
    expect(await database.count("verification")).toBe(recordCount - 2 * batchSize)
    expect(await database.count("session")).toBe(recordCount)
    vi.restoreAllMocks()

    // Stops again, now between two batches of sessions.
    record((call) => {
      if (call === 5) {
        throw new Error("lost connection")
      }
    })

    await expect(clean(false, maxAge)).rejects.toThrow("lost connection")
    expect(await database.count("session")).toBe(recordCount - batchSize)
    vi.restoreAllMocks()
    await clean(false, maxAge)
    await expectKinds("text", [1, 2, 4], [2, 4])
  })

  test("several cleanups at once delete the same as one", async () => {
    await open(createDatabase)
    await fill()
    await Promise.all([clean(false, maxAge), clean(false, maxAge), clean(false, maxAge)])
    await expectKinds("text", [1, 2, 4], [2, 4])
  })

  test("checks each record again in the statement that deletes it", async () => {
    await open(createDatabase)
    await fill()
    await fillRateLimits(1500)
    // All three have expired, and are in the last batch.
    const [renewed, pending, deleted] = [6594, 6593, 6588].map((i) => `x${(i * 7919) % 100003}`)

    record(async (call) => {
      // The first batch of sessions has been deleted.
      if (call === 6) {
        expect(await database.count("session")).toBe(recordCount - batchSize)

        await database.query(
          `UPDATE session SET expires_at = ${now + hour} WHERE id = '${renewed}'`
        )

        await database.query(
          `INSERT INTO verification (id, action, session_id, created_at, updated_at, expires_at) VALUES ('new', 'account_deletion', '${pending}', ${now}, ${now}, ${now + hour})`
        )
      }

      // The first batch of rate limits has been deleted.
      if (call === 9) {
        expect(await database.count("rate_limit")).toBe(500)
        await database.query(`UPDATE rate_limit SET reset_at = ${now} WHERE key = 'key1500'`)
      }
    })

    await clean()
    const sessions = await read("session")
    expect(sessions).toContain(renewed)
    expect(sessions).toContain(pending)
    expect(sessions).not.toContain(deleted)
    expect(sessions).toHaveLength((recordCount / 6) * 4 + 2)
    expect(await read("verification")).toContain("new")
    await cleanRateLimits(database.database)
    expect(await read("rate_limit", "key")).toEqual(["key1500"])
  })

  test("next to other steps, all of it is undone", async () => {
    await open(createDatabase)
    await fill()
    const before = await readAll()
    const { statements, transaction } = record()
    const [verifications, sessions] = createCleanupSteps(false, new Date(), maxAge / 1000)
    const date = new Date()
    const user = { insert: "user", values: { id: "a", createdAt: date, updatedAt: date } } as const

    await expect(
      database.database.transaction([verifications!, user, sessions!, user])
    ).rejects.toThrow(DatabaseConstraintError)

    expect(await readAll()).toEqual(before)

    expect(
      await database.database.transaction([verifications!, { ...user, result: "count" }, sessions!])
    ).toStrictEqual([undefined, 1, undefined])

    expect(transaction).toHaveBeenCalledTimes(2)
    expect(statements).toEqual([])
    await expectKinds("text", [1, 2, 4], [2, 4])
  })
})

test("other requests get a turn between full batches, and a short cleanup never waits", async () => {
  await open(createSQLiteDatabase)
  await fillRateLimits(999)
  const timeout = vi.spyOn(globalThis, "setTimeout")
  await cleanRateLimits(database.database)
  expect(timeout).not.toHaveBeenCalled()

  // Something else gets its turn before the cleanup is over.
  await fillRateLimits(2500)
  const counts: number[] = []
  const timer = setInterval(() => void database.count("rate_limit").then((n) => counts.push(n)), 1)
  await cleanRateLimits(database.database)
  clearInterval(timer)
  expect(counts).toContain(1500)
  expect(counts).toContain(500)
})

test("each batch starts after the last one, and reads the table by rowid", async () => {
  await open(createSQLiteDatabase)
  await fill()
  const { statements } = record()
  await clean(false, maxAge)
  vi.restoreAllMocks()
  let previousTable: string | undefined

  for (const item of statements) {
    const { statement, params } = item
    const table = getTable(item)
    const plan = await getDriver().query(`EXPLAIN QUERY PLAN ${statement}`, params)
    const details = plan.map((row) => row.at(-1))

    expect(details).toContain(
      table === previousTable
        ? `SEARCH ${table} USING INTEGER PRIMARY KEY (rowid>?)`
        : `SCAN ${table}`
    )

    expect(details.join()).not.toContain("TEMP B-TREE")
    previousTable = table
  }
})

test("an error after some batches is logged, and the run doesn't count as completed", async () => {
  const app = await createTestApp({ createDatabase: createSQLiteDatabase, id: {} })
  database = app.database
  advanceTime(0)

  await database.query(
    `${count(1500)} INSERT INTO rate_limit (key, count, reset_at) SELECT 'key' || i, 1, 0 FROM numbers`
  )

  record((call) => {
    if (call === 4) {
      throw new Error("D1_ERROR: the query took too long")
    }
  })

  await expect(app.auth.cleanDatabase()).rejects.toThrow("took too long")
  expect(await database.count("rate_limit")).toBe(500)
  expect(app.logs.map(({ type }) => type)).toEqual(["background_job_run", "background_job_error"])
  app.logs.length = 0
  await app.auth.cleanDatabase()
  expect(await database.count("rate_limit")).toBe(0)

  expect(app.logs.map(({ type }) => type)).toEqual([
    "background_job_run",
    "background_job_run_completion"
  ])
})

// SQLite then uses that column for the name, so it doesn't identify a record or has no number.
const ownColumns = [
  ...[
    "1",
    "NULL",
    "i % 3",
    "-i",
    "i + 0.5",
    "CAST(i AS TEXT)",
    "NULLIF(i % 2, 0)",
    "IIF(i > 1000, CAST(i - 1000 AS TEXT), i)"
  ].map((value) => ({ columns: "_rowid_ ANY", value })),
  { columns: "rowId ANY", value: "1" },
  { columns: "_ROWID_ TEXT", value: "PRINTF('%05d', i)" },
  { columns: "oid ANY, rowid ANY, _rowid_ ANY", value: "1" }
]

test.each(
  ownColumns.flatMap((own) => ["text", "integer"].map((strategy) => ({ ...own, strategy })))
)(
  "an app's own columns $columns with $value change nothing, with $strategy IDs",
  async ({ columns, value, strategy }) => {
    await open(createSQLiteDatabase, { id: idOptions[strategy] })
    const tables = ["session", "verification", "rate_limit"]

    for (const table of tables) {
      const [created] = await database.query(
        `SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = '${table}'`
      )

      await database.query(`DROP TABLE ${table}`)
      // SQLite only accepts these names in a new table.
      await database.query((created!.sql as string).replace("(", `(${columns}, `))
    }

    await fillRateLimits(1500, 1200)
    await database.query("INSERT INTO user (id, created_at, updated_at) VALUES (1, 0, 0)")

    await database.query(
      `${count(2700)} INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at) SELECT i, 1, x'00', 0, 0, CASE WHEN i > 1500 THEN ${now} ELSE 0 END FROM numbers`
    )

    await database.query(
      `${count(2700)} INSERT INTO verification (id, action, created_at, updated_at, expires_at) SELECT i, 'remembered_device', 0, 0, CASE WHEN i > 1500 THEN ${now + 1} ELSE 0 END FROM numbers`
    )

    for (const table of tables) {
      const number = `CAST(${table === "rate_limit" ? "SUBSTR(key, 4)" : "id"} AS INTEGER)`

      const assignments = columns
        .split(", ")
        .map((column) => `${column.split(" ")[0]} = ${value.replace(/\bi\b/g, number)}`)

      await database.query(`UPDATE ${table} SET ${assignments.join(", ")}`)
    }

    const { statements } = record()
    await clean()
    await cleanRateLimits(database.database)
    expect(statements.map(({ rowCount }) => rowCount)).toEqual([1000, 500, 1000, 500, 1000, 500])

    for (const table of tables) {
      expect(await database.count(table)).toBe(1200)
    }
  }
)

// The generated tables never are, and integer IDs already need a rowid.
test("a table WITHOUT ROWID raises an error, and keeps its records", async () => {
  await open(createSQLiteDatabase)
  await database.query("DROP TABLE rate_limit")

  await database.query(
    "CREATE TABLE rate_limit (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL) WITHOUT ROWID"
  )

  await fillRateLimits(1)
  await expect(cleanRateLimits(database.database)).rejects.toThrow("no such column")
  expect(await database.count("rate_limit")).toBe(1)
})

test("Postgres still deletes everything in one transaction, or in one statement", async () => {
  await open(createDrizzlePostgresDatabase)

  await database.query(
    `INSERT INTO rate_limit (key, count, reset_at) SELECT 'key' || i, 1, 0 FROM GENERATE_SERIES(1, 1500) AS i`
  )

  const { statements, transaction } = record()
  await clean()
  expect(statements).toEqual([])
  expect(transaction).toHaveBeenCalledTimes(1)
  expect(transaction.mock.calls[0]![0]).toHaveLength(2)
  await cleanRateLimits(database.database)
  expect(transaction).toHaveBeenCalledTimes(1)

  expect(statements.map(({ statement }) => statement)).toEqual([
    'DELETE FROM "rate_limit" WHERE "key" IN (SELECT "rate_limit"."key" FROM "rate_limit" WHERE "rate_limit"."reset_at" <= $1 FOR UPDATE SKIP LOCKED)'
  ])

  expect(await database.count("rate_limit")).toBe(0)
})
