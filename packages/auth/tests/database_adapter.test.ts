import { afterAll, beforeAll, describe, expect, test } from "vitest"
import { type Dialect } from "../src/database_names"
import { compileStep } from "../src/database_statements"
import {
  type Check,
  type DatabaseAdapter,
  DatabaseConstraintError,
  type DeleteStep,
  type FieldName,
  type FindOneInput,
  parent,
  type Step,
  type Values,
  type Where,
  type WriteStep
} from "../src/adapters"
import { createAuthDatabase } from "../src/index"
import { DatabaseLimit, DatabaseRefillLimit, Limit } from "../src/ratelimit"
import { getAuthDatabase } from "../src/server"
import {
  type CreateTestDatabase,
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
import { advanceTime, minute } from "./helpers/app"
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
  "createAuthDatabase on SQLite": createSQLiteDatabase,
  "createAuthDatabase on SQLite without foreign keys": createSQLiteDatabaseWithoutForeignKeys,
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

const bytes = (...values: number[]) => new Uint8Array(values)

test("refuses what an adapter doesn't have to support", async () => {
  const user = { table: "user", where: { id: "b" }, select: ["name"] } as const

  const changedUser = { id: "b", name: "Grace" }
  const changedLimit = { key: "b", count: 1 }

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
    // The key of an authenticator app isn't the key of its record.
    { update: "twoFactor", where: { id: "a" }, set: { key: null } },
    // @ts-expect-error a cleanup leaves some out, so there is nothing to count
    { delete: "session", where: {}, cleanup: true, result: "count" },
    // @ts-expect-error there is no other result
    { delete: "session", where: {}, result: "records" }
  ]

  expect(steps).toHaveLength(15)

  const { database, close } = await createSQLiteDatabase(everything)

  await expect(
    getAuthDatabase({ database }).findOne("user", {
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
  const { database, close } = await createSQLiteDatabase(everything)
  const adapter = getAuthDatabase({ database })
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
    const database = createAuthDatabase({
      query: async () => [[value]],
      transaction: async () => []
    })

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
  async function use(run: (database: DatabaseAdapter) => Promise<void>): Promise<void> {
    const { database, close } = await open()

    try {
      await run(getAuthDatabase({ database }))
    } finally {
      await close()
    }
  }

  const createUser = (id: string, values: Values<"user"> = {}): Step => ({
    insert: "user",
    values: { id, createdAt: at(1), updatedAt: at(1), ...values }
  })

  const createSession = (id: string, userId: string, expiresAt = at(100)): Step => ({
    insert: "session",
    values: { id, userId, secretHash: bytes(1), createdAt: at(1), updatedAt: at(1), expiresAt }
  })

  const createVerification = (
    id: string,
    action: string,
    values: Values<"verification"> = {}
  ): Step => ({
    insert: "verification",
    values: { id, action, createdAt: at(1), updatedAt: at(1), expiresAt: at(100), ...values }
  })

  async function getIds(
    database: DatabaseAdapter,
    table: "user" | "session" | "verification"
  ): Promise<string[]> {
    const records = await database.findMany(table, {
      where: {},
      select: ["id"],
      orderBy: [["id", "asc"]]
    })

    return records.map(({ id }) => id)
  }

  test("returns every kind of value as it was stored", () =>
    use(async (database) => {
      const accessTokenExpiresAt = at(2 ** 40 + 123)

      const values = {
        id: "a",
        userId: "user",
        provider: "acme",
        providerUserId: "1",
        label: "bytes:4142 'x' ?",
        accessToken: "",
        refreshToken: null,
        accessTokenExpiresAt,
        createdAt: at(0),
        updatedAt: at(1)
      }

      await database.transaction([
        createUser("user", { passwordHash: bytes(0, 255, 1), passwordSalt: null }),
        { insert: "oauthAccount", values }
      ])

      const { refreshLockExpiresAt, ...account } = (await database.findOne("oauthAccount", {
        where: { id: "a" },
        select: [
          "id",
          "userId",
          "provider",
          "providerUserId",
          "label",
          "accessToken",
          "refreshToken",
          "accessTokenExpiresAt",
          "refreshLockExpiresAt",
          "createdAt",
          "updatedAt"
        ]
      }))!

      expect(account).toEqual(values)
      expect(refreshLockExpiresAt).toBeNull()

      const user = await database.findOne("user", {
        where: { id: "user" },
        select: ["passwordHash", "passwordSalt", "twoFactorEnabled", "passkeyOnly"]
      })

      expect(user).toEqual({
        passwordHash: bytes(0, 255, 1),
        passwordSalt: null,
        twoFactorEnabled: false,
        passkeyOnly: false
      })

      expect(user!.passwordHash).toBeInstanceOf(Uint8Array)

      expect(await database.findOne("user", { where: { id: "nobody" }, select: ["id"] })).toBeNull()
    }))

  test("matches conditions", () =>
    use(async (database) => {
      await database.transaction([
        createUser("a", { name: "Ada", createdAt: at(1), passwordHash: bytes(1) }),
        createUser("b", { name: "Grace", createdAt: at(2), passwordHash: bytes(2) }),
        createUser("c", { createdAt: at(3) })
      ])

      const find = async (
        where: Parameters<typeof database.findMany<"user", ["id"]>>[1]["where"]
      ) =>
        (await database.findMany("user", { where, select: ["id"], orderBy: [["id", "asc"]] }))
          .map(({ id }) => id)
          .join("")

      expect(await find({})).toBe("abc")
      expect(await find({ name: "Ada" })).toBe("a")
      expect(await find({ name: null })).toBe("c")
      expect(await find({ name: { not: null } })).toBe("ab")
      // Nothing isn't another name.
      expect(await find({ name: { not: "Ada" } })).toBe("b")
      expect(await find({ id: { in: ["c", "a", "d"] } })).toBe("ac")
      expect(await find({ id: { in: [] } })).toBe("")
      expect(await find({ createdAt: { lt: at(2) } })).toBe("a")
      expect(await find({ createdAt: { lte: at(2) } })).toBe("ab")
      expect(await find({ createdAt: { gt: at(2) } })).toBe("c")
      expect(await find({ createdAt: { gte: at(2) } })).toBe("bc")
      expect(await find({ passwordHash: bytes(2) })).toBe("b")
      expect(await find({ createdAt: { gt: at(1), lt: at(3) } })).toBe("b")
      expect(await find({ createdAt: { not: at(2), in: [at(1), at(2), at(4)] } })).toBe("a")
      expect(await find({ createdAt: { gt: at(1) }, name: { not: null } })).toBe("b")
      expect(await find({ or: [{ name: "Ada" }, { name: null }] })).toBe("ac")

      expect(await find({ createdAt: { gt: at(1) }, or: [{ name: "Ada" }, { name: null }] })).toBe(
        "c"
      )

      expect(await find({ or: [{ createdAt: at(1), or: [{ id: "a" }, { id: "b" }] }] })).toBe("a")
      expect(await find({ or: [] })).toBe("")
      expect(await database.count("user", { where: { name: { not: null } } })).toBe(2)
      expect(await database.count("user", { where: { id: "d" } })).toBe(0)
    }))

  test("flags are booleans everywhere", () =>
    use(async (database) => {
      await database.transaction([
        createUser("a", { twoFactorEnabled: true, passkeyOnly: false }),
        createUser("b", { twoFactorEnabled: false, passkeyOnly: true }),
        createUser("c"),
        createSession("1", "a"),
        createVerification("x", "account_deletion", { userId: "a", identityVerified: true }),
        createVerification("y", "account_deletion", { userId: "b", identityVerified: false }),
        createVerification("z", "account_deletion", { userId: "c" })
      ])

      const find = async (where: Where<"user">, when: readonly Check[] = []) =>
        (await database.findMany("user", { where, when, select: ["id"], orderBy: [["id", "asc"]] }))
          .map(({ id }) => id)
          .join("")

      expect(await find({ twoFactorEnabled: true })).toBe("a")
      expect(await find({ twoFactorEnabled: false })).toBe("bc")
      expect(await find({ twoFactorEnabled: { not: true } })).toBe("bc")
      expect(await find({ twoFactorEnabled: { not: false } })).toBe("a")
      expect(await find({ passkeyOnly: { in: [true] } })).toBe("b")
      expect(await find({ passkeyOnly: { in: [false, true] } })).toBe("abc")
      expect(await find({ or: [{ twoFactorEnabled: true }, { passkeyOnly: true }] })).toBe("ab")
      expect(await find({ twoFactorEnabled: parent("passkeyOnly") })).toBe("c")
      expect(await find({ twoFactorEnabled: { not: parent("passkeyOnly") } })).toBe("ab")
      expect(await database.count("user", { where: { passkeyOnly: false } })).toBe(2)

      const verified = { userId: parent("id"), identityVerified: true }
      expect(await find({}, [{ exists: "verification", where: verified }])).toBe("a")
      expect(await find({}, [{ missing: "verification", where: verified }])).toBe("bc")

      expect(
        await database.findMany("verification", {
          where: {},
          select: ["identityVerified"],
          include: {
            user: {
              table: "user",
              where: { id: parent("userId"), passkeyOnly: false },
              select: ["twoFactorEnabled", "passkeyOnly"]
            }
          },
          orderBy: [
            ["identityVerified", "desc"],
            ["id", "asc"],
            // The first one counts.
            ["id", "desc"]
          ]
        })
      ).toStrictEqual([
        { identityVerified: true, user: { twoFactorEnabled: true, passkeyOnly: false } },
        { identityVerified: false, user: null },
        { identityVerified: false, user: { twoFactorEnabled: false, passkeyOnly: false } }
      ])

      const from = { table: "user", where: { id: "b", passkeyOnly: true } } as const

      const values = {
        id: "y",
        action: "account_deletion",
        createdAt: at(1),
        updatedAt: at(1),
        expiresAt: at(100)
      }

      const results = await database.transaction([
        {
          insert: "verification",
          from,
          values: { ...values, id: "copy", identityVerified: parent("passkeyOnly") },
          when: [{ exists: "user", where: { id: parent("id"), twoFactorEnabled: false } }],
          result: "count"
        },
        {
          insert: "verification",
          values: { ...values, identityVerified: false },
          onConflict: [
            { where: { identityVerified: true }, set: { identityVerified: false } },
            {
              where: { identityVerified: false },
              set: { identityVerified: true, expiresAt: at(5) }
            }
          ],
          result: "count"
        },
        {
          findMany: "verification",
          where: { identityVerified: true },
          select: ["id", "identityVerified"],
          orderBy: [["id", "asc"]]
        },
        {
          update: "user",
          where: { id: "a", twoFactorEnabled: true },
          set: { twoFactorEnabled: false, passkeyOnly: true },
          result: "count"
        },
        {
          update: "user",
          where: { id: "a", twoFactorEnabled: true },
          set: { passkeyOnly: false },
          result: "count"
        },
        {
          findOne: "user",
          where: { id: "a" },
          select: ["twoFactorEnabled", "passkeyOnly"],
          include: {
            session: { table: "session", where: { userId: parent("id") }, select: ["id"] }
          }
        },
        { delete: "verification", where: { identityVerified: false }, result: "count" }
      ])

      expect(results).toStrictEqual([
        1,
        1,
        [
          { id: "copy", identityVerified: true },
          { id: "x", identityVerified: true },
          { id: "y", identityVerified: true }
        ],
        1,
        0,
        { twoFactorEnabled: false, passkeyOnly: true, session: { id: "1" } },
        1
      ])

      const user = await database.findOne("user", {
        where: { passkeyOnly: true, twoFactorEnabled: false, id: "a" },
        select: ["passkeyOnly"],
        optional: ["passkeyOnly"]
      })

      const passkeyOnly: boolean = user!.passkeyOnly
      expect(passkeyOnly).toBe(true)
    }))

  test("sorts, and finds related records", () =>
    use(async (database) => {
      await database.transaction([
        createUser("a", { name: "Ada" }),
        createUser("b"),
        createSession("1", "a", at(5)),
        createSession("2", "b", at(9)),
        createSession("3", "a", at(9))
      ])

      expect(
        await database.findMany("session", {
          where: {},
          select: ["id", "expiresAt"],
          include: { user: { table: "user", where: { id: parent("userId") }, select: ["name"] } },
          orderBy: [
            ["expiresAt", "desc"],
            ["id", "asc"]
          ]
        })
      ).toEqual([
        { id: "2", expiresAt: at(9), user: { name: null } },
        { id: "3", expiresAt: at(9), user: { name: "Ada" } },
        { id: "1", expiresAt: at(5), user: { name: "Ada" } }
      ])

      const missing = await database.findOne("user", {
        where: { id: "a" },
        select: ["id"],
        include: {
          verification: {
            table: "verification",
            where: { userId: parent("id") },
            select: ["action", "secretHash"]
          }
        }
      })

      expect(missing).toEqual({ id: "a", verification: null })

      await database.insert("rateLimit", { values: { key: "a", count: 2, resetAt: 1 } })

      expect(
        await database.findMany("user", {
          where: {},
          select: [],
          include: {
            rateLimit: { table: "rateLimit", where: { key: parent("id") }, select: ["count"] },
            session: { table: "session", where: { userId: parent("id"), id: "2" }, select: [] }
          },
          orderBy: [["id", "asc"]]
        })
      ).toEqual([
        { rateLimit: { count: 2 }, session: null },
        { rateLimit: null, session: {} }
      ])

      expect(
        await database.findOne("user", { where: { id: "a" }, select: ["id", "id", "name"] })
      ).toEqual({ id: "a", name: "Ada" })

      expect(await database.findMany("user", { where: {}, select: [], orderBy: [] })).toEqual([
        {},
        {}
      ])
    }))

  test("related records can have any name", () =>
    use(async (database) => {
      await database.transaction([
        createUser("a", { name: "Ada" }),
        createUser("b", { name: "Grace" }),
        createSession("1", "a")
      ])

      const user = { table: "user", where: { id: "b" }, select: ["name"] } as const
      const session = { table: "session", where: { userId: parent("id") }, select: ["id"] } as const

      expect(
        await database.findOne("user", {
          where: { id: "a" },
          when: [{ exists: "session", where: { userId: parent("id") } }],
          select: ["name"],
          include: { user, order: user, someUser: session, some_user: user }
        })
      ).toEqual({
        name: "Ada",
        user: { name: "Grace" },
        order: { name: "Grace" },
        someUser: { id: "1" },
        some_user: { name: "Grace" }
      })
    }))

  test("matches long lists", () =>
    use(async (database) => {
      await database.transaction([createUser("7"), createUser(`"x"`), createUser("no")])
      const ids = [...Array.from({ length: 150 }, (_, index) => String(index)), `"x"`]
      expect(await database.count("user", { where: { id: { in: ids } } })).toBe(2)
      expect(await database.delete("user", { where: { id: { in: ids } } })).toBe(2)
      expect(await getIds(database, "user")).toEqual(["no"])
    }))

  test("matches long lists of dates to the millisecond", () =>
    use(async (database) => {
      const time = Date.parse("2027-01-01T00:00:00.123Z")

      await database.transaction(
        [0, 149, 150].map((offset) =>
          createUser(String(offset), { createdAt: new Date(time + offset) })
        )
      )

      const dates = Array.from({ length: 150 }, (_, index) => new Date(time + index))
      expect(await database.count("user", { where: { createdAt: { in: dates } } })).toBe(2)
      expect(await database.delete("user", { where: { createdAt: { in: dates } } })).toBe(2)
      expect(await getIds(database, "user")).toEqual(["150"])
    }))

  test("checks other records", () =>
    use(async (database) => {
      await database.transaction([
        createUser("a", { name: "Ada" }),
        createUser("b"),
        createSession("1", "a"),
        createSession("2", "a")
      ])

      const find = async (
        when: Parameters<typeof database.findMany<"user", ["id"]>>[1]["when"]
      ): Promise<string> =>
        (
          await database.findMany("user", {
            where: {},
            when,
            select: ["id"],
            orderBy: [["id", "asc"]]
          })
        )
          .map(({ id }) => id)
          .join("")

      const where = { userId: parent("id") }
      expect(await find([{ exists: "session", where }])).toBe("a")
      expect(await find([{ missing: "session", where }])).toBe("b")
      expect(await find([{ count: "session", where, lt: 2 }])).toBe("b")
      expect(await find([{ count: "session", where, lt: 3 }])).toBe("ab")
      // Its own table, which the parent is in too.
      expect(await find([{ missing: "user", where: { id: { not: parent("id") } } }])).toBe("")
      expect(await find([{ exists: "user", where: { name: parent("name") } }])).toBe("a")
      expect(await find([{ exists: "user", where: { name: { not: parent("name") } } }])).toBe("")
      expect(await find([{ exists: "user", where: { id: { parent: "id", not: "a" } } }])).toBe("b")
      expect(await find([{ anyOf: [] }])).toBe("")
      expect(await find([{ anyOf: [[]] }])).toBe("ab")

      expect(
        await find([
          {
            anyOf: [
              [
                { exists: "session", where },
                { missing: "user", where: { id: "b" } }
              ],
              [{ missing: "session", where }]
            ]
          },
          { exists: "user", where: { id: "a" } }
        ])
      ).toBe("b")
    }))

  test("inserts from another record", () =>
    use(async (database) => {
      await database.transaction([createUser("a"), createSession("1", "a", at(50))])

      const insert = (id: string, sessionId: string, userId: string) =>
        database.insert("verification", {
          from: { table: "session", where: { id: sessionId } },
          values: {
            id,
            action: "application",
            userId: parent("userId"),
            sessionId,
            createdAt: at(1),
            updatedAt: at(1),
            expiresAt: parent("expiresAt")
          },
          when: [{ exists: "user", where: { id: userId } }]
        })

      expect(await insert("x", "1", "a")).toBe(1)
      expect(await insert("y", "none", "a")).toBe(0)
      expect(await insert("z", "1", "none")).toBe(0)

      expect(
        await database.findMany("verification", {
          where: {},
          select: ["id", "userId", "expiresAt", "identityVerified", "targetId"]
        })
      ).toEqual([
        { id: "x", userId: "a", expiresAt: at(50), identityVerified: false, targetId: null }
      ])
    }))

  test("changes a record that already exists when it is inserted", () =>
    use(async (database) => {
      const insert = (resetAt: number) =>
        database.insert("rateLimit", {
          values: { key: "a", count: 1, resetAt },
          onConflict: [
            { where: { resetAt: { lt: 10 } }, set: { resetAt } },
            // Both match when it is lower than 10.
            {
              where: { resetAt: { lt: 20 }, count: { lt: 3 } },
              set: { count: { increment: 1 }, resetAt: { max: 15 } }
            }
          ]
        })

      const get = async () => {
        const [record] = await database.findMany("rateLimit", {
          where: {},
          select: ["key", "count", "resetAt"]
        })

        return [record!.count, record!.resetAt]
      }

      expect(await insert(5)).toBe(1)
      expect(await get()).toEqual([1, 5])
      expect(await insert(12)).toBe(1)
      expect(await get()).toEqual([1, 12])
      expect(await insert(30)).toBe(1)
      expect(await get()).toEqual([2, 15])
      expect(await insert(30)).toBe(1)
      expect(await insert(30)).toBe(0)
      expect(await get()).toEqual([3, 15])
    }))

  test("an empty change of a record that already exists still counts", () =>
    use(async (database) => {
      await database.transaction([createUser("a", { name: "Ada" })])
      const values = { id: "a", createdAt: at(2), updatedAt: at(2) }

      const insert = (onConflict: { where?: { name: string }; set: object }[]) =>
        database.insert("user", { values, onConflict })

      expect(await insert([{ set: {} }])).toBe(1)
      expect(await insert([{ where: { name: "Ada" }, set: {} }])).toBe(1)
      expect(await insert([{ where: { name: "Grace" }, set: {} }])).toBe(0)
      expect(await insert([])).toBe(0)

      expect(
        await database.findOne("user", { where: { id: "a" }, select: ["name", "createdAt"] })
      ).toEqual({ name: "Ada", createdAt: at(1) })
    }))

  test("a unique value can only be used once", () =>
    use(async (database) => {
      await database.transaction([createUser("a", { username: "ada" }), createUser("b")])

      await expect(database.transaction([createUser("a")])).rejects.toThrow(DatabaseConstraintError)

      await expect(
        database.insert("user", {
          values: { id: "c", username: "ada", createdAt: at(1), updatedAt: at(1) }
        })
      ).rejects.toThrow(DatabaseConstraintError)

      await expect(
        database.update("user", { where: { id: "b" }, set: { username: "ada" } })
      ).rejects.toThrow(DatabaseConstraintError)

      // It changes neither of them.
      await expect(
        database.update("user", { where: {}, set: { username: "grace" } })
      ).rejects.toThrow(DatabaseConstraintError)

      expect(await database.count("user", { where: { username: "grace" } })).toBe(0)

      // Any number can have none.
      expect(await database.update("user", { where: { id: "a" }, set: { username: null } })).toBe(1)

      expect(await getIds(database, "user")).toEqual(["a", "b"])
    }))

  test("updates", () =>
    use(async (database) => {
      await database.transaction([
        createUser("a", { updatedAt: at(5) }),
        createUser("b", { updatedAt: at(5) }),
        createSession("1", "a")
      ])

      const getUsers = () =>
        database.findMany("user", {
          where: {},
          select: ["name", "updatedAt"],
          orderBy: [["id", "asc"]]
        })

      const from = { table: "session", where: { id: "1" } } as const
      const where = { id: parent("userId") }

      expect(
        await database.update("user", {
          from,
          where,
          set: { name: "x", updatedAt: { max: at(3) } }
        })
      ).toBe(1)

      expect(await getUsers()).toEqual([
        { name: "x", updatedAt: at(5) },
        { name: null, updatedAt: at(5) }
      ])

      expect(
        await database.update("user", {
          where: { name: null },
          when: [{ missing: "session", where: { userId: parent("id") } }],
          set: { name: "y", updatedAt: { max: at(8) } }
        })
      ).toBe(1)

      expect(await getUsers()).toEqual([
        { name: "x", updatedAt: at(5) },
        { name: "y", updatedAt: at(8) }
      ])

      const missing = { table: "session", where: { id: "none" } } as const
      expect(await database.update("user", { from: missing, where, set: { name: "z" } })).toBe(0)

      expect(await database.update("user", { from: missing, where: {}, set: { name: "z" } })).toBe(
        0
      )

      // Changes nothing, and still counts them.
      expect(await database.update("user", { where: {}, set: {} })).toBe(2)
      expect((await getUsers()).map(({ name }) => name)).toEqual(["x", "y"])
    }))

  test("adds to a number", () =>
    use(async (database) => {
      await database.insert("rateLimit", { values: { key: "a", count: 5, resetAt: 1 } })

      const increment = (by: number, set = {}) =>
        database.update("rateLimit", {
          where: { key: "a", count: { gt: 2 } },
          set: { count: { increment: by }, ...set }
        })

      expect(await increment(1)).toBe(1)
      expect(await increment(-4, { resetAt: 2 ** 41 })).toBe(1)
      expect(await increment(1, { resetAt: 0 })).toBe(0)

      expect(
        await database.findOne("rateLimit", {
          where: { key: "a" },
          select: ["count", "resetAt"]
        })
      ).toEqual({ count: 2, resetAt: 2 ** 41 })
    }))

  test("deletes what belongs to a verification, and nothing else", () =>
    use(async (database) => {
      const create = () => [
        createVerification("change", "account_deletion"),
        createVerification("identity", "identity_verification", { targetId: "change" }),
        createVerification("code", "identity_verification_email_code", { targetId: "identity" }),
        // Its target is something else, which only has the same ID.
        createVerification("other", "passkey_deletion", { targetId: "change" }),
        createVerification("unrelated", "identity_verification", { targetId: "nothing" })
      ]

      await database.transaction([createUser("a"), createUser("b"), ...create()])
      const where = { id: "change" }
      const when = [{ exists: "user", where: { id: "none" } }] as const
      expect(await database.delete("verification", { where, when, cascade: true })).toBe(0)
      expect(await getIds(database, "verification")).toHaveLength(5)
      expect(await database.delete("verification", { where, cascade: true })).toBe(3)
      expect(await getIds(database, "verification")).toEqual(["other", "unrelated"])
      expect(await database.delete("user", { where: { id: { in: ["a", "c"] } } })).toBe(1)

      await database.delete("verification", { where: {} })
      await database.transaction(create())
      const ids = { id: { in: ["change", "identity"] } }
      expect(await database.delete("verification", { where: ids, cascade: true })).toBe(3)

      await database.delete("verification", { where: {} })
      await database.transaction(create())
      expect(await database.delete("verification", { where })).toBe(1)

      expect(
        await database.delete("verification", {
          where: { expiresAt: { lte: at(100) } },
          cleanup: true
        })
      ).toBe(0)

      expect(await getIds(database, "verification")).toEqual([])
    }))

  test("a transaction runs its steps in order", () =>
    use(async (database) => {
      const results = await database.transaction([
        {
          insert: "user",
          values: { id: "a", createdAt: at(1), updatedAt: at(1) },
          result: "count"
        },
        { insert: "user", values: { id: "b", createdAt: at(1), updatedAt: at(1) } },
        { update: "user", where: { id: "a" }, set: { name: "Ada" } },
        { update: "user", where: { id: "c" }, set: { name: "Ada" }, result: "count" },
        { update: "user", where: { id: "c" }, set: { name: "Ada" } },
        { findOne: "user", where: { name: "Ada" }, select: ["id", "name"] },
        { findMany: "user", where: {}, select: ["id"], orderBy: [["id", "asc"]] },
        { count: "user", where: {} },
        {
          update: "user",
          where: { id: "a" },
          set: { updatedAt: { max: at(3) } },
          result: "count"
        },
        { delete: "user", where: { updatedAt: at(3) } },
        { findOne: "user", where: { id: "a" }, select: ["id"] },
        { delete: "user", where: {}, result: "count" }
      ])

      const typedResults: [
        number,
        undefined,
        undefined,
        number,
        undefined,
        { id: string; name: string | null } | null,
        { id: string }[],
        number,
        number,
        undefined,
        { id: string } | null,
        number
      ] = results

      expect(typedResults).toStrictEqual([
        1,
        undefined,
        undefined,
        0,
        undefined,
        { id: "a", name: "Ada" },
        [{ id: "a" }, { id: "b" }],
        2,
        1,
        undefined,
        null,
        1
      ])

      expect(await getIds(database, "user")).toEqual([])
    }))

  test("a transaction counts what a step changed itself", () =>
    use(async (database) => {
      const userIds = Array.from({ length: 150 }, (_, index) => `user${index}`)

      await database.transaction([
        createUser("a"),
        ...["1", "2", "3"].map((id) => createSession(id, "a")),
        ...userIds.map((id) => createUser(id)),
        createVerification("change", "account_deletion"),
        createVerification("identity", "identity_verification", { targetId: "change" }),
        createVerification("old", "account_deletion", { expiresAt: at(1) })
      ])

      const values = { id: "a", createdAt: at(2), updatedAt: at(2) }

      expect(
        await database.transaction([
          { insert: "user", values, onConflict: [{ set: { name: "Ada" } }], result: "count" },
          { insert: "user", values, onConflict: [{ where: { name: null }, set: {} }] },
          {
            insert: "user",
            values,
            onConflict: [{ where: { name: null }, set: {} }],
            result: "count"
          },
          { delete: "verification", where: { expiresAt: { lte: at(1) } }, cleanup: true },
          { delete: "verification", where: { id: "change" }, cascade: true, result: "count" },
          // Some databases also delete its sessions, which aren't counted.
          { delete: "user", where: { id: "a" }, result: "count" },
          { update: "user", where: { id: { in: userIds } }, set: {}, result: "count" },
          { delete: "user", where: { id: { in: userIds } }, result: "count" },
          { count: "verification", where: {} }
        ])
      ).toStrictEqual([1, undefined, 0, undefined, 2, 1, 150, 150, 0])
    }))

  test("only one of two transactions deletes a record", () =>
    use(async (database) => {
      await database.transaction([createUser("a"), createVerification("code", "email_code_signin")])

      const claim = async () => {
        const [, count] = await database.transaction([
          { update: "user", where: { id: "a" }, set: {} },
          { delete: "verification", where: { id: "code" }, result: "count" }
        ])

        return count
      }

      expect((await Promise.all([claim(), claim(), claim()])).sort()).toEqual([0, 0, 1])
    }))

  test("an error undoes the whole transaction", () =>
    use(async (database) => {
      await database.transaction([createUser("a", { username: "ada" })])

      await expect(
        database.transaction([
          createUser("b"),
          { update: "user", where: { id: "a" }, set: { name: "Ada" } },
          { delete: "user", where: { id: "a" }, result: "count" },
          createUser("c"),
          createUser("c")
        ])
      ).rejects.toThrow(DatabaseConstraintError)

      expect(await getIds(database, "user")).toEqual(["a"])
      expect(await database.count("user", { where: { name: null } })).toBe(1)
    }))

  test("a limit lets the maximum through at the same moment", () =>
    use(async (database) => {
      const limit = new DatabaseLimit(database, "test", 5, minute)
      const results = await Promise.all(Array.from({ length: 20 }, () => limit.consume("a")))
      expect(results.filter(Boolean)).toHaveLength(5)
    }))

  test("gives back one request at a time, exactly like his limit", () =>
    use(async (database) => {
      advanceTime(0)
      const limit = new DatabaseRefillLimit(database, "test", 5, 30 * minute)
      const his = new Limit(10, 5, 30 * minute)
      const results: boolean[] = []

      // Never waits until all are back, which would be different.
      for (const wait of [0, 7, 29, 1, 0, 13, 0, 0, 11, 6, 0, 23, 0, 29, 29, 0, 2, 28, 0, 17, 0]) {
        advanceTime(wait * minute)

        for (const key of ["a", "b"]) {
          const allowed = await limit.consume(key)
          expect(allowed).toBe(his.consume(key))
          results.push(allowed)
        }
      }

      expect(new Set(results)).toEqual(new Set([true, false]))
    }))

  test("a limit that gives back requests keeps when all of them are back", () =>
    use(async (database) => {
      advanceTime(0)
      const start = Date.now()
      const limit = new DatabaseRefillLimit(database, "test", 3, minute)

      const getRecord = () =>
        database.findOne("rateLimit", {
          where: { key: "test:a" },
          select: ["count", "resetAt"]
        })

      const results = await Promise.all(Array.from({ length: 9 }, () => limit.consume("a")))
      expect(results.filter(Boolean)).toHaveLength(3)
      const full = { count: 3, resetAt: start + 3 * minute }
      expect(await getRecord()).toEqual(full)
      advanceTime(minute - 1)
      expect(await limit.consume("a")).toBe(false)
      expect(await getRecord()).toEqual(full)
      advanceTime(1)
      expect(await limit.consume("a")).toBe(true)
      expect(await getRecord()).toEqual({ count: 4, resetAt: start + 4 * minute })
      advanceTime(3 * minute - 1)
      expect(await limit.consume("a")).toBe(true)
      expect(await getRecord()).toEqual({ count: 5, resetAt: start + 5 * minute })
      advanceTime(minute + 1)
      expect(Date.now()).toBe(start + 5 * minute)
      expect(await limit.consume("a")).toBe(true)
      expect(await getRecord()).toEqual({ count: 1, resetAt: start + 6 * minute })
    }))

  test("a limit starts again after its quiet time", () =>
    use(async (database) => {
      advanceTime(0)
      const limit = new DatabaseLimit(database, "test", 2, minute)

      const getRecord = () =>
        database.findOne("rateLimit", {
          where: { key: "test:a" },
          select: ["count", "resetAt"]
        })

      expect(await limit.check("a")).toBe(true)
      expect(await getRecord()).toBeNull()
      expect(await limit.consume("a")).toBe(true)
      expect(await limit.check("a")).toBe(true)
      advanceTime(minute - 1)
      const resetAt = Date.now() + minute
      expect(await limit.consume("a")).toBe(true)
      expect(await getRecord()).toEqual({ count: 2, resetAt })
      expect(await limit.consume("b")).toBe(true)

      // Refused ones change nothing, so they don't make it last longer.
      advanceTime(minute - 1)
      expect(await limit.check("a")).toBe(false)
      expect(await limit.consume("a")).toBe(false)
      expect(await getRecord()).toEqual({ count: 2, resetAt })

      advanceTime(1)
      expect(await limit.check("a")).toBe(true)
      expect(await limit.consume("a")).toBe(true)
      expect(await getRecord()).toEqual({ count: 1, resetAt: Date.now() + minute })

      // Another server's clock can be ahead.
      advanceTime(-1)
      expect(await limit.check("a")).toBe(true)
      expect(await limit.consume("a")).toBe(true)
      expect(await getRecord()).toEqual({ count: 2, resetAt: Date.now() + 1 + minute })
      expect(await limit.check("a")).toBe(false)
      expect(await limit.consume("a")).toBe(false)

      await limit.reset("a")
      expect(await getRecord()).toBeNull()
      expect(await limit.consume("a")).toBe(true)
    }))
})

describe.each(referenceCases)("$name checks references", ({ open }) => {
  testReferences(open)
})
