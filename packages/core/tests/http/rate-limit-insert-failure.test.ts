import { describe, expect, it } from "vitest"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { createTestServer } from "../helpers/create-test-server"
import { request } from "../helpers/request"
import { selectRows } from "../helpers/rows"

const sendCode = (emailAddress: string) =>
  request("POST", "/api/auth/sign-in/send-code", { body: { emailAddress } })

describe("database rate limiter, failed bucket insert", () => {
  it("answers 500 and logs when the insert fails for a schema reason", async () => {
    const database = createMemoryDatabase()
    const broken: MemoryDatabase = {
      ...database,
      insert: (input) =>
        input.table === "rateLimits"
          ? Promise.reject(new Error('null value in column "id" violates'))
          : database.insert(input)
    }
    const { auth, logCalls } = await createTestServer({
      database: broken,
      rateLimit: { storage: "database" }
    })

    const response = await auth.handler(sendCode("ada@example.com"))

    expect(response.status).toBe(500)
    expect(((await response.json()) as { code: string }).code).toBe(
      "internalError"
    )
    expect(logCalls).toContainEqual(
      expect.objectContaining({ level: "error", message: "requestError" })
    )
  })

  it("still counts a key whose first insert lost a race", async () => {
    const database = createMemoryDatabase()
    let raced = false
    const racing: MemoryDatabase = {
      ...database,
      insert: async (input) => {
        if (input.table !== "rateLimits" || raced) return database.insert(input)
        raced = true
        await database.insert(input)
        throw new Error("duplicate key value violates unique constraint")
      }
    }
    const { auth, db } = await createTestServer({
      database: racing,
      rateLimit: { storage: "database", sends: { capacity: 3, refill: "1h" } }
    })

    const response = await auth.handler(sendCode("ada@example.com"))

    expect(response.status).toBe(200)
    const [bucket] = await selectRows(db, "rateLimits")
    expect(bucket).toMatchObject({ key: "send:ada@example.com", tokenCount: 1 })
  })
})
