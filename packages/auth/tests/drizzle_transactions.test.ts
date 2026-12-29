import { drizzle } from "drizzle-orm/op-sqlite"
import { drizzle as drizzleD1 } from "drizzle-orm-stable/d1"
import { drizzle as drizzleStable } from "drizzle-orm-stable/op-sqlite"
import { withReplicas } from "drizzle-orm-stable/sqlite-core"
import { expect, test } from "vitest"
import { createDrizzleAuthDatabase } from "../src/drizzle"

const { all, run, transaction } = drizzle({} as any)

test.each([
  ["Drizzle 1.0", drizzle({} as any)],
  ["Drizzle 0.45", drizzleStable({} as any)],
  // Its transactions would lose every change without an error.
  ["a wrapper that hides what it is", { all, run, transaction }]
])("%s refuses an asynchronous SQLite connection without batch", (_, db) => {
  expect(() => createDrizzleAuthDatabase({ db })).toThrow("synchronous or has batch")
})

test("D1 with replicas on Drizzle 0.45 still has batch", async () => {
  const batch = async (statements: unknown[]) => statements.map(() => ({ results: [] }))
  const primary = drizzleD1({ prepare: () => ({ bind: () => ({}) }), batch } as any)
  const database = createDrizzleAuthDatabase({ db: withReplicas(primary, [primary]) })
  await database.transaction([{ delete: "session", where: {} }])
})
