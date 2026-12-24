import type { ClientSession, Document, MongoClient } from "mongodb"
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest"
import { indexes, push } from "../../../examples/tanstack-start-mongodb/scripts/push"
import { toCamelCase } from "../src/database_names"
import {
  type DatabaseAdapter,
  DatabaseConstraintError,
  type InsertStep,
  parent,
  type Values
} from "../src/index"
import { DatabaseLimit } from "../src/ratelimit"
import { tables } from "../src/schema"
import { minute } from "./helpers/app"
import {
  createMongoAdapter,
  type MongoServer,
  startMongo,
  startMongoTimeout
} from "./helpers/mongo_database"

let server: MongoServer
let client: MongoClient
let database: DatabaseAdapter

beforeAll(async () => {
  server = await startMongo()
  client = server.client
  database = createMongoAdapter(client)
}, startMongoTimeout)

afterAll(async () => {
  await server.stop()
})

beforeEach(async () => {
  await server.clear()
})

const bytes = new Uint8Array([0, 255])

const createUser = (id: string, values: Values<"user"> = {}): InsertStep<"user"> => ({
  insert: "user",
  values: { id, createdAt: 1, updatedAt: 1, ...values }
})

const createSession = (id: string, userId: string): InsertStep<"session"> => ({
  insert: "session",
  values: { id, userId, secretHash: bytes, createdAt: 1, updatedAt: 1, expiresAt: 1 }
})

const createVerification = (
  id: string,
  values: Values<"verification"> = {}
): InsertStep<"verification"> => ({
  insert: "verification",
  values: { id, action: "account_deletion", createdAt: 1, expiresAt: 1, ...values }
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

const getIds = async (table: "user" | "session" | "verification") =>
  (await database.findMany(table, { where: {}, select: ["id"], orderBy: [["id", "asc"]] })).map(
    ({ id }) => id
  )

test("has the same indexes as the SQL tables", () => {
  expect(Object.keys(indexes)).toEqual(tables.map(({ name }) => toCamelCase(name)))

  for (const table of tables) {
    const expected = (table.indexes ?? []).map(({ columns, unique = false, whereNotNull }) => ({
      key: columns.map(toCamelCase),
      unique,
      sparse:
        whereNotNull !== undefined ||
        columns.every((name) => !table.columns.find((column) => column.name === name)!.notNull)
    }))

    const actual = indexes[toCamelCase(table.name)]!.map(
      ({ key, unique = false, sparse = false }) => ({ key: Object.keys(key), unique, sparse })
    )

    expect(actual).toEqual(expected)
  }
})

test("adding the indexes again changes nothing", async () => {
  await database.transaction([createUser("a", { username: "ada" })])
  const getIndexes = () => client.db().collection("user").indexes()
  const before = await getIndexes()
  await push(client.db())
  expect(await getIndexes()).toEqual(before)
  expect(before).toHaveLength(4)
  expect(await getIds("user")).toEqual(["a"])
})

test("text is never read as a field or an operator", async () => {
  await database.transaction([createUser("a", { name: "$username", username: "ada" })])
  const where = { id: "a", name: "$username" }
  expect(await database.findOne("user", { where, select: ["name"] })).toEqual({ name: "$username" })

  const values = { id: "a", createdAt: 1, updatedAt: 1 }
  const onConflict = [{ where: { name: "$username" }, set: { name: "$$ROOT" } }]
  expect(await database.insert("user", { values, onConflict })).toBe(1)
  expect(await database.count("user", { where: { name: "$$ROOT" } })).toBe(1)
  await expect(database.count("user", { where: { id: undefined as never } })).rejects.toThrow()
})

test("nothing can refer to a user or session that doesn't exist", async () => {
  await database.transaction([createUser("a")])

  for (const step of [
    createSession("1", "none"),
    createVerification("x", { userId: "none" }),
    createVerification("x", { userId: "a", sessionId: "none" })
  ]) {
    await expect(database.transaction([createUser("b"), step])).rejects.toThrow(
      DatabaseConstraintError
    )
  }

  await database.transaction([createVerification("x")])

  await expect(
    database.update("verification", { where: { id: "x" }, set: { userId: "none" } })
  ).rejects.toThrow(DatabaseConstraintError)

  expect(await getIds("user")).toEqual(["a"])
})

test("only checks the user and session that are saved", async () => {
  await database.transaction([createUser("a"), createUser("b"), createSession("1", "a")])

  const insert = (userId: string, onConflict: InsertStep<"session">["onConflict"]) =>
    database.insert("session", { values: createSession("1", userId).values, onConflict })

  const getUserId = async () =>
    (await database.findOne("session", { where: { id: "1" }, select: ["userId"] }))!.userId

  expect(await insert("none", [])).toBe(0)
  expect(await insert("none", [{ set: { expiresAt: 2 } }])).toBe(1)

  const branches = [
    { where: { expiresAt: 1 }, set: { userId: "none" } },
    { where: { expiresAt: 2 }, set: { userId: "b" } }
  ]

  expect(await insert("a", branches)).toBe(1)
  expect(await getUserId()).toBe("b")
  await expect(insert("a", [{ set: { userId: "none" } }])).rejects.toThrow(DatabaseConstraintError)
  expect(await getUserId()).toBe("b")

  const { values } = createVerification("x", { userId: "a", sessionId: "1" })
  await database.insert("verification", { values })

  for (const set of [{ userId: "none" }, { sessionId: "none" }]) {
    const onConflict = [{ where: { userId: "b" }, set: {} }, { set }]

    await expect(
      database.transaction([createUser("c"), { insert: "verification", values, onConflict }])
    ).rejects.toThrow(DatabaseConstraintError)
  }

  const select = ["userId", "sessionId"] as const

  expect(await database.findOne("verification", { where: { id: "x" }, select })).toEqual({
    userId: "a",
    sessionId: "1"
  })

  expect(await getIds("user")).toEqual(["a", "b"])
  await database.delete("session", { where: {} })
  await expect(insert("none", [])).rejects.toThrow(DatabaseConstraintError)
  expect(await getIds("session")).toEqual([])
})

test("a session always has a user", async () => {
  await database.transaction([createVerification("x")])

  await expect(
    database.transaction([
      createUser("a"),
      {
        ...createSession("1", "a"),
        from: { table: "verification", where: { id: "x" } },
        values: { ...createSession("1", "a").values, userId: parent("userId") }
      }
    ])
  ).rejects.toThrow("a user ID is missing")

  expect(await getIds("user")).toEqual([])
  expect(await getIds("session")).toEqual([])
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
})

test("deleting a user deletes everything that refers to it", async () => {
  const createAll = (userId: string) => [
    createUser(userId),
    createSession(`session-${userId}`, userId),
    createVerification(`user-${userId}`, { userId }),
    createVerification(`session-${userId}`, { sessionId: `session-${userId}` }),
    {
      insert: "passkey",
      values: {
        id: userId,
        userId,
        webauthnCredentialId: new TextEncoder().encode(userId),
        webauthnAuthenticatorId: bytes,
        cosePublicKey: bytes,
        name: "Laptop",
        createdAt: 1
      }
    } as const,
    { insert: "twoFactor", values: { id: userId, userId, method: "email", createdAt: 1 } } as const
  ]

  await database.transaction([...createAll("a"), ...createAll("b")])
  expect(await database.delete("user", { where: { id: "a" } })).toBe(1)
  expect(await getIds("user")).toEqual(["b"])
  expect(await getIds("session")).toEqual(["session-b"])
  expect(await getIds("verification")).toEqual(["session-b", "user-b"])
  expect(await database.count("passkey", { where: {} })).toBe(1)
  expect(await database.count("twoFactor", { where: {} })).toBe(1)
  expect(await database.delete("session", { where: { id: "session-b" } })).toBe(1)
  expect(await getIds("verification")).toEqual(["user-b"])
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

test("an empty change makes transactions wait for each other", async () => {
  await database.transaction([createUser("a")])

  const add = (id: string) =>
    database.transaction([
      { update: "user", where: { id: "a" }, set: {} },
      {
        insert: "verification",
        from: { table: "user", where: { id: "a" } },
        values: { id, action: "account_deletion", createdAt: 1, expiresAt: 1 },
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
    .insertMany(ids.map((_id) => ({ _id, action: "signup", createdAt: 1, expiresAt: 1 })))

  await database.transaction([
    createUser("a"),
    createSession("1", "a"),
    createVerification("new", { expiresAt: 100 })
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
          { delete: "verification", where: { expiresAt: { lte: 1 } }, cleanup: true },
          {
            delete: "session",
            where: { expiresAt: { lte: 1 } },
            when: [{ missing: "verification", where: { sessionId: parent("id") } }],
            cleanup: true
          }
        ])
      ).toEqual([undefined, undefined])
    }
  )

  expect(await getIds("verification")).toEqual(["700", "new"])
  expect(await getIds("session")).toEqual([])
  const where = { expiresAt: { lte: 1 } }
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
        createdAt: 1,
        expiresAt: index < 1200 ? 1 : 2
      }))
    )

  const cleanUp = () =>
    database.delete("verification", { where: { expiresAt: { lte: 1 } }, cleanup: true })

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
  expect(await database.count("verification", { where: { expiresAt: 2 } })).toBe(300)
})

test("a cleanup next to other steps is undone with them", async () => {
  await database.transaction([createUser("a"), createVerification("x")])

  await expect(
    database.transaction([{ delete: "verification", where: {}, cleanup: true }, createUser("a")])
  ).rejects.toThrow(DatabaseConstraintError)

  expect(await getIds("verification")).toEqual(["x"])
})

test("a read sees what was just saved", async () => {
  for (let index = 0; index < 50; index++) {
    await database.insert("user", { values: { id: `${index}`, createdAt: 1, updatedAt: 1 } })
    expect(await database.count("user", { where: {} })).toBe(index + 1)
  }
})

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
