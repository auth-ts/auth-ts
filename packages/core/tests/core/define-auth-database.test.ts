import { describe, expect, it } from "vitest"
import type { AuthRow } from "../../src/core/auth-database"
import { defineAuthDatabase } from "../../src/core/auth-database"
import { required } from "../helpers/required"

type StoredSession = AuthRow<"string", Record<string, never>, "sessions">

const storedSession: StoredSession = {
  id: "session-1",
  userId: "user-1",
  secretHash: "hash",
  userAgent: null,
  ipAddress: null,
  amr: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z"
}

describe("defineAuthDatabase with string timestamps", () => {
  it("hands the store ISO strings inside conditions and values", async () => {
    const seen: Record<string, unknown>[] = []
    const db = defineAuthDatabase({
      timestamps: "string",
      select: async (input) => {
        seen.push(input)
        return [storedSession]
      },
      insert: async (input) => {
        seen.push(input)
        return { ...storedSession, ...input.values }
      },
      update: async () => [],
      delete: async () => []
    })

    const [selected] = await db.select({
      table: "sessions",
      where: { updatedAt: { gt: new Date(0) } },
      limit: 1,
      orderBy: { id: "asc" }
    })
    const inserted = await db.insert({
      table: "sessions",
      values: {
        userId: "user-1",
        secretHash: "hash",
        userAgent: null,
        ipAddress: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        updatedAt: new Date("2026-01-01T00:00:00.000Z")
      }
    })

    expect(seen[0]?.where).toEqual({
      updatedAt: { gt: "1970-01-01T00:00:00.000Z" }
    })
    expect(seen[1]?.values).toMatchObject({
      createdAt: "2026-01-01T00:00:00.000Z"
    })
    expect(selected?.updatedAt).toBeInstanceOf(Date)
    expect(inserted?.createdAt).toBeInstanceOf(Date)
  })
})

describe("defineAuthDatabase transaction", () => {
  it("converts every write's timestamps and loads every result", async () => {
    const seen: Record<string, unknown>[] = []
    const db = defineAuthDatabase({
      timestamps: "string",
      select: async () => [],
      insert: async () => undefined,
      update: async () => [],
      delete: async () => [],
      transaction: async (writes) => {
        seen.push(...writes)
        return [
          storedSession,
          [storedSession],
          [{ ...storedSession, updatedAt: "2026-02-01T00:00:00.000Z" }]
        ]
      }
    })

    const [inserted, updated, deleted] = await required(
      db.transaction,
      "transaction"
    )([
      {
        insert: {
          table: "sessions",
          values: {
            userId: "user-1",
            secretHash: "hash",
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            updatedAt: new Date("2026-01-01T00:00:00.000Z")
          }
        }
      },
      {
        update: {
          table: "sessions",
          where: { updatedAt: { lt: new Date(0) } },
          values: { updatedAt: new Date("2026-03-01T00:00:00.000Z") }
        }
      },
      { delete: { table: "sessions", where: { id: { eq: "session-1" } } } }
    ])

    expect(seen).toEqual([
      {
        insert: {
          table: "sessions",
          values: expect.objectContaining({
            createdAt: "2026-01-01T00:00:00.000Z"
          })
        }
      },
      {
        update: {
          table: "sessions",
          where: { updatedAt: { lt: "1970-01-01T00:00:00.000Z" } },
          values: { updatedAt: "2026-03-01T00:00:00.000Z" }
        }
      },
      { delete: { table: "sessions", where: { id: { eq: "session-1" } } } }
    ])
    expect(inserted).toMatchObject({ createdAt: expect.any(Date) })
    expect(updated).toEqual([
      expect.objectContaining({ updatedAt: expect.any(Date) })
    ])
    expect(deleted).toEqual([
      expect.objectContaining({
        updatedAt: new Date("2026-02-01T00:00:00.000Z")
      })
    ])
  })

  it("leaves it out when the store has none", () => {
    const db = defineAuthDatabase({
      timestamps: "string",
      select: async () => [],
      insert: async () => undefined,
      update: async () => [],
      delete: async () => []
    })

    expect(db.transaction).toBeUndefined()
  })
})
