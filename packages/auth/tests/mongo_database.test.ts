import {
  BSON,
  type ClientSession,
  type Document,
  MongoClient,
  type MongoClientOptions,
  MongoError
} from "mongodb"
import { afterAll, beforeAll, beforeEach, expect, onTestFinished, test } from "vitest"
import { createCollections, mongodbAdapter, runSteps } from "../src/adapters/mongodb"
import { toCamelCase } from "../src/database_names"
import {
  type DatabaseAdapter,
  DatabaseConstraintError,
  type InsertStep,
  parent,
  singletonVerificationActions,
  type Step,
  type Values
} from "../src/adapters"
import { DatabaseLimit } from "../src/ratelimit"
import { tables } from "../src/schema"
import { createTestApp, minute } from "./helpers/app"
import { createDocumentTestDatabase } from "./helpers/databases"
import {
  createMongoAdapter,
  type MongoServer,
  startMongo,
  startMongoTimeout
} from "./helpers/mongo_database"

let server: MongoServer | null = null
let client: MongoClient
let database: DatabaseAdapter

beforeAll(async () => {
  server = await startMongo()
  client = server.client
  database = createMongoAdapter(client)
}, startMongoTimeout)

afterAll(async () => {
  await server?.stop()
})

beforeEach(async () => {
  await server!.clear()
})

const bytes = new Uint8Array([0, 255])

const createUser = (id: string, values: Values<"user"> = {}): InsertStep<"user"> => ({
  insert: "user",
  values: { id, createdAt: new Date(1), updatedAt: new Date(1), ...values }
})

const createSession = (id: string, userId: string): InsertStep<"session"> => ({
  insert: "session",
  values: {
    id,
    userId,
    secretHash: bytes,
    createdAt: new Date(1),
    updatedAt: new Date(1),
    expiresAt: new Date(1)
  }
})

const createVerification = (
  id: string,
  values: Values<"verification"> = {}
): InsertStep<"verification"> => ({
  insert: "verification",
  values: {
    id,
    action: "account_deletion",
    createdAt: new Date(1),
    updatedAt: new Date(1),
    expiresAt: new Date(1),
    ...values
  }
})

// Runs while another transaction has written something and isn't finished.
async function whileWriting(
  write: (session: ClientSession) => Promise<unknown>,
  run: () => Promise<void>
): Promise<void> {
  await client.withSession(async (session) => {
    session.startTransaction()
    await write(session)
    await run()
    await session.commitTransaction()
  })
}

// The same server with another database in the connection string.
const getUri = (name: string) => server!.uri.replace("/test?", `/${name}?`)

const getIds = async (table: "user" | "session" | "verification") =>
  (await database.findMany(table, { where: {}, select: ["id"], orderBy: [["id", "asc"]] })).map(
    ({ id }) => id
  )

test("has the same indexes as the SQL tables", async () => {
  for (const { name, columns, indexes = [] } of tables) {
    const saved = await client.db().collection(toCamelCase(name)).indexes()

    const actual = saved
      .slice(1)
      .map(({ key, unique = false, sparse = false }) => ({ key: Object.keys(key), unique, sparse }))

    // The IDs of a verification already make sure of the others by default.
    const defaultIndexes = indexes.filter(({ whereIn }) => whereIn === undefined)

    const expected = defaultIndexes.map((index) => ({
      key: index.columns.map(toCamelCase),
      unique: index.unique ?? false,
      sparse: index.columns.every(
        (name) => !columns.find((column) => column.name === name)!.notNull
      )
    }))

    expect(actual, name).toEqual(expected)
  }

  const optional = { unique: true, sparse: true }

  expect(await client.db().collection("user").indexes()).toMatchObject([
    { key: { _id: 1 } },
    { key: { emailAddress: 1 }, ...optional },
    { key: { phoneNumber: 1 }, ...optional },
    { key: { username: 1 }, ...optional }
  ])
})

test("adding the indexes again changes nothing", async () => {
  await database.transaction([createUser("a", { username: "ada" })])
  const getIndexes = () => client.db().collection("user").indexes()
  const before = await getIndexes()
  await createCollections(client)
  expect(await getIndexes()).toEqual(before)
  expect(before).toHaveLength(4)
  expect(await getIds("user")).toEqual(["a"])
})

test("other verification IDs come with an index that allows one of each", async () => {
  const other = new MongoClient(getUri("other_ids"))

  try {
    await createCollections(other)
    await createCollections(other, { id: { user: "uuid" } })
    const verifications = other.db().collection("verification")
    const before = await verifications.indexes()

    // An app can also switch to them later.
    await createCollections(other, { id: "uuid" })
    await createCollections(other, { id: "uuid" })
    const added = (await verifications.indexes()).slice(before.length)
    expect(added).toMatchObject([{ key: { targetId: 1, action: 1 }, unique: true }])

    const [action] = singletonVerificationActions
    await verifications.insertOne({ targetId: "a", action })
    await verifications.insertMany([1, 2].map(() => ({ targetId: "a", action: "signup" })))
    await verifications.insertOne({ targetId: "b", action })
    await expect(verifications.insertOne({ targetId: "a", action })).rejects.toThrow("E11000")
  } finally {
    try {
      await other.db().dropDatabase()
    } finally {
      await other.close()
    }
  }
})

test("the indexes are in the database that the adapter uses", async () => {
  const other = new MongoClient(getUri("other_database"))

  try {
    await createCollections(other)
    const adapter = createMongoAdapter(other)
    await adapter.transaction([createUser("a", { username: "ada" })])

    await expect(adapter.transaction([createUser("b", { username: "ada" })])).rejects.toThrow(
      DatabaseConstraintError
    )

    expect(await getIds("user")).toEqual([])
  } finally {
    try {
      await other.db().dropDatabase()
    } finally {
      await other.close()
    }
  }
})

test("the methods send steps that a transaction could have", async () => {
  const sent: (readonly Step[])[] = []

  const recorded = mongodbAdapter((steps) => {
    sent.push(steps)
    return runSteps(client, steps)
  })

  await recorded.insert("user", {
    values: { id: "a", createdAt: new Date(1), updatedAt: new Date(1) }
  })

  const where = { passkeyOnly: true }
  const input = { where, select: ["id"] } as const
  expect(await recorded.findOne("user", input)).toBeNull()
  expect(await recorded.update("user", { where: { id: "a" }, set: where })).toBe(1)
  expect(await recorded.findOne("user", input)).toEqual({ id: "a" })
  await database.transaction([createVerification("x"), createVerification("y")])
  expect(await recorded.delete("verification", { where: { id: "x" } })).toBe(1)
  expect(await recorded.delete("verification", { where: {}, cleanup: true })).toBe(0)
  expect(await getIds("verification")).toEqual([])
  const cleanup = { delete: "verification", where: {}, cleanup: true } as const
  expect(await recorded.transaction([cleanup])).toStrictEqual([undefined])

  // toStrictEqual also notices a key without a value.
  expect(sent.slice(1)).toStrictEqual([
    [{ findOne: "user", where, select: ["id"] }],
    [{ update: "user", where: { id: "a" }, set: where, result: "count" }],
    [{ findOne: "user", where, select: ["id"] }],
    [{ delete: "verification", where: { id: "x" }, result: "count" }],
    [cleanup],
    [cleanup]
  ])
})

test("text is never read as a field or an operator", async () => {
  await database.transaction([createUser("a", { name: "$username", username: "ada" })])
  const where = { id: "a", name: "$username" }
  expect(await database.findOne("user", { where, select: ["name"] })).toEqual({ name: "$username" })

  const values = { id: "a", createdAt: new Date(1), updatedAt: new Date(1) }
  const onConflict = [{ where: { name: "$username" }, set: { name: "$$ROOT" } }]
  expect(await database.insert("user", { values, onConflict })).toBe(1)
  expect(await database.count("user", { where: { name: "$$ROOT" } })).toBe(1)
  await expect(database.count("user", { where: { id: undefined as never } })).rejects.toThrow()

  // MongoDB has operators with these names.
  for (const operator of ["regex", "ne", "exists", "eq"]) {
    const where = { name: { [operator]: "$username" } as never }
    await expect(database.count("user", { where })).rejects.toThrow("is not an operator")
  }
})

test("a limit doesn't have to be a whole number", async () => {
  await database.transaction([createUser("a")])

  const count = (lt: number) =>
    database.update("user", {
      where: { id: "a" },
      when: [{ count: "user", where: {}, lt }],
      set: {}
    })

  expect([await count(0.5), await count(1), await count(1.5)]).toEqual([0, 0, 1])
  expect([await count(1e20), await count(Infinity)]).toEqual([1, 1])
})

test("a session can't be left behind by deleting its user at the same moment", async () => {
  for (let index = 0; index < 20; index++) {
    const id = `user${index}`
    await database.transaction([createUser(id)])

    const [created] = await Promise.allSettled([
      database.transaction([createSession(id, id)]),
      database.transaction([
        { delete: "session", where: { userId: id } },
        { delete: "user", where: { id } }
      ])
    ])

    if (created.status === "rejected") {
      expect(created.reason).toBeInstanceOf(DatabaseConstraintError)
    }
  }

  expect(await getIds("user")).toEqual([])
  expect(await getIds("session")).toEqual([])
})

test("a transaction only writes a record once to lock it", async () => {
  const monitored = new MongoClient(server!.uri, { monitorCommands: true })
  onTestFinished(() => monitored.close())
  const commands: string[] = []
  monitored.on("commandStarted", ({ commandName }) => commands.push(commandName))
  const { transaction } = createMongoAdapter(monitored)

  const run = async (...steps: Step[]) => {
    commands.length = 0
    return await transaction(steps)
  }

  const sessions = (...ids: string[]) => ids.map((id) => createSession(id, "a"))
  const count = { count: "session", where: { userId: "a" } } as const
  await run(createUser("a"), ...sessions("1"))
  expect(commands).toEqual(["insert", "insert", "commitTransaction"])
  expect(await run(...sessions("2", "3"), count)).toEqual([undefined, undefined, 3])
  expect(commands).toEqual(["insert", "update", "insert", "aggregate", "commitTransaction"])

  // The next transaction has to lock it again.
  const change = { update: "user", where: { id: "a" }, set: {}, result: "count" } as const
  expect(await run(change, ...sessions("4", "5"))).toEqual([1, undefined, undefined])
  expect(commands).toEqual(["update", "insert", "insert", "commitTransaction"])

  // A change that found nobody locked nobody.
  const unmatched = { ...change, where: { id: "a", username: "ada" } }
  expect(await run(unmatched, ...sessions("6"))).toEqual([0, undefined])
  expect(commands).toEqual(["update", "insert", "update", "commitTransaction"])

  // Neither does one that is gone by then, and everything is undone.
  await expect(
    run(change, { delete: "user", where: { id: "a" } }, ...sessions("7"))
  ).rejects.toThrow(DatabaseConstraintError)

  await expect(run({ ...change, set: { name: "Ada" } }, ...sessions("8", "8"))).rejects.toThrow(
    DatabaseConstraintError
  )

  expect(await database.findMany("user", { where: {}, select: ["id", "name"] })).toEqual([
    { id: "a", name: null }
  ])

  expect(await getIds("session")).toEqual(["1", "2", "3", "4", "5", "6"])
})

test("a transaction that changed a user first can't leave its sessions behind", async () => {
  for (let index = 0; index < 40; index++) {
    const id = `user${index}`
    await database.transaction([createUser(id)])

    const [created] = await Promise.allSettled([
      database.transaction([
        { update: "user", where: { id }, set: { name: "Ada" } },
        createSession(`${id}-1`, id),
        createSession(`${id}-2`, id)
      ]),
      database.transaction([
        { delete: "session", where: { userId: id } },
        { delete: "user", where: { id } }
      ])
    ])

    if (created.status === "rejected") {
      expect(created.reason).toBeInstanceOf(DatabaseConstraintError)
    }
  }

  expect(await getIds("user")).toEqual([])
  expect(await getIds("session")).toEqual([])
})

test("a user without the flags has none of them, and only a boolean is one", async () => {
  await database.transaction([createUser("a"), createUser("b"), createUser("c")])
  const users = client.db().collection<{ _id: string } & Document>("user")
  await users.updateOne({ _id: "a" }, { $unset: { passkeyOnly: 1, twoFactorEnabled: 1 } })
  await users.updateOne({ _id: "b" }, { $set: { passkeyOnly: null, twoFactorEnabled: null } })
  await users.updateOne({ _id: "c" }, { $set: { passkeyOnly: "false", twoFactorEnabled: 0 } })

  for (const flag of ["passkeyOnly", "twoFactorEnabled"] as const) {
    for (const optionalFlags of [undefined, [flag]]) {
      const options = optionalFlags && { optionalFlags }

      const read = (where: object) =>
        database.findMany("user", { where, select: ["id", flag], ...options })

      const both = [
        { id: "a", [flag]: false },
        { id: "b", [flag]: false }
      ]

      for (const condition of [false, { in: [false] }, { in: [true, false] }]) {
        expect(await read({ [flag]: condition })).toEqual(both)
      }

      expect(await read({ [flag]: { not: true } })).toMatchObject(
        // `not` matches every other value, also one that isn't a boolean.
        [...both, { id: "c" }]
      )

      // Nobody gets in because of a value that means nothing.
      for (const condition of [
        true,
        { in: [true] },
        { in: [] },
        { not: false, in: [true, false] }
      ]) {
        expect(await read({ [flag]: condition })).toEqual([])
      }
    }
  }
})

test("a verification can't be left behind by deleting the one it belongs to at the same moment", async () => {
  await database.transaction([createVerification("x")])
  const admin = client.db("admin")
  const failPoint = "hangAfterCollectionInserts"
  const other = new MongoClient(server!.uri, { monitorCommands: true })

  try {
    const { count } = await admin.command({
      configureFailPoint: failPoint,
      mode: "alwaysOn",
      data: { collectionNS: client.db().collection("verification").namespace }
    })

    const inserted = database.insert("verification", {
      from: { table: "verification", where: { id: "x" } },
      values: {
        id: "y",
        action: "identity_verification",
        targetId: "x",
        createdAt: new Date(1),
        updatedAt: new Date(1),
        expiresAt: parent("expiresAt")
      }
    })

    // The insert has read "x" and waits before it is saved.
    await admin.command({
      waitForFailPoint: failPoint,
      timesEntered: count + 1,
      maxTimeMS: 10_000
    })

    expect(await getIds("verification")).toEqual(["x"])
    const refused = new Promise((resolve) => other.once("commandFailed", resolve))

    const deleted = createMongoAdapter(other).delete("verification", {
      where: { id: "x" },
      cascade: true
    })

    await Promise.race([refused, deleted])
    await admin.command({ configureFailPoint: failPoint, mode: "off" })
    await Promise.all([inserted, deleted])
    expect(await getIds("verification")).toEqual([])
  } finally {
    await admin.command({ configureFailPoint: failPoint, mode: "off" })
    await other.close()
  }
})

test("the options of the client don't change what it returns", async () => {
  const options: MongoClientOptions[] = [
    // Atlas suggests this one.
    { serverApi: { version: "1", strict: true, deprecationErrors: true } },
    { directConnection: true },
    { raw: true },
    { promoteValues: false },
    { promoteLongs: false },
    { promoteBuffers: true },
    { useBigInt64: true },
    { fieldsAsRaw: { related: true, include0: true, _id: true, secretHash: true } },
    { w: 0 }
  ]

  for (const option of options) {
    const other = new MongoClient(server!.uri, option)

    try {
      await createCollections(other)
      const adapter = createMongoAdapter(other)

      await adapter.transaction([createUser("a", { name: "Ada" }), createSession("1", "a")])

      const input = {
        where: { id: "1" },
        select: ["userId", "secretHash", "expiresAt"],
        include: {
          user: { table: "user", where: { id: parent("userId") }, select: ["id", "name"] }
        }
      } as const

      const user = { id: "a", name: "Ada" }
      const session = { userId: "a", secretHash: bytes, expiresAt: new Date(1), user }
      expect(await adapter.findOne("session", input)).toStrictEqual(session)
      expect(await adapter.count("session", { where: {} })).toBe(1)
      const { values } = createSession("1", "a")
      const onConflict = [{ set: { expiresAt: new Date(2 ** 40) } }]
      expect(await adapter.insert("session", { values, onConflict })).toBe(1)

      expect(await adapter.findOne("session", input)).toEqual({
        ...session,
        expiresAt: new Date(2 ** 40)
      })

      await adapter.transaction([
        createVerification("x"),
        createVerification("y", { action: "identity_verification", targetId: "x" })
      ])

      expect(await adapter.delete("verification", { where: { id: "x" }, cascade: true })).toBe(2)
      await adapter.delete("session", { where: {}, cleanup: true })
      expect(await adapter.count("session", { where: {} })).toBe(0)
      expect(await adapter.delete("user", { where: { id: "a" } })).toBe(1)
    } finally {
      await other.close()
    }
  }
})

test("a direct connection never reads from a secondary", async () => {
  await database.transaction([createUser("a")])

  const direct = new MongoClient(server!.uri, { directConnection: true, monitorCommands: true })
  const refused: string[] = []
  direct.on("commandFailed", ({ commandName }) => refused.push(commandName))

  try {
    const adapter = createMongoAdapter(direct)
    const admin = direct.db("admin")

    const reads = [
      {
        read: () => adapter.findOne("user", { where: { id: "a" }, select: ["id"] }),
        expected: { id: "a" }
      },
      { read: () => adapter.count("user", { where: {} }), expected: 1 },
      { read: () => adapter.delete("verification", { where: {}, cleanup: true }), expected: 0 }
    ]

    for (const { read, expected } of reads) {
      await admin.command({ replSetStepDown: 60, secondaryCatchUpPeriodSecs: 0, force: true })
      expect(await direct.db().collection("user").countDocuments()).toBe(1)
      refused.length = 0
      const result = read()

      try {
        await expect.poll(() => refused.length, { timeout: 5000 }).toBeGreaterThan(0)
      } finally {
        // The only member can be the primary again, and the driver tries until it is.
        await admin.command({ replSetFreeze: 0 })
      }

      expect(await result).toEqual(expected)
    }
  } finally {
    await direct.close()
  }
})

test("a unique index that can't be created is never ignored", async () => {
  const other = new MongoClient(getUri("existing_index"), { w: 0 })

  try {
    const db = client.db("existing_index")
    await db.collection("user").createIndex({ username: 1 })
    await expect(createCollections(other)).rejects.toThrow("username_1")
    await db.dropDatabase()

    await db.collection("user").insertMany([{ username: "ada" }, { username: "ada" }])
    await expect(createCollections(other)).rejects.toThrow("duplicate key")
    await db.dropDatabase()
  } finally {
    await other.close()
  }
})

test("an empty change makes transactions wait for each other", async () => {
  await database.transaction([createUser("a")])

  const add = (id: string) =>
    database.transaction([
      { update: "user", where: { id: "a" }, set: {} },
      {
        insert: "verification",
        from: { table: "user", where: { id: "a" } },
        values: {
          id,
          action: "account_deletion",
          createdAt: new Date(1),
          updatedAt: new Date(1),
          expiresAt: new Date(1)
        },
        when: [{ count: "verification", where: {}, lt: 3 }],
        result: "count"
      }
    ])

  const results = await Promise.all(Array.from({ length: 10 }, (_, index) => add(String(index))))
  expect(results.filter(([, count]) => count === 1)).toHaveLength(3)
  expect(await getIds("verification")).toHaveLength(3)
})

test("only one of several requests gets a unique value", async () => {
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, (_, index) =>
      database.transaction([createUser(`user${index}`, { emailAddress: "user@example.com" })])
    )
  )

  const errors = results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []))
  expect(errors).toHaveLength(9)
  expect(errors.every((error) => error instanceof DatabaseConstraintError)).toBe(true)
  expect(String(errors[0])).toBe("DatabaseConstraintError: a unique value is already used")
  expect(await getIds("user")).toHaveLength(1)
})

test("a limit counts requests that arrive together", async () => {
  const limit = new DatabaseLimit(database, "test", 5, minute)
  const results = await Promise.all(Array.from({ length: 40 }, () => limit.consume("a")))
  expect(results.filter(Boolean)).toHaveLength(5)
})

test("a cleanup only leaves out what another transaction is writing", async () => {
  const ids = Array.from({ length: 1500 }, (_, index) => String(index))

  await client
    .db()
    .collection<{ _id: string } & Document>("verification")
    .insertMany(
      ids.map((_id) => ({
        _id,
        action: "signup",
        createdAt: new Date(1),
        updatedAt: new Date(1),
        expiresAt: new Date(1)
      }))
    )

  await database.transaction([
    createUser("a"),
    createSession("1", "a"),
    createVerification("new", { expiresAt: new Date(100) })
  ])

  await whileWriting(
    (session) =>
      client
        .db()
        .collection<{ _id: string } & Document>("verification")
        .updateOne({ _id: "700" }, { $set: { identifier: "a" } }, { session }),
    async () => {
      expect(
        await database.transaction([
          { delete: "verification", where: { expiresAt: { lte: new Date(1) } }, cleanup: true },
          {
            delete: "session",
            where: { expiresAt: { lte: new Date(1) } },
            when: [{ missing: "verification", where: { sessionId: parent("id") } }],
            cleanup: true
          }
        ])
      ).toEqual([undefined, undefined])
    }
  )

  expect(await getIds("verification")).toEqual(["700", "new"])
  expect(await getIds("session")).toEqual([])
  const where = { expiresAt: { lte: new Date(1) } }
  expect(await database.delete("verification", { where, cleanup: true })).toBe(0)
  expect(await getIds("verification")).toEqual(["new"])
})

test("a cleanup that stops halfway is finished by the next one", async () => {
  await client
    .db()
    .collection<{ _id: string } & Document>("verification")
    .insertMany(
      Array.from({ length: 1500 }, (_, index) => ({
        _id: String(index),
        action: "signup",
        createdAt: new Date(1),
        expiresAt: new Date(index < 1200 ? 1 : 2)
      }))
    )

  const cleanUp = () =>
    database.delete("verification", { where: { expiresAt: { lte: new Date(1) } }, cleanup: true })

  const admin = client.db("admin")

  // The first batch is saved, and the server stops during the second one.
  await admin.command({
    configureFailPoint: "failCommand",
    mode: { skip: 1 },
    data: { failCommands: ["delete"], errorCode: 11600 }
  })

  try {
    await expect(cleanUp()).rejects.toThrow()
  } finally {
    await admin.command({ configureFailPoint: "failCommand", mode: "off" })
  }

  expect(await database.count("verification", { where: {} })).toBe(500)
  await cleanUp()
  expect(await database.count("verification", { where: {} })).toBe(300)
  expect(await database.count("verification", { where: { expiresAt: new Date(2) } })).toBe(300)
})

test("a cleanup next to other steps is undone with them", async () => {
  await database.transaction([createUser("a"), createVerification("x")])

  await expect(
    database.transaction([{ delete: "verification", where: {}, cleanup: true }, createUser("a")])
  ).rejects.toThrow(DatabaseConstraintError)

  expect(await getIds("verification")).toEqual(["x"])
})

test("signing everyone out never reads or sends the session IDs", async () => {
  const ids = Array.from({ length: 2000 }, (_, index) => `session${index}`)
  const db = client.db()

  await database.transaction([createUser("a"), createVerification("x", { action: "signup" })])

  await db.collection<{ _id: string } & Document>("session").insertMany(
    ids.map((_id) => ({
      _id,
      userId: "a",
      createdAt: new Date(1),
      updatedAt: new Date(1),
      expiresAt: new Date(1)
    }))
  )

  await db
    .collection<{ _id: string } & Document>("verification")
    .insertMany(ids.map((_id) => ({ _id, action: "account_deletion", sessionId: _id })))

  const monitored = new MongoClient(server!.uri, { monitorCommands: true })
  onTestFinished(() => monitored.close())
  const commands: Document[] = []
  monitored.on("commandStarted", ({ command }) => commands.push(command))

  const app = await createTestApp({
    createDatabase: async () =>
      createDocumentTestDatabase(createMongoAdapter(monitored), async () => {})
  })

  await app.auth.deleteAllSessions()

  expect(commands.map((command) => Object.keys(command)[0])).toEqual([
    "delete",
    "delete",
    "delete",
    "commitTransaction"
  ])

  const { lsid, txnNumber } = commands[0]!

  for (const command of commands) {
    expect(BSON.calculateObjectSize(command)).toBeLessThan(1000)
    expect(command).toMatchObject({ lsid, txnNumber, autocommit: false })
  }

  expect(await getIds("session")).toEqual([])
  expect(await getIds("verification")).toEqual(["x"])
  expect(await getIds("user")).toEqual(["a"])
})

test("a read sees what was just saved", async () => {
  for (let index = 0; index < 50; index++) {
    await database.insert("user", {
      values: { id: `${index}`, createdAt: new Date(1), updatedAt: new Date(1) }
    })

    expect(await database.count("user", { where: {} })).toBe(index + 1)
  }
})

// Every other test has one member, which never has to wait for another one.
test("with three members, a read sees what was just saved and a new primary saves every request once", async () => {
  const members = await startMongo(3)
  const other = new MongoClient(members.uri)

  try {
    const writer = createMongoAdapter(members.client)
    const reader = createMongoAdapter(other)

    for (let index = 0; index < 30; index++) {
      await writer.insert("user", {
        values: { id: `${index}`, createdAt: new Date(1), updatedAt: new Date(1) }
      })

      expect(await reader.count("user", { where: {} })).toBe(index + 1)
    }

    const saved: string[] = []
    const errors: unknown[] = []
    let stopped = false

    // Each request counts itself and saves a record of its own, in one transaction.
    const send = async (sender: number) => {
      for (let index = 0; !stopped; index++) {
        const id = `${sender}-${index}`

        try {
          await writer.transaction([
            {
              insert: "rateLimit",
              values: { key: "a", count: 1, resetAt: 1 },
              onConflict: [{ set: { count: { increment: 1 } } }]
            },
            createVerification(id)
          ])

          saved.push(id)
        } catch (error) {
          // Nobody knows whether this one was saved.
          errors.push(error)
        }
      }
    }

    const requests = [send(0), send(1), send(2)]

    try {
      const admin = members.client.db("admin")
      const getPrimary = async () => (await admin.command({ hello: 1 })).primary as string
      const first = await getPrimary()
      await expect.poll(() => saved.length, { timeout: 30_000 }).toBeGreaterThan(10)
      await admin.command({ replSetStepDown: 60 })
      await expect.poll(getPrimary, { timeout: 30_000 }).not.toBe(first)
      const before = saved.length
      await expect.poll(() => saved.length, { timeout: 30_000 }).toBeGreaterThan(before + 10)
    } finally {
      stopped = true
      await Promise.all(requests)
    }

    const records = await reader.findMany("verification", { where: {}, select: ["id"] })
    expect(records.map(({ id }) => id)).toEqual(expect.arrayContaining(saved))
    const counted = await reader.findOne("rateLimit", { where: { key: "a" }, select: ["count"] })
    expect(counted).toEqual({ count: records.length })
    // Only the server or the connection can fail a request. A transaction that ran again after it
    // was saved would find its own record, which is a DatabaseConstraintError.
    expect(errors.filter((error) => !(error instanceof MongoError))).toEqual([])
  } finally {
    try {
      await other.close()
    } finally {
      await members.stop()
    }
  }
}, 120_000)

// Every collection scan reads all of a collection, however few records match.
test("looks up related records with an index", async () => {
  const users = Array.from({ length: 50 }, (_, index) => `user${index}`)
  await database.transaction(users.map((id) => createUser(id)))
  await database.transaction(users.map((id) => createSession(id, id)))

  await database.transaction(
    users.map((id) =>
      createVerification(id, { userId: id, sessionId: id, targetId: `${id}-target` })
    )
  )

  const db = client.db()
  await db.command({ profile: 2 })

  await database.findOne("session", {
    where: { id: "user7" },
    select: ["id"],
    include: {
      user: { table: "user", where: { id: parent("userId") }, select: ["id"] },
      verification: { table: "verification", where: { sessionId: parent("id") }, select: ["id"] }
    }
  })

  await database.findOne("user", {
    where: { id: "user7" },
    when: [
      { exists: "session", where: { userId: parent("id") } },
      { exists: "verification", where: { userId: parent("id"), action: "account_deletion" } },
      { missing: "verification", where: { targetId: parent("id") } }
    ],
    select: ["id"]
  })

  await database.findMany("session", { where: { userId: "user7" }, select: ["id"] })
  await database.count("user", { where: { emailAddress: "user@example.com" } })
  await database.delete("verification", { where: { id: "user7" }, cascade: true })
  await database.delete("user", { where: { id: "user8" } })

  await db.command({ profile: 0 })
  const operations = await db.collection("system.profile").find().toArray()
  expect(operations.length).toBeGreaterThan(10)

  for (const { command, docsExamined = 0, planSummary } of operations) {
    expect(docsExamined, `${planSummary} ${docsExamined} ${JSON.stringify(command)}`).toBeLessThan(
      10
    )
  }
})

test("an invalid date is never saved, and a number isn't read as one", async () => {
  const invalid = new Date(NaN)
  await database.insert("user", createUser("a"))

  for (const run of [
    () => database.insert("user", createUser("b", { updatedAt: invalid })),
    () => database.update("user", { where: { id: "a" }, set: { updatedAt: invalid } }),
    () => database.update("user", { where: { id: "a" }, set: { updatedAt: { max: invalid } } }),
    () => database.count("user", { where: { createdAt: { gt: invalid } } }),
    () => database.count("user", { where: { createdAt: { in: [new Date(1), invalid] } } })
  ]) {
    await expect(Promise.resolve().then(run)).rejects.toThrow("date")
  }

  const read = () => database.findOne("user", { where: { id: "a" }, select: ["updatedAt"] })
  expect(await read()).toEqual({ updatedAt: new Date(1) })

  // An app can write its own users.
  await client
    .db()
    .collection<{ _id: string }>("user")
    .updateOne({ _id: "a" }, { $set: { updatedAt: Date.now() } })

  await expect(read()).rejects.toThrow("the field 'updatedAt' is not a date")
  expect(await database.count("user", { where: { updatedAt: { gt: new Date(0) } } })).toBe(0)
})
