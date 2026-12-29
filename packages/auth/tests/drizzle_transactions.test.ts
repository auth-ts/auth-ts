import { expect, test } from "vitest"
import type { AuthOptions, DrizzleDatabaseOptions } from "../src/index"
import { getAuthDatabase } from "../src/server"
import { createTestApp, expectOk, password, signUp } from "./helpers/app"
import {
  createDrizzleNodeSQLiteDatabase,
  createDrizzleStableTransactionDatabase,
  createDrizzleTransactionDatabase,
  type CreateTestDatabase
} from "./helpers/databases"

const emailAddress = "user@example.com"

// Starts each query when it's called, like most drivers do without Drizzle.
const createEagerDatabase: CreateTestDatabase = async (config) => {
  const created = await createDrizzleTransactionDatabase(config)
  const { db, ...options } = created.database as DrizzleDatabaseOptions
  const lazy = db as Extract<typeof db, { all: unknown; transaction: unknown }>

  const toEager = (queries: Pick<typeof lazy, "all" | "run">) => ({
    all: async (query: unknown) => await queries.all(query),
    run: async (query: unknown) => await queries.run(query)
  })

  const eager: DrizzleDatabaseOptions["db"] = {
    ...toEager(lazy),
    transaction: (run: (tx: any) => any) => lazy.transaction((tx) => run(toEager(tx)))
  }

  return { ...created, database: { ...options, db: eager } as AuthOptions["database"] }
}

test.each([
  ["Drizzle 1.0 without batch", createDrizzleTransactionDatabase],
  ["Drizzle 0.45 without batch", createDrizzleStableTransactionDatabase],
  ["an eager driver", createEagerDatabase],
  ["a synchronous driver", createDrizzleNodeSQLiteDatabase]
])("%s runs every change before it commits", async (_, createDatabase) => {
  const app = await createTestApp({ createDatabase, rateLimit: false })
  const database = getAuthDatabase(app.database)
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  const otherId = await signUp(app, app.openBrowser(), { emailAddress: "other@example.com" })
  await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
  expect(await app.auth.getUserSessions(userId)).toHaveLength(2)

  // Returns the rows of each step in its place.
  expect(
    await database.transaction([
      { update: "user", where: { id: userId }, set: { name: "Ada" } },
      { findOne: "user", where: { id: userId }, select: ["name"] },
      { count: "session", where: { userId } }
    ])
  ).toMatchObject([undefined, { name: "Ada" }, 2])

  // The last step fails, so the first one is undone.
  await expect(
    database.transaction([
      { delete: "session", where: { userId } },
      { update: "user", where: { id: otherId }, set: { emailAddress } }
    ])
  ).rejects.toThrow()

  expect(await app.auth.getUserSessions(userId)).toHaveLength(2)

  await app.auth.deleteUserSessions(userId)
  expect(await app.auth.getUserSessions(userId)).toEqual([])
  expect(await app.auth.getUserSessions(otherId)).toHaveLength(1)
  await app.auth.deleteAllSessions()
  expect(await app.database.count("session")).toBe(0)
  await app.database.close()
})
