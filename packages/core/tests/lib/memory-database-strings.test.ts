import { describe, expect, it } from "vitest"
import { defineAuthDatabase } from "../../src/core/auth-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { authDatabaseChecks } from "../../src/testing"

describe("memory database ranges on strings", () => {
  it("compares ISO strings in order", async () => {
    const db = createMemoryDatabase()
    for (const createdAt of [
      "2025-12-31T23:59:59.000Z",
      "2026-01-01T00:00:00.000Z",
      "2026-01-02T00:00:00.000Z"
    ]) {
      await db.insert({
        table: "users",
        values: {
          emailAddress: null,
          phoneNumber: null,
          name: createdAt,
          image: null,
          primaryUserId: null,
          type: "user",
          createdAt,
          updatedAt: createdAt
        } as never
      })
    }
    const names = async (where: object) =>
      (
        await db.select({
          table: "users",
          where: where as never,
          limit: 10,
          orderBy: { createdAt: "asc" }
        })
      ).map((row) => row.name)

    expect(
      await names({ createdAt: { lt: "2026-01-01T00:00:00.000Z" } })
    ).toEqual(["2025-12-31T23:59:59.000Z"])
    expect(
      await names({ createdAt: { gt: "2026-01-01T00:00:00.000Z" } })
    ).toEqual(["2026-01-02T00:00:00.000Z"])
  })

  describe("behind string timestamps", () => {
    const memory = createMemoryDatabase()
    const db = defineAuthDatabase({
      timestamps: "string",
      select: (input) => memory.select(input as never) as never,
      insert: (input) => memory.insert(input as never) as never,
      update: (input) => memory.update(input as never) as never,
      delete: (input) => memory.delete(input as never) as never,
      transaction: (writes) => memory.transaction?.(writes as never) as never
    })

    for (const check of authDatabaseChecks) {
      it(`passes: ${check.name}`, () => check.run(db))
    }
  })
})
