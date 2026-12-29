import { drizzle } from "drizzle-orm/op-sqlite"
import { drizzle as drizzleStable } from "drizzle-orm-stable/op-sqlite"
import { expect, test } from "vitest"
import { createDrizzleAuthDatabase } from "../src/drizzle"

test.each([
  ["Drizzle 1.0", drizzle({} as any)],
  ["Drizzle 0.45", drizzleStable({} as any)]
])("%s refuses an asynchronous SQLite connection without batch", (_, db) => {
  expect(() => createDrizzleAuthDatabase({ db })).toThrow("synchronous or has batch")
})
