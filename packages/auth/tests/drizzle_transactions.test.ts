import { expect, test } from "vitest"
import type { DrizzleDatabaseOptions } from "../src/index"
import { getAuthDatabase } from "../src/server"
import { createTestApp, signUp } from "./helpers/app"
import {
  createDrizzleSQLiteProxyDatabase,
  createDrizzleStableSQLiteProxyDatabase,
  type CreateTestDatabase
} from "./helpers/databases"

// Such as Drizzle on Turso Database or OP-SQLite, which are asynchronous and have no batch.
const withoutBatch =
  (createDatabase: CreateTestDatabase): CreateTestDatabase =>
  async (config) => {
    const created = await createDatabase(config)
    const { db, ...options } = created.database as DrizzleDatabaseOptions
    const client = db as Extract<typeof db, { all: unknown }>

    const wrapper = {
      all: (query: unknown) => client.all(query),
      run: (query: unknown) => client.run(query),
      transaction: (run: (tx: any) => any) => client.transaction(run)
    }

    return { ...created, database: { ...options, db: wrapper } }
  }

test.each([
  ["Drizzle 1.0", withoutBatch(createDrizzleSQLiteProxyDatabase)],
  ["Drizzle 0.45", withoutBatch(createDrizzleStableSQLiteProxyDatabase)]
])("%s without batch runs every change before it commits", async (_, createDatabase) => {
  const app = await createTestApp({ createDatabase, rateLimit: false })
  const database = getAuthDatabase(app.database)
  const userId = await signUp(app, app.openBrowser())
  const otherId = await signUp(app, app.openBrowser(), { emailAddress: "other@example.com" })

  // Returns the rows of each step in its place.
  expect(
    await database.transaction([
      { update: "user", where: { id: userId }, set: { name: "Ada" } },
      { findOne: "user", where: { id: userId }, select: ["name"] }
    ])
  ).toMatchObject([undefined, { name: "Ada" }])

  // The last step fails, so the first one is undone.
  await expect(
    database.transaction([
      { delete: "session", where: { userId } },
      { update: "user", where: { id: otherId }, set: { emailAddress: "user@example.com" } }
    ])
  ).rejects.toThrow()

  expect(await app.auth.getUserSessions(userId)).toHaveLength(1)
  await app.auth.deleteAllSessions()
  expect(await app.database.count("session")).toBe(0)
  await app.database.close()
})
