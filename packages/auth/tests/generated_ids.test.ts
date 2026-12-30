import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest"
import {
  type DatabaseAdapter,
  DatabaseConstraintError,
  inserted,
  type Step,
  singletonVerificationActions
} from "../src/database_adapter"
import { ItemNotFoundError } from "../src/errors"
import { defaultIds, type IdOption, type IdTable, resolveIds } from "../src/ids"
import { setIdentityVerificationSessionUserPasswordAsVerified } from "../src/identity_verification"
import { getAuthDatabase, type Server } from "../src/server"
import { createD1Database } from "./helpers/d1"
import {
  createDrizzleD1Database,
  createDrizzleNodeSQLiteDatabase,
  createDrizzlePostgresDatabase,
  createDrizzleSQLiteProxyDatabase,
  createDrizzleStablePostgresDatabase,
  createDrizzleStableSQLiteProxyDatabase,
  createSQLiteDatabase,
  type SchemaConfig,
  type TestDatabase
} from "./helpers/databases"
import { createDocumentDatabase } from "./helpers/document_database"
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

const sqlDatabases = {
  SQLite: createSQLiteDatabase,
  "Cloudflare D1": createD1Database,
  "Drizzle 1.0 on node:sqlite": createDrizzleNodeSQLiteDatabase,
  "Drizzle 1.0 on the SQLite proxy": createDrizzleSQLiteProxyDatabase,
  "Drizzle 0.45 on the SQLite proxy": createDrizzleStableSQLiteProxyDatabase,
  "Drizzle on Cloudflare D1": createDrizzleD1Database,
  "Drizzle 1.0 on Postgres": createDrizzlePostgresDatabase,
  "Drizzle 0.45 on Postgres": createDrizzleStablePostgresDatabase
}

type Open = (id: IdOption) => Promise<TestDatabase>

const openers: Record<string, Open> = {
  ...Object.fromEntries(
    Object.entries(sqlDatabases).map(([name, open]) => [
      name,
      (id: IdOption) => open({ ...everything, id })
    ])
  ),
  "documents in memory": (id) => createDocumentDatabase({ id }),
  MongoDB: (id) => createMongoDatabase(mongo!, id),
  ...(hasSurreal && { SurrealDB: (id: IdOption) => createSurrealDatabase(surreal!, id) })
}

let count = 0
const createText = (table: IdTable): string => `${table}_${(count += 1)}`

const cases = Object.entries(openers).flatMap(([name, open]) => {
  // The other databases have nothing that counts up, or that makes UUIDs.
  const generated: ("integer" | "uuid")[] = /Postgres/.test(name)
    ? ["integer", "uuid"]
    : /Mongo|Surreal/.test(name)
      ? []
      : ["integer"]

  return [
    ...generated.map((ids) => ({ name, open, ids, id: ids as IdOption })),
    { name, open, ids: "text", id: createText as IdOption }
  ]
})

let opened: TestDatabase | null = null

afterEach(async () => {
  await opened?.close()
  opened = null
})

describe.each(cases)("$name, IDs: $ids", ({ open, ids, id }) => {
  async function openDatabase(): Promise<DatabaseAdapter> {
    opened = await open(id)
    return getAuthDatabase({ database: opened.database } as never)
  }

  const newId = (table: IdTable) => (ids === "text" ? { id: createText(table) } : {})
  const otherId = ids === "uuid" ? crypto.randomUUID() : ids === "integer" ? "987654321" : "other"
  const times = { createdAt: new Date(1), updatedAt: new Date(1) }

  async function insertUser(database: DatabaseAdapter, emailAddress: string | null = null) {
    const [userId] = await database.transaction([
      { insert: "user", values: { ...newId("user"), emailAddress, ...times }, result: "id" }
    ])

    expect(userId).toEqual(expect.any(String))
    return userId!
  }

  test("returns the ID of what it inserted, and nothing if it skipped it", async () => {
    const database = await openDatabase()
    const first = await insertUser(database, "a@example.com")
    const second = await insertUser(database, "b@example.com")
    expect(second).not.toBe(first)

    const select = ["id", "emailAddress"] as const

    expect(await database.findOne("user", { where: { id: second }, select })).toEqual({
      id: second,
      emailAddress: "b@example.com"
    })

    const createSession = (emailAddress: string, exists: string) =>
      ({
        insert: "session",
        from: { table: "user", where: { emailAddress } },
        when: [{ exists: "user", where: { id: exists } }],
        values: {
          ...newId("session"),
          userId: { parent: "id" },
          secretHash: new Uint8Array(1),
          ...times,
          expiresAt: new Date(1)
        },
        result: "id"
      }) as const

    const [sessionId, none, missing] = await database.transaction([
      createSession("b@example.com", first),
      createSession("c@example.com", first),
      createSession("b@example.com", otherId)
    ])

    expect([none, missing]).toEqual([null, null])

    // References are the same text as the ID.
    expect(
      await database.findMany("session", {
        where: { userId: second },
        select: ["id", "userId"],
        include: { user: { table: "user", where: { id: { parent: "userId" } }, select } }
      })
    ).toEqual([
      { id: sessionId, userId: second, user: { id: second, emailAddress: "b@example.com" } }
    ])

    // The other methods still count.
    expect(await database.insert("user", { values: { ...newId("user"), ...times } })).toBe(1)

    expect(
      await database.insert("user", {
        from: { table: "user", where: { id: otherId } },
        values: { ...newId("user"), ...times }
      })
    ).toBe(0)
  })

  test("undoes everything when a later step fails", async () => {
    const database = await openDatabase()
    await insertUser(database, "a@example.com")

    await expect(
      database.transaction([
        { insert: "user", values: { ...newId("user"), ...times }, result: "id" },
        {
          insert: "user",
          values: { ...newId("user"), emailAddress: "a@example.com", ...times },
          result: "id"
        }
      ])
    ).rejects.toThrow(DatabaseConstraintError)

    expect(await database.count("user", { where: {} })).toBe(1)
  })

  test("finds nothing for an ID that no record can have", async () => {
    const database = await openDatabase()
    const userId = await insertUser(database)

    const invalid = [
      "",
      "a",
      " 1",
      "1 ",
      "+1",
      "-1",
      "0",
      "01",
      "1.0",
      "1e0",
      "0x1",
      "9223372036854775808",
      "99999999999999999999",
      ...(ids === "text" ? [] : [`${userId} `, `{${userId}}`]),
      ...(ids === "uuid" ? [userId.toUpperCase(), userId.replaceAll("-", "")] : [])
    ]

    for (const id of invalid) {
      expect(await database.count("user", { where: { id } }), id).toBe(0)
      expect(await database.count("session", { where: { userId: id } }), id).toBe(0)
    }

    expect(await database.count("user", { where: { id: { in: invalid } } })).toBe(0)
    expect(await database.count("user", { where: { id: { in: [...invalid, userId] } } })).toBe(1)
    expect(await database.count("user", { where: { id: { not: "a" } } })).toBe(1)
    expect(await database.delete("user", { where: { id: { in: invalid } } })).toBe(0)
  })

  test("finds a list of any length", async () => {
    const database = await openDatabase()

    const userIds = await database.transaction(
      Array.from(
        { length: 40 },
        () => ({ insert: "user", values: { ...newId("user"), ...times }, result: "id" }) as const
      )
    )

    expect(new Set(userIds).size).toBe(40)
    const kept = userIds[7]!
    const others = userIds.filter((id) => id !== kept) as string[]
    expect(await database.delete("user", { where: { id: { in: others } } })).toBe(39)
    expect(await database.findMany("user", { where: {}, select: ["id"] })).toEqual([{ id: kept }])
  })

  test("a verification has one of each action that replaces the last", async () => {
    const database = await openDatabase()

    const save = (action: string, identifier: string, targetId = "a") =>
      database.insert("verification", {
        values: {
          ...newId("verification"),
          action,
          targetId,
          identifier,
          ...times,
          expiresAt: new Date(1)
        },
        onConflict: [{ set: { identifier } }],
        conflictFields: ["targetId", "action"]
      })

    const find = (action: string) =>
      database.findMany("verification", {
        where: { action },
        select: ["id", "targetId", "identifier"]
      })

    for (const action of singletonVerificationActions) {
      expect(await save(action, "first")).toBe(1)
      const [first] = await find(action)
      expect(await save(action, "second")).toBe(1)
      // The same record, so anything that belongs to it stays.
      expect(await find(action)).toEqual([{ ...first, identifier: "second" }])
      await save(action, "other", "b")
      expect(await find(action)).toHaveLength(2)

      await expect(
        database.insert("verification", {
          values: {
            ...newId("verification"),
            action,
            targetId: "a",
            ...times,
            expiresAt: new Date(1)
          }
        })
      ).rejects.toThrow(DatabaseConstraintError)
    }

    // Someone can have several of these for the same thing.
    for (const action of ["identity_verification", "two_factor_verification"]) {
      for (let index = 0; index < 2; index++) {
        await database.insert("verification", {
          values: {
            ...newId("verification"),
            action,
            targetId: "a",
            ...times,
            expiresAt: new Date(1)
          }
        })
      }

      expect(await find(action)).toHaveLength(2)
    }
  })

  test.runIf(ids === "text")(
    "codes from before and after a switch replace each other",
    async () => {
      const database = await openDatabase()
      const userId = await insertUser(database)

      const [sessionId] = await database.transaction([
        {
          insert: "session",
          values: {
            ...newId("session"),
            userId,
            secretHash: new Uint8Array(1),
            ...times,
            expiresAt: new Date(1)
          },
          result: "id"
        }
      ])

      const insertVerification = (id: string, action: string, targetId: string | null) =>
        database.insert("verification", {
          values: { id, action, targetId, userId, sessionId, ...times, expiresAt: new Date(1) }
        })

      const transactions = vi.spyOn(database, "transaction")
      const withDefault = { database, ids: defaultIds } as Server
      const withOption = { database, ids: resolveIds(id) } as Server
      const action = "identity_verification_user_password"
      const verify = setIdentityVerificationSessionUserPasswordAsVerified

      const find = (targetId: string) =>
        database.findMany("verification", {
          where: { targetId, action },
          select: ["id", "identityVerified"]
        })

      const reset = () =>
        database.update("verification", { where: { action }, set: { identityVerified: false } })

      for (const [owner, first, second, attempts] of [
        ["a", withDefault, withOption, 1],
        ["b", withOption, withDefault, 2],
        ["c", withDefault, withDefault, 1],
        ["d", withOption, withOption, 1]
      ] as const) {
        await insertVerification(owner, "identity_verification", null)
        await verify(first, owner)
        const [saved] = await find(owner)

        expect(saved!.id).toMatch(
          first === withDefault ? new RegExp(`^${owner}_${action}$`) : /^verification_\d+$/
        )

        await reset()
        transactions.mockClear()
        await verify(second, owner)
        expect(transactions).toHaveBeenCalledTimes(attempts)
        expect(await find(owner)).toEqual([{ id: saved!.id, identityVerified: true }])
        await reset()

        // Both kinds of servers can run at the same time.
        await Promise.all([first, second, first, second].map((server) => verify(server, owner)))
        expect(await find(owner)).toEqual([{ id: saved!.id, identityVerified: true }])
      }

      for (const index of [0, 1, 2]) {
        const owner = `both${index}`
        await insertVerification(owner, "identity_verification", null)

        await Promise.all(
          [withDefault, withOption, withDefault, withOption].map((server) => verify(server, owner))
        )

        expect(await find(owner)).toEqual([{ id: expect.any(String), identityVerified: true }])
      }

      // Another verification can have the ID that a code would get. It never changes.
      await insertVerification(`e_${action}`, "account_deletion", null)
      await insertVerification("e", "identity_verification", `e_${action}`)
      await expect(verify(withDefault, "e")).rejects.toThrow(ItemNotFoundError)
      const taken = { database, ids: resolveIds(() => "e") } as Server
      await expect(verify(taken, "e")).rejects.toThrow(DatabaseConstraintError)
      await insertVerification("f", "identity_verification", null)
      await verify(withOption, "f")
      // Nothing is saved for an owner that ended.
      await expect(verify(withOption, "missing")).rejects.toThrow(ItemNotFoundError)

      expect(
        await database.findMany("verification", {
          where: { or: [{ id: { in: ["e", `e_${action}`] } }, { targetId: "e" }] },
          select: ["id", "action", "identityVerified"],
          orderBy: [["id", "asc"]]
        })
      ).toEqual([
        { id: "e", action: "identity_verification", identityVerified: false },
        { id: `e_${action}`, action: "account_deletion", identityVerified: false }
      ])
    }
  )

  test.runIf(ids !== "text")("a step uses only what the one before it inserted", async () => {
    const database = await openDatabase()
    const first = await insertUser(database)
    const second = await insertUser(database)

    const insertUserFrom = (id: string) =>
      ({
        insert: "user",
        from: { table: "user", where: { id } },
        values: times,
        result: "id"
      }) as const

    const insertAccount = (providerUserId: string) =>
      ({
        insert: "oauthAccount",
        values: {
          userId: inserted("user", "id"),
          provider: "acme",
          providerUserId,
          label: "a",
          accessToken: "a",
          ...times
        },
        result: "id"
      }) as const

    const insertSession = (providerUserId: string) =>
      ({
        insert: "session",
        values: {
          userId: inserted("oauthAccount", "userId", { provider: "acme", providerUserId }),
          secretHash: new Uint8Array(1),
          ...times,
          expiresAt: new Date(1)
        },
        result: "id"
      }) as const

    const [userId, accountId, sessionId] = await database.transaction([
      insertUserFrom(first),
      insertAccount("1"),
      insertSession("1")
    ])

    expect(BigInt(userId!.replaceAll(/\D/g, ""))).toBeGreaterThan(0n)

    expect(
      await database.findMany("oauthAccount", { where: {}, select: ["id", "userId"] })
    ).toEqual([{ id: accountId, userId }])

    expect(await database.findMany("session", { where: {}, select: ["id", "userId"] })).toEqual([
      { id: sessionId, userId }
    ])

    // Nothing was inserted right before it, but there is a last ID.
    for (const steps of [
      [insertUserFrom(otherId), insertAccount("2")],
      [insertUserFrom(second), insertUserFrom(otherId), insertAccount("2")],
      // It inserted another account.
      [insertUserFrom(second), insertAccount("2"), insertSession("1")],
      [insertAccount("2")],
      [insertSession("1")]
    ]) {
      await expect(database.transaction(steps)).rejects.toThrow()
    }

    expect(await database.count("user", { where: {} })).toBe(3)
    expect(await database.count("oauthAccount", { where: {} })).toBe(1)
    expect(await database.count("session", { where: {} })).toBe(1)

    // The connection still knows the last ID, but it isn't from the step before.
    for (const steps of [
      [insertAccount("3")],
      [insertUserFrom(second), { count: "user", where: {} }, insertAccount("3")],
      [
        insertUserFrom(second),
        { update: "user", where: { id: second }, set: {} },
        insertAccount("3")
      ],
      [insertUserFrom(second), insertAccount("3"), insertAccount("4")]
    ] as const) {
      await insertUser(database)
      const count = await database.count("user", { where: {} })
      await expect(database.transaction(steps as readonly Step[])).rejects.toThrow()
      expect(await database.count("user", { where: {} })).toBe(count)
      expect(await database.count("oauthAccount", { where: {} })).toBe(1)
    }

    // It doesn't have to ask for the ID, or for anything.
    for (const [index, result] of [undefined, "count" as const].entries()) {
      const { result: _, ...insertNewUser } = insertUserFrom(second)
      const providerUserId = String(index + 5)
      const before = await database.findMany("user", { where: {}, select: ["id"] })

      const [counted] = await database.transaction([
        result === undefined ? insertNewUser : { ...insertNewUser, result },
        insertAccount(providerUserId)
      ])

      expect(counted).toBe(result === undefined ? undefined : 1)

      const account = await database.findOne("oauthAccount", {
        where: { provider: "acme", providerUserId },
        select: ["userId"]
      })

      const isNew = !before.some(({ id }) => id === account!.userId)
      expect(isNew).toBe(true)
    }
  })

  test.runIf(ids === "integer")("never uses the ID of a deleted record again", async () => {
    const database = await openDatabase()
    const first = await insertUser(database)
    await database.delete("user", { where: { id: first } })
    expect(BigInt(await insertUser(database))).toBeGreaterThan(BigInt(first))
  })
})
