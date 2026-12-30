import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"
import { sqlAdapter } from "../src/adapters/sql"
import { type Dialect } from "../src/database_names"
import { compileStep } from "../src/database_statements"
import {
  type DatabaseAdapter,
  type DeleteStep,
  type FieldName,
  type FindOneInput,
  parent,
  type Step,
  type WriteStep
} from "../src/adapters"
import {
  type CreateTestDatabase,
  createDocumentTestDatabase,
  createDrizzleD1Database,
  createDrizzleNodeSQLiteDatabase,
  createDrizzlePostgresDatabase,
  createDrizzleSQLiteProxyDatabase,
  createDrizzleStablePostgresDatabase,
  createDrizzleStableSQLiteProxyDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys,
  type SchemaConfig,
  type TestDatabase
} from "./helpers/databases"
import { createDocumentDatabase, DocumentDatabase } from "./helpers/document_database"
import {
  createMongoDatabase,
  type MongoServer,
  startMongo,
  startMongoTimeout
} from "./helpers/mongo_database"
import {
  createSurrealDatabase,
  hasSurreal,
  startSurreal,
  type SurrealServer
} from "./helpers/surreal_database"
import { testAdapter } from "./helpers/adapter_tests"
import { nameIds } from "./helpers/named_ids"
import { testReferences } from "./helpers/reference_tests"
import { getStatement } from "./helpers/steps"

// Dates that are a millisecond apart, so no database can round them.
const at = (milliseconds: number) => new Date(milliseconds)

let mongo: MongoServer | null = null
let surreal: SurrealServer | null = null

beforeAll(async () => {
  mongo = await startMongo()
  surreal = hasSurreal ? await startSurreal() : null
}, startMongoTimeout)

afterAll(async () => {
  await mongo?.stop()
  surreal?.process.kill()
})

const everything: SchemaConfig = {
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

const sqlDatabases = {
  "sqlAdapter on SQLite": createSQLiteDatabase,
  "sqlAdapter on SQLite without foreign keys": createSQLiteDatabaseWithoutForeignKeys,
  "Drizzle 1.0 on node:sqlite": createDrizzleNodeSQLiteDatabase,
  "Drizzle 1.0 on the SQLite proxy": createDrizzleSQLiteProxyDatabase,
  "Drizzle 0.45 on the SQLite proxy": createDrizzleStableSQLiteProxyDatabase,
  "Drizzle on Cloudflare D1": createDrizzleD1Database,
  "Drizzle 1.0 on Postgres": createDrizzlePostgresDatabase,
  "Drizzle 0.45 on Postgres": createDrizzleStablePostgresDatabase
}

interface Case {
  name: string
  open: () => Promise<TestDatabase>
}

const cases: Case[] = [
  ...Object.entries(sqlDatabases).flatMap(([name, createDatabase]) =>
    [
      { plural: false, camelCase: false },
      { plural: true, camelCase: false },
      { plural: false, camelCase: true },
      { plural: true, camelCase: true }
    ].map((names) => ({
      name: `${name}, plural: ${String(names.plural)}, camelCase: ${String(names.camelCase)}`,
      open: () => (createDatabase as CreateTestDatabase)({ ...everything, ...names })
    }))
  ),
  { name: "documents in memory", open: createDocumentDatabase },
  { name: "MongoDB", open: () => createMongoDatabase(mongo!) },
  ...(hasSurreal ? [{ name: "SurrealDB", open: () => createSurrealDatabase(surreal!) }] : [])
]

// These check references themselves.
const referenceCases: Case[] = [
  { name: "SQLite", open: () => createSQLiteDatabase(everything) },
  { name: "Drizzle on Cloudflare D1", open: () => createDrizzleD1Database(everything) },
  { name: "Drizzle 1.0 on Postgres", open: () => createDrizzlePostgresDatabase(everything) },
  { name: "MongoDB", open: () => createMongoDatabase(mongo!) }
]

test("refuses what an adapter doesn't have to support", async () => {
  const user = { table: "user", where: { id: "b" }, select: ["name"] } as const

  const changedUser = { id: "b", name: "Grace" }
  const changedLimit = { key: "b", count: 1 }
  const times = { createdAt: at(1), updatedAt: at(1) }
  const code = { id: "a", action: "signup", ...times, expiresAt: at(1) }

  const steps: Step[] = [
    // @ts-expect-error also when it isn't written here
    { update: "user", where: { id: "a" }, set: changedUser },
    // @ts-expect-error or in a conflict
    { insert: "rateLimit", values: { key: "a" }, onConflict: [{ set: changedLimit }] },
    // @ts-expect-error an ID never changes
    { update: "user", where: { id: "a" }, set: { id: "b" } },
    // @ts-expect-error neither does the key of a limit
    { update: "rateLimit", where: { key: "a" }, set: { key: "b" } },
    // @ts-expect-error there is no parent record to count with
    { count: "user", where: { updatedAt: parent("createdAt") } },
    // @ts-expect-error or in a record that has to exist
    {
      update: "user",
      from: { table: "user", where: { id: "a", name: parent("name") } },
      where: {},
      set: {}
    },
    // @ts-expect-error looking for the column takes another request
    { findOne: "user", where: { passkeyOnly: true }, select: ["id"], optional: ["passkeyOnly"] },
    // @ts-expect-error a flag isn't a number
    { update: "user", where: { id: "a" }, set: { passkeyOnly: 1 } },
    // @ts-expect-error also in a condition
    { count: "verification", where: { identityVerified: 0 } },
    // @ts-expect-error or in a list
    { count: "user", where: { twoFactorEnabled: { in: [0, 1] } } },
    // @ts-expect-error and it can't be compared
    { count: "user", where: { twoFactorEnabled: { gt: 0 } } },
    // @ts-expect-error or added to
    { update: "user", where: { id: "a" }, set: { twoFactorEnabled: { increment: 1 } } },
    // @ts-expect-error only a flag has a value when its field is missing
    { count: "user", where: { name: { optional: "Ada" } } },
    // @ts-expect-error and only flags can be compared with it
    { count: "user", where: { passkeyOnly: { optional: 1 } } },
    { count: "user", where: { passkeyOnly: { optional: true } } },
    // The key of an authenticator app isn't the key of its record.
    { update: "twoFactor", where: { id: "a" }, set: { key: null } },
    // @ts-expect-error a cleanup leaves some out, so there is nothing to count
    { delete: "session", where: {}, cleanup: true, result: "count" },
    // @ts-expect-error there is no other result
    { delete: "session", where: {}, result: "records" },
    // @ts-expect-error the ID of a record that was already there isn't the new one
    { insert: "user", values: { id: "a", ...times }, onConflict: [{ set: {} }], result: "id" },
    // @ts-expect-error the same goes for one that is found by other fields
    {
      insert: "verification",
      values: { ...code, targetId: "a" },
      onConflict: [{ set: {} }],
      conflictFields: ["targetId", "action"],
      result: "id"
    },
    // @ts-expect-error these only mean something with onConflict
    { insert: "verification", values: code, conflictFields: ["targetId", "action"], result: "id" },
    // @ts-expect-error a limit has no ID
    { insert: "rateLimit", values: { key: "a", count: 1, resetAt: 1 }, result: "id" },
    // The rest can all be asked for.
    { insert: "user", values: { id: "a", ...times }, result: "id" },
    { insert: "user", values: { id: "a", ...times }, onConflict: [{ set: {} }], result: "count" },
    { insert: "user", values: { id: "a", ...times }, onConflict: [{ set: {} }] },
    {
      insert: "verification",
      values: code,
      onConflict: [{ set: {} }],
      conflictFields: ["targetId", "action"],
      result: "count"
    }
  ]

  expect(steps).toHaveLength(26)

  const { database, close } = await createSQLiteDatabase(everything)

  await expect(
    database.findOne("user", {
      where: { id: "a" },
      select: ["id"],
      include: { id: user }
    })
  ).rejects.toThrow("'id' is both a selected field and a related record")

  await close()
})

test("a count that may not be asked for may not be there", async () => {
  const database: DatabaseAdapter = new DocumentDatabase()

  const run = async (result?: "count") => {
    const [count] = await database.transaction([
      { delete: "session", where: {}, ...(result && { result }) }
    ])

    // @ts-expect-error it can be undefined
    const number: number = count
    return number
  }

  expect(await run()).toBeUndefined()
  expect(await run("count")).toBe(0)
})

test("a step from somewhere else can be counted", async () => {
  const database: DatabaseAdapter = new DocumentDatabase()
  const counted = { delete: "session", where: {}, result: "count" } as const
  const step: DeleteStep<"session"> = counted
  const steps: DeleteStep<"session">[] = [step]
  // @ts-expect-error it can be a number
  const result: [undefined] = await database.transaction([step])
  // @ts-expect-error so can these
  const results: undefined[] = await database.transaction(steps)
  // @ts-expect-error and a copy
  const copy: [undefined] = await database.transaction([{ ...step }])
  expect([result, results, copy]).toEqual([[0], [0], [0]])
})

test("a field that may not be selected may not be there", async () => {
  const database: DatabaseAdapter = new DocumentDatabase()
  await database.insert("user", { values: { id: "a", createdAt: at(1), updatedAt: at(1) } })
  const where = { id: "a" }

  async function find(select: FieldName<"user">[], withId: boolean) {
    const every = (await database.findOne("user", { where, select }))!

    const some = (await database.findOne("user", {
      where,
      select: ["createdAt", ...(withId ? (["id"] as const) : [])]
    }))!

    const either = (await database.findOne("user", {
      where,
      select: withId ? ["id", "createdAt"] : ["createdAt"]
    }))!

    const [related] = await database.transaction([
      {
        findOne: "user",
        where,
        select: [],
        include: { user: { table: "user", where, select: withId ? ["id"] : [] } }
      }
    ])

    const [first] = await database.findMany("user", {
      where,
      select: [withId ? "id" : "createdAt", "updatedAt"]
    })

    const createdAt: Date[] = [some.createdAt, either.createdAt]
    const updatedAt: Date = first!.updatedAt

    const ids: string[] = [
      // @ts-expect-error it can be missing
      every.id,
      // @ts-expect-error it can be missing
      some.id,
      // @ts-expect-error it can be missing
      either.id,
      // @ts-expect-error it can be missing
      related!.user!.id,
      // @ts-expect-error it can be missing
      first!.id
    ]

    return { createdAt, updatedAt, ids }
  }

  const missing = undefined

  expect(await find(["createdAt"], false)).toEqual({
    createdAt: [at(1), at(1)],
    updatedAt: at(1),
    ids: [missing, missing, missing, missing, missing]
  })

  expect(await find(["id"], true)).toEqual({
    createdAt: [at(1), at(1)],
    updatedAt: at(1),
    ids: ["a", "a", "a", "a", "a"]
  })

  const include = { user: { table: "user", where, select: ["id"] } } as const

  for (const withUser of [false, true]) {
    const options = { where, select: ["id"], ...(withUser ? { include } : {}) } as const
    const user = (await database.findOne("user", options))!
    const [first] = await database.findMany("user", options)
    // @ts-expect-error it can be missing
    const related: ({ id: string } | null)[] = [user.user, first!.user]
    expect(related).toEqual(withUser ? [{ id: "a" }, { id: "a" }] : [missing, missing])
  }
})

test("a related record that may not be asked for may not be there", async () => {
  const { database, ids: columns, close } = await createSQLiteDatabase(everything)
  const adapter = nameIds(database, columns.user.storage)
  await adapter.insert("user", { values: { id: "a", createdAt: at(1), updatedAt: at(1) } })
  const where = { id: "a" }
  const include = { user: { table: "user", where, select: ["id"] } } as const

  const read = (input: FindOneInput<"user", readonly ["id"], typeof include>) =>
    adapter.findOne("user", input)

  const user: { id: string } | null = (await read({ where, select: ["id"], include }))!.user
  expect(user).toEqual({ id: "a" })
  // @ts-expect-error the result would promise it
  expect(await read({ where, select: ["id"] })).toEqual({ id: "a" })

  const options = { where, select: ["id"], include: undefined } as const
  const one = await adapter.findOne("user", options)
  const [first] = await adapter.findMany("user", options)
  const [step] = await adapter.transaction([{ findOne: "user", ...options }])
  const ids: string[] = [one!.id, first!.id, step!.id]
  expect(ids).toEqual(["a", "a", "a"])

  // The types allow a record for any name, whether or not it was asked for.
  const none: Record<string, (typeof include)["user"]> = {}
  const some = { ...none, user: include.user } as typeof none & typeof include
  const empty = await adapter.findOne("user", { where, select: ["id"], include: none })
  const mixed = await adapter.findOne("user", { where, select: ["id"], include: some })
  const absent: NonNullable<typeof empty>["other"] = undefined
  const alsoAbsent: NonNullable<typeof mixed>["other"] = undefined
  const present: { id: string } | null = mixed!.user
  expect([empty!.other, mixed!.other, present]).toEqual([absent, alsoAbsent, { id: "a" }])
  await close()
})

test("only returns rows that are counted", () => {
  const values = { key: "a", count: 1, resetAt: 1 }
  const when = [{ missing: "user", where: {} }] as const

  const steps: WriteStep[] = [
    { insert: "rateLimit", values },
    { insert: "rateLimit", values, when, onConflict: [{ set: { count: 1 } }] },
    { update: "user", where: { id: "a" }, set: {} },
    { delete: "session", where: { userId: "a" } },
    { delete: "verification", where: { userId: "a" }, cascade: true }
  ]

  for (const step of steps) {
    const statement = getStatement(step)
    expect(statement).not.toContain("RETURNING")
    expect(getStatement({ ...step, result: "count" } as Step)).toBe(`${statement} RETURNING 1`)
  }
})

test("only Postgres gets flags as booleans", () => {
  const step: Step = {
    insert: "verification",
    from: { table: "user", where: { id: "a", passkeyOnly: { not: true } } },
    values: { id: "x", identityVerified: false },
    when: [{ exists: "user", where: { twoFactorEnabled: { in: [true, false] } } }],
    onConflict: [{ where: { identityVerified: false }, set: { identityVerified: true } }]
  }

  const flags = (dialect: Dialect) =>
    compileStep(step, dialect).params.filter((param) => typeof param !== "string")

  expect(flags("postgresql")).toEqual([false, true, true, false, true, false])
  expect(flags("sqlite")).toEqual([0, 1, 1, 0, 1, 0])
})

test("a flag is never read as false by accident", async () => {
  const read = async (value: unknown) => {
    const database = sqlAdapter(
      {
        query: async () => [[value]],
        transaction: async () => []
      },
      { dialect: "sqlite" }
    )

    const user = await database.findOne("user", { where: {}, select: ["twoFactorEnabled"] })
    return user!.twoFactorEnabled
  }

  for (const value of [true, 1, 1n]) {
    expect(await read(value)).toBe(true)
  }

  for (const value of [false, 0, 0n]) {
    expect(await read(value)).toBe(false)
  }

  const invalid = ["0", "1", "t", "f", "true", "false", "", 2, undefined, [0], new ArrayBuffer(1)]

  for (const value of invalid) {
    await expect(read(value)).rejects.toThrow("the field 'twoFactorEnabled' is not a boolean")
  }
})

describe.each(cases)("$name", ({ open }) => {
  testAdapter(open)
})

// The wrappers of the guide around a function that runs the steps.
describe("the example in the docs", () => {
  let directory: string
  let createAdapter: () => DatabaseAdapter

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "auth-ts-"))
    const guide = new URL("../../../apps/docs/content/docs/database.mdx", import.meta.url)

    const [, sample] = /```ts title="src\/lib\/adapter.ts"\n([^]*?)```/.exec(
      await readFile(guide, "utf8")
    )!

    // Its database is one for the whole app, and each test needs its own.
    await writeFile(
      join(directory, "adapter.ts"),
      sample!
        .replace(
          /import \{ hasField, runSteps \}.*/,
          "export const createAdapter = ({ hasField, runSteps }) => {"
        )
        .replace("export const database", "const database")
        .concat("return database\n}")
    )

    const { createAdapter: create } = await import(join(directory, "adapter.ts"))

    createAdapter = () => {
      const { transaction } = new DocumentDatabase()
      return create({ hasField: async () => true, runSteps: transaction })
    }
  })

  afterAll(async () => {
    await rm(directory, { recursive: true })
  })

  testAdapter(async () => createDocumentTestDatabase(createAdapter(), async () => {}))

  test("finds nothing by a field that the database doesn't have", async () => {
    const { createAdapter: create } = await import(join(directory, "adapter.ts"))
    const runSteps = vi.fn(async () => [{ id: "a" }])
    const hasField = vi.fn(async () => false)
    const database: DatabaseAdapter = create({ hasField, runSteps })
    const input = { where: { passkeyOnly: true }, select: ["id"] } as const
    expect(await database.findOne("user", { ...input, optional: ["passkeyOnly"] })).toBeNull()
    expect(hasField).toHaveBeenCalledWith("user", "passkeyOnly")
    expect(runSteps).not.toHaveBeenCalled()
    expect(await database.findOne("user", input)).toEqual({ id: "a" })
  })
})

describe.each(referenceCases)("$name checks references", ({ open }) => {
  testReferences(open)
})
