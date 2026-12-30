import { CockroachDatabase, CockroachDialect } from "drizzle-orm/cockroach-core"
import { drizzle as drizzleD1 } from "drizzle-orm/d1"
import { MsSqlDatabase, MsSqlDialect } from "drizzle-orm/mssql-core"
import { drizzle as drizzleMySQL } from "drizzle-orm/mysql-proxy"
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http"
import { drizzle as drizzleSingleStore } from "drizzle-orm/singlestore-proxy"
import { drizzle as drizzleStableD1 } from "drizzle-orm-stable/d1"
import { GelDatabase, GelDialect } from "drizzle-orm-stable/gel-core"
import { drizzle as drizzleStableMySQL } from "drizzle-orm-stable/mysql-proxy"
import { drizzle as drizzleStableNeon } from "drizzle-orm-stable/neon-http"
import { MongoClient } from "mongodb"
import { describe, expect, onTestFinished, test, vi } from "vitest"
import { withOptionalFlags } from "../src/account_requirements"
import { type DatabaseAdapter, DatabaseConstraintError, type Step } from "../src/adapters"
import { drizzleAdapter } from "../src/adapters/drizzle"
import { mongodbAdapter } from "../src/adapters/mongodb"
import { sqlAdapter } from "../src/adapters/sql"
import { getSQLDetails } from "../src/database_names"
import type { IdOption } from "../src/ids"
import { createAuth } from "../src/index"
import * as root from "../src/index"
import { keepStatements, openD1, runD1Batch } from "./helpers/d1"
import { createSchemaSQL } from "./helpers/databases"
import { createText } from "./helpers/id_tests"

const url = "postgresql://user:password@localhost/db"
const d1 = { prepare: vi.fn(), batch: vi.fn() } as never
const client = new MongoClient("mongodb://127.0.0.1:1")
const driver = { query: vi.fn(async () => []), transaction: vi.fn(async () => []) }
const noRows = async () => ({ rows: [] })

describe("drizzleAdapter", () => {
  test.each([
    ["Drizzle 1.0 on D1", drizzleD1(d1), "sqlite"],
    ["Drizzle 0.45 on D1", drizzleStableD1(d1), "sqlite"],
    ["Drizzle 1.0 on Neon", drizzleNeon(url), "postgresql"],
    ["Drizzle 0.45 on Neon", drizzleStableNeon(url), "postgresql"]
  ])("knows the dialect of %s", (_, db, dialect) => {
    expect(getSQLDetails(drizzleAdapter(db))).toEqual({
      dialect,
      names: { plural: false, camelCase: false }
    })

    const { names } = getSQLDetails(drizzleAdapter(db, { plural: true, camelCase: true }))!
    expect(names).toEqual({ plural: true, camelCase: true })
    expect(drizzleAdapter(db).makesUserIds).toBe(false)
    expect(drizzleAdapter(db, { id: "integer" }).makesUserIds).toBe(true)
    expect(drizzleAdapter(db, { id: "uuid" }).makesUserIds).toBe(dialect === "postgresql")
    expect(drizzleAdapter(db, { id: { user: () => "a" } }).makesUserIds).toBe(false)
    expect(drizzleAdapter(db, { id: { session: "integer" } }).makesUserIds).toBe(false)
  })

  // They would only fail at the first query, or work until something is different.
  test.each<[string, any]>([
    ["MySQL", drizzleMySQL(noRows)],
    ["MySQL on Drizzle 0.45", drizzleStableMySQL(noRows)],
    ["SingleStore", drizzleSingleStore(noRows)],
    ["SQL Server", new MsSqlDatabase(new MsSqlDialect(), {} as never, {} as never)],
    ["Gel", new GelDatabase(new GelDialect(), {} as never, {} as never)],
    ["CockroachDB", new CockroachDatabase(new CockroachDialect(), {} as never, {} as never)]
  ])("refuses %s", (_, db) => {
    expect(() => drizzleAdapter(db)).toThrow(
      "drizzleAdapter needs a Drizzle connection on SQLite or Postgres"
    )
  })

  test("refuses what isn't a connection", () => {
    // @ts-expect-error missing, such as from a file that imports this one
    expect(() => drizzleAdapter(undefined)).toThrow("but it has no all function")
    // @ts-expect-error it's a D1 binding, without drizzle()
    expect(() => drizzleAdapter(d1 as { prepare(): void })).toThrow("but it has no all function")
    // @ts-expect-error it's drizzleAdapter(db)
    expect(() => drizzleAdapter({ db: drizzleD1(d1) })).toThrow("but it has no all function")
  })
})

describe("sqlAdapter", () => {
  test("needs a dialect and both functions", () => {
    // @ts-expect-error it would run as one of them without an error
    expect(() => sqlAdapter(driver)).toThrow("the options of sqlAdapter must be an object")
    const message = 'sqlAdapter needs a dialect, which is "sqlite" or "postgresql"'
    // @ts-expect-error nothing else can tell
    expect(() => sqlAdapter(driver, {})).toThrow(message)
    // @ts-expect-error it's postgresql
    expect(() => sqlAdapter(driver, { dialect: "postgres" })).toThrow(message)
    const { query, transaction } = driver

    // @ts-expect-error transaction is missing
    expect(() => sqlAdapter({ query }, { dialect: "sqlite" })).toThrow(
      "sqlAdapter needs your functions that run SQL, but it has no transaction function"
    )

    // @ts-expect-error query is missing
    expect(() => sqlAdapter({ transaction }, { dialect: "sqlite" })).toThrow("no query function")
    // @ts-expect-error the functions come first
    expect(() => sqlAdapter({ ...driver, dialect: "sqlite" })).toThrow("must be an object")
    expect(driver.query).not.toHaveBeenCalled()
  })

  test("says which dialect it was given", () => {
    const adapter = sqlAdapter(driver, { dialect: "postgresql", id: "uuid", plural: true })
    const names = { plural: true, camelCase: false }
    expect(getSQLDetails(adapter)).toEqual({ dialect: "postgresql", names })
    expect(adapter.id).toBe("uuid")
    expect(adapter.makesUserIds).toBe(true)
    expect(sqlAdapter(driver, { dialect: "sqlite", id: "uuid" }).makesUserIds).toBe(false)
  })

  test("a driver can be a class with more than its two functions", async () => {
    class Connection {
      public banana = 1
      private rows = [[1]]

      public async query(): Promise<unknown[][]> {
        return this.rows
      }

      public async transaction(): Promise<unknown[][][]> {
        return [this.rows]
      }
    }

    const adapter = sqlAdapter(new Connection(), { dialect: "sqlite" })
    expect(await adapter.count("user", { where: {} })).toBe(1)
    expect(await adapter.transaction([{ count: "user", where: {} }])).toEqual([1])
  })
})

describe("mongodbAdapter", () => {
  test("takes a client or a function", () => {
    expect(mongodbAdapter(client)).toMatchObject({ makesUserIds: false })
    expect(mongodbAdapter(async () => [], { id: "uuid" }).id).toBe("uuid")
    expect(getSQLDetails(mongodbAdapter(client))).toBeUndefined()

    // @ts-expect-error pass the client, not its database
    expect(() => mongodbAdapter(client.db())).toThrow(
      "mongodbAdapter needs a MongoClient, or a function that runs the steps, but it has no db function"
    )

    // @ts-expect-error the client is missing
    expect(() => mongodbAdapter()).toThrow("mongodbAdapter needs a MongoClient")
  })
})

const text: any = "false"
const db = drizzleD1(d1)

// Each factory with options that TypeScript doesn't check.
const factories: [string, (options: any) => unknown, { switches: boolean }][] = [
  ["drizzleAdapter", (options) => drizzleAdapter(db, options), { switches: true }],
  [
    "sqlAdapter",
    (options) => sqlAdapter(driver, options && { dialect: "sqlite", ...options }),
    { switches: true }
  ],
  ["mongodbAdapter", (options) => mongodbAdapter(client, options), { switches: false }]
]

describe.each(factories)("the options of %s", (name, create, { switches }) => {
  test("have to exist", () => {
    // Ignoring one would look for other tables, for example.
    expect(() => create({ camelcase: true })).toThrow(`Unknown option "${name}.camelcase"`)
    expect(() => create({ provider: "pg" })).toThrow(`Unknown option "${name}.provider"`)
    expect(() => create({ ids: "integer" })).toThrow(`Unknown option "${name}.ids"`)
    expect(() => create(null)).toThrow(`the options of ${name} must be an object`)
  })

  test("have to be true or false for names", () => {
    for (const option of ["plural", "camelCase"]) {
      expect(() => create({ [option]: text })).toThrow(
        switches ? `${name}.${option} must be true or false` : `Unknown option "${name}.${option}"`
      )
    }
  })

  test("have IDs that the database can have", () => {
    const createId = () => "a"
    const ids: IdOption[] = ["uuid", createId, { default: "uuid", user: createId }]

    for (const id of ids) {
      expect(create({ id })).toMatchObject({ id })
    }

    expect(create({ id: undefined })).toMatchObject({ id: undefined })
    expect(() => create({ id: "serial" })).toThrow("database.id must be")
    expect(() => create({ id: { users: "uuid" } })).toThrow("database.id has no table 'users'")
  })
})

test("the root has no adapters, so an app only loads its own", () => {
  const names = Object.keys(root).filter((name) => /adapter|database|drizzle|mongo|sql/i.test(name))
  expect(names).toEqual([])
})

describe("a write that Postgres undoes because of another one", () => {
  const times = { createdAt: new Date(1), updatedAt: new Date(1) }
  const createError = (code: string) => Object.assign(new Error(`failed with ${code}`), { code })

  function createDatabase(...results: (unknown[][] | string)[]) {
    const run = () => {
      const result = results.shift()!

      if (typeof result === "string") {
        throw createError(result)
      }

      return result
    }

    const query = vi.fn(async (_statement: string, _params: unknown[]) => run())
    const transaction = vi.fn(async (_statements: unknown[]) => [run(), [[1]]])
    const database = sqlAdapter({ query, transaction }, { dialect: "postgresql" })
    return { database, query, transaction }
  }

  type Database = ReturnType<typeof createDatabase>["database"]

  const writes: [string, (database: Database) => Promise<number>][] = [
    ["insert", (database) => database.insert("user", { values: { id: "a", ...times } })],
    ["update", (database) => database.update("user", { where: { id: "a" }, set: { name: "b" } })],
    ["delete", (database) => database.delete("user", { where: { id: "a" } })]
  ]

  test.each(writes)("%s runs again", async (_, write) => {
    const { database, query } = createDatabase("40001", [[1]])
    expect(await write(database)).toBe(1)
    expect(query).toHaveBeenCalledTimes(2)
    expect(query.mock.calls[1]).toEqual(query.mock.calls[0])
  })

  const update = writes[1]![1]

  test.each(["40001", "40P01"])("runs up to 20 times after %s", async (code) => {
    const { database, query } = createDatabase(...Array.from({ length: 19 }, () => code), [[1]])
    expect(await update(database)).toBe(1)
    expect(query).toHaveBeenCalledTimes(20)

    const failing = createDatabase(...Array.from({ length: 30 }, () => code))
    await expect(update(failing.database)).rejects.toMatchObject({ code })
    expect(failing.query).toHaveBeenCalledTimes(20)
  })

  // With the last three, it could have been saved.
  test.each(["23505", "42P01", "57014", "40003", "08006", "ECONNRESET"])(
    "runs once if it fails with %s",
    async (code) => {
      const { database, query } = createDatabase(code, [[1]])
      const error: unknown = await update(database).catch((error: unknown) => error)
      expect(error instanceof DatabaseConstraintError).toBe(code === "23505")
      expect(error).toHaveProperty("message", `failed with ${code}`)
      expect(query).toHaveBeenCalledTimes(1)
    }
  )

  test("stops at an error that isn't about another write", async () => {
    const { database, query } = createDatabase("40001", "ECONNRESET", [[1]])
    await expect(update(database)).rejects.toMatchObject({ code: "ECONNRESET" })
    expect(query).toHaveBeenCalledTimes(2)
  })

  test("a read isn't sent again", async () => {
    const { database, query } = createDatabase("40001", [[1]])
    await expect(database.count("user", { where: {} })).rejects.toMatchObject({ code: "40001" })
    expect(query).toHaveBeenCalledTimes(1)
  })

  test("a transaction runs again as a whole, and never one of its steps", async () => {
    const { database, query, transaction } = createDatabase("40P01", [[1]])

    const results = await database.transaction([
      { update: "user", where: { id: "a" }, set: {}, result: "count" },
      { count: "user", where: {} }
    ])

    expect(results).toEqual([1, 1])
    expect(transaction).toHaveBeenCalledTimes(2)
    expect(transaction.mock.calls[0]![0]).toHaveLength(2)
    expect(transaction.mock.calls[1]).toEqual(transaction.mock.calls[0])
    expect(query).not.toHaveBeenCalled()
  })
})

test("an adapter can be in several createAuth calls", () => {
  const database = drizzleAdapter(db, { plural: true })
  const options = { database, emailAddress: { sendCode: vi.fn() }, password: true } as const
  expect(createAuth(options)).toBeDefined()
  expect(createAuth({ ...options, passkey: true })).toBeDefined()
})

describe("an adapter that can't be changed", () => {
  // Its methods need the adapter itself, not only something that has it as a prototype.
  class FrozenAdapter {
    readonly id = { user: () => "made" }
    #sent: unknown[][] = []

    constructor() {
      Object.freeze(this)
    }

    #send(...call: unknown[]): any {
      this.#sent.push(call)
      return null
    }

    takeSent = () => this.#sent.splice(0)
    findOne(...input: unknown[]) {
      return this.#send("findOne", ...input)
    }
    findMany(...input: unknown[]) {
      return this.#send("findMany", ...input)
    }
    count(...input: unknown[]) {
      return this.#send("count", ...input)
    }
    insert(...input: unknown[]) {
      return this.#send("insert", ...input)
    }
    update(...input: unknown[]) {
      return this.#send("update", ...input)
    }
    delete(...input: unknown[]) {
      return this.#send("delete", ...input)
    }
    transaction(...input: unknown[]) {
      return this.#send("transaction", ...input)
    }
  }

  Object.freeze(FrozenAdapter.prototype)

  const options = {
    emailAddress: { sendCode: async () => {} },
    signinCode: true,
    setCookie() {}
  } as const

  test("gets each step with the flags that an app doesn't have", async () => {
    const adapter = new FrozenAdapter()
    const database = adapter as unknown as DatabaseAdapter
    const one = { ...options, database, passkey: { allowPasskeyOnly: true } } as const
    const apps = [createAuth({ ...options, database }), createAuth(one)]
    const flags: unknown[] = []

    for (const auth of apps) {
      await expect(auth.getUser("a")).rejects.toThrow()
      const [[method, table, input]] = adapter.takeSent() as [[string, string, Step]]
      expect([method, table]).toEqual(["findOne", "user"])
      flags.push(input.optionalFlags)
    }

    expect(flags).toEqual([["passkeyOnly", "twoFactorEnabled"], ["twoFactorEnabled"]])
  })

  test("runs every method on itself, and keeps what else it has", async () => {
    const adapter = new FrozenAdapter()
    const database = adapter as unknown as DatabaseAdapter
    const optionalFlags = ["passkeyOnly"] as const
    const wrapped = withOptionalFlags(database, optionalFlags)
    const where = { id: "a" }

    for (const method of ["findOne", "findMany", "count", "insert", "update", "delete"] as const) {
      await (wrapped[method] as any)("user", { where })
      expect(adapter.takeSent()).toEqual([[method, "user", { where, optionalFlags }]])
    }

    const steps = [{ update: "user", where, set: {} }] as const
    await wrapped.transaction(steps)
    expect(adapter.takeSent()).toEqual([["transaction", [{ ...steps[0], optionalFlags }]]])
    expect(steps[0]).not.toHaveProperty("optionalFlags")
    expect(wrapped.id).toBe(adapter.id)
    expect(withOptionalFlags(database, [])).toBe(database)

    const drizzle = Object.freeze(drizzleAdapter(drizzleD1(d1), { id: "integer", plural: true }))
    const wrappedDrizzle = withOptionalFlags(drizzle, optionalFlags)
    expect(getSQLDetails(wrappedDrizzle)).toEqual(getSQLDetails(drizzle))
    expect(getSQLDetails(wrappedDrizzle)?.names.plural).toBe(true)
    expect(wrappedDrizzle).toMatchObject({ id: "integer", makesUserIds: true })
  })

  test("can be a frozen copy of one of ours", () => {
    const database = Object.freeze({ ...mongodbAdapter(async () => []) })
    expect(() => createAuth({ ...options, database })).not.toThrow()
  })
})

describe("steps that only lock", () => {
  const lock = { update: "user", where: { id: "a" }, set: {} } as const
  const count = { count: "user", where: {} } as const
  const times = { createdAt: new Date(1), updatedAt: new Date(1) }
  const insert = { insert: "user", values: { id: "a", ...times }, result: "id" } as const

  test("aren't sent to D1", async () => {
    const { databases, close } = await openD1(1)
    onTestFinished(close)
    const [binding] = databases

    const schema = createSchemaSQL(
      {
        id: createText,
        authMethods: { password: false, passkey: false, signinCode: true, oauth: false },
        passkeyOnly: false,
        twoFactor: false,
        twoFactorTOTP: false,
        emailAddress: true,
        phoneNumber: false,
        username: false,
        ipCountry: false,
        rateLimitsInDatabase: false
      },
      "sqlite"
    )

    await runD1Batch(binding!, schema.split(";\n"))
    const kept = keepStatements(binding!)
    const batch = vi.fn(kept.batch)
    const database = drizzleAdapter(drizzleD1({ ...kept, batch } as never))

    // D1 refuses a batch without statements.
    expect(await database.transaction([])).toStrictEqual([])
    expect(await database.transaction([lock])).toStrictEqual([undefined])
    expect(await database.transaction([lock, lock])).toStrictEqual([undefined, undefined])
    expect(batch).not.toHaveBeenCalled()

    const counted = { ...lock, result: "count" } as const
    const change = { ...lock, set: { name: "Ada" } } as const

    expect(
      await database.transaction([lock, insert, lock, count, change, counted, lock])
    ).toStrictEqual([undefined, "a", undefined, 1, undefined, 1, undefined])

    expect(batch.mock.calls.map(([statements]) => statements.length)).toEqual([4])
    expect(await database.transaction([counted])).toStrictEqual([1])
    expect(await database.update("user", { where: lock.where, set: {} })).toBe(1)

    expect(await database.findMany("user", { where: {}, select: ["name"] })).toEqual([
      { name: "Ada" }
    ])
  })

  test("are sent to every other database, but never nothing at all", async () => {
    const transaction = vi.fn(async (statements: unknown[]) => statements.map(() => []))
    const database = sqlAdapter({ ...driver, transaction }, { dialect: "sqlite" })
    expect(await database.transaction([])).toStrictEqual([])
    expect(transaction).not.toHaveBeenCalled()
    expect(await database.transaction([lock, lock])).toStrictEqual([undefined, undefined])
    expect(transaction.mock.calls.map(([statements]) => statements.length)).toEqual([2])
  })
})
