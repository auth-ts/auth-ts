import { describe, expect, it } from "vitest"
import type { AuthDatabase } from "../../src/core/auth-database"
import { defineAuthDatabase } from "../../src/core/auth-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { MAX_SESSION_ID_LENGTH } from "../../src/shared/session-transport"
import { authDatabaseChecks, rateLimitDatabaseChecks } from "../../src/testing"

async function failures(db: AuthDatabase) {
  const failed: string[] = []
  for (const check of authDatabaseChecks) {
    await check.run(db).catch(() => failed.push(check.name))
  }
  return failed
}

function broken(patch: Partial<AuthDatabase>): AuthDatabase {
  return { ...createMemoryDatabase(), ...patch }
}

describe("authDatabaseChecks", () => {
  for (const check of [...authDatabaseChecks, ...rateLimitDatabaseChecks]) {
    it(`passes: ${check.name}`, () => check.run(createMemoryDatabase()))
  }

  it("passes without a transaction", async () => {
    expect(
      await failures(createMemoryDatabase({ transaction: false }))
    ).toEqual([])
  })

  it("catches a transaction that keeps the writes before a failure", async () => {
    const db = createMemoryDatabase({ transaction: false })
    const failed = await failures({
      ...db,
      transaction: async (writes) => {
        const results = []
        for (const write of writes) {
          results.push(
            await ("insert" in write
              ? db.insert(write.insert)
              : "update" in write
                ? db.update(write.update)
                : db.delete(write.delete))
          )
        }
        return results
      }
    })

    expect(failed).toEqual([
      "transaction, when present, applies every write in order or none"
    ])
  })

  it.each([
    ["over the limit", "s".repeat(MAX_SESSION_ID_LENGTH + 1)],
    ["that is empty", ""]
  ])("catches a generated session id %s", async (_, id) => {
    const db = createMemoryDatabase()
    const failed = await failures({
      ...db,
      insert: (input) =>
        db.insert(
          input.table === "sessions"
            ? { ...input, values: { ...input.values, id } }
            : input
        )
    })

    expect(failed).toEqual([
      `sessions.id, when generated, is a string of 1 to ${MAX_SESSION_ID_LENGTH} characters`
    ])
  })

  it("catches an insert that replaces the row holding its id", async () => {
    const db = createMemoryDatabase()
    const failed = await failures({
      ...db,
      insert: async (input) => {
        const { id } = input.values
        if (input.table === "users" && id) {
          await db.delete({ table: "users", where: { id: { eq: id } } })
        }
        return db.insert(input)
      }
    })

    expect(failed).toEqual(["users.id is unique"])
  })

  it("catches a store that throws on an id its column cannot hold", async () => {
    const db = createMemoryDatabase()
    const uuid = /^[0-9a-f-]{36}$/
    const holdable = (where: object) => {
      const id = (where as { id?: { eq?: unknown } }).id?.eq
      if (typeof id === "string" && !uuid.test(id)) {
        throw new Error('invalid input syntax for type uuid: "not-an-id"')
      }
    }
    const failed = await failures(
      defineAuthDatabase({
        ...db,
        select: async (input) => {
          holdable(input.where)
          return db.select(input)
        }
      })
    )

    expect(failed).toEqual([
      "an id the column cannot hold matches nothing, without throwing"
    ])
  })

  it("catches a transaction that throws on an id its column cannot hold", async () => {
    const db = createMemoryDatabase()
    const failed = await failures({
      ...db,
      transaction: async (writes) => {
        if (JSON.stringify(writes).includes("not-an-id"))
          throw new Error('invalid input syntax for type uuid: "not-an-id"')
        return db.transaction?.(writes) ?? []
      }
    })

    expect(failed).toEqual([
      "an id the column cannot hold matches nothing, without throwing"
    ])
  })

  it("passes without a rateLimits table", async () => {
    const db = createMemoryDatabase()
    const refuse = (input: { table: string }) => {
      if (input.table === "rateLimits") throw new Error("no such table")
    }

    expect(
      await failures({
        select: async (input) => {
          refuse(input)
          return db.select(input)
        },
        insert: async (input) => {
          refuse(input)
          return db.insert(input)
        },
        update: async (input) => {
          refuse(input)
          return db.update(input)
        },
        delete: async (input) => {
          refuse(input)
          return db.delete(input)
        }
      })
    ).toEqual([])
  })

  it("catches a rateLimits table without a unique key", async () => {
    const db = createMemoryDatabase()
    const failed: string[] = []
    for (const check of rateLimitDatabaseChecks) {
      await check
        .run(
          broken({
            insert: (input) =>
              input.table === "rateLimits"
                ? db.insert({
                    ...input,
                    values: { ...input.values, key: `${Math.random()}` }
                  } as typeof input)
                : db.insert(input)
          })
        )
        .catch(() => failed.push(check.name))
    }

    expect(failed).toEqual(["rateLimits.key is unique"])
  })

  it("catches a unique displayUsername in place of username, and cleans up", async () => {
    const db = createMemoryDatabase()
    const extra: Record<string, unknown>[] = []
    const failed = await failures({
      ...db,
      insert: async (input) => {
        const values = input.values as Record<string, unknown>
        const first = db
          .rows("users")
          .find((row) => row.username && row.username === values.username)
        if (input.table !== "users" || !first) return db.insert(input)
        if (first.displayUsername === values.displayUsername) {
          throw new Error("duplicate displayUsername")
        }
        const row = { ...values, id: crypto.randomUUID() }
        extra.push(row)
        return row as never
      },
      delete: async (input) => {
        const where = input.where as { username?: { eq: string } }
        const removed = extra.filter(
          (row) => row.username === where.username?.eq
        )
        extra.splice(
          0,
          extra.length,
          ...extra.filter((row) => !removed.includes(row))
        )
        return [...removed, ...(await db.delete(input))] as never
      }
    })

    expect(failed).toEqual(["users.username is unique"])
    expect(extra).toEqual([])
    expect(db.rows("users")).toEqual([])
  })

  it("catches null predicates that never match", async () => {
    const db = createMemoryDatabase()
    const failed = await failures(
      defineAuthDatabase({
        ...db,
        select: (input) =>
          input.table === "users" && input.where.primaryUserId?.eq === null
            ? Promise.resolve([])
            : db.select(input)
      })
    )

    expect(failed).toContain(
      "guest claims atomically match type and unassigned primaryUserId"
    )
  })

  it.each(["email", "phoneNumber", "passkeyWebauthnCredentialId"] as const)(
    "catches a null %s that never matches on a flow",
    async (column) => {
      const db = createMemoryDatabase()
      const failed = await failures(
        defineAuthDatabase({
          ...db,
          update: (input) =>
            input.table === "verifications" && input.where[column]?.eq === null
              ? Promise.resolve([])
              : db.update(input)
        })
      )

      expect(failed).toEqual([
        "a flow sets its address, number or passkey once, matching null"
      ])
    }
  )

  it("catches updates that check conditions before a separate write", async () => {
    const db = createMemoryDatabase()
    const failed = await failures(
      defineAuthDatabase({
        ...db,
        update: async (input) => {
          if (
            input.table !== "users" ||
            input.where.primaryUserId?.eq !== null
          ) {
            return db.update(input)
          }
          const matches = await db.select({
            table: "users",
            where: input.where,
            limit: 100,
            orderBy: { id: "asc" }
          })
          const changed = await Promise.all(
            matches.map((row) =>
              db.update({
                table: "users",
                where: { id: { eq: row.id } },
                values: input.values
              })
            )
          )
          return changed.flat() as never
        }
      })
    )

    expect(failed).toContain(
      "guest claims atomically match type and unassigned primaryUserId"
    )
  })

  it("catches a delete that does not return what it removed", async () => {
    const db = createMemoryDatabase()
    const failed = await failures(
      broken({
        delete: async (input) => {
          await db.delete(input)
          return []
        }
      })
    )

    expect(failed).toContain(
      "delete returns what it removed, and nothing when it matched nothing"
    )
  })

  it("catches a where that matches on any column instead of all of them", async () => {
    const db = createMemoryDatabase()
    const failed = await failures(
      broken({
        select: (input) => {
          const [first] = Object.entries(input.where)
          const where = first ? { [first[0]]: first[1] } : {}
          return db.select({ ...input, where } as typeof input)
        }
      })
    )

    expect(failed).toContain(
      "select matches on every column given, and only on equality"
    )
  })

  it("catches a select that ignores limit", async () => {
    const db = createMemoryDatabase()
    const failed = await failures(
      broken({
        select: (input) => db.select({ ...input, limit: 100 })
      })
    )

    expect(failed).toContain(
      "select honours limit and both directions of orderBy"
    )
  })

  it("catches an update that ignores a range on identities.updatedAt", async () => {
    const db = createMemoryDatabase()
    const failed = await failures(
      defineAuthDatabase({
        ...db,
        update: (input) => {
          const where = Object.fromEntries(
            Object.entries(input.where).filter(([, condition]) =>
              Object.hasOwn(condition, "eq")
            )
          )
          return db.update({ ...input, where } as typeof input)
        }
      })
    )

    expect(failed).toEqual([
      "update honours a range on identities.updatedAt, one millisecond either side"
    ])
  })

  it("catches a delete that ignores a range and removes every match", async () => {
    const db = createMemoryDatabase()
    const failed = await failures(
      broken({
        delete: (input) => {
          const where = Object.fromEntries(
            Object.entries(input.where).filter(([, condition]) =>
              Object.hasOwn(condition, "eq")
            )
          )
          return db.delete({ ...input, where } as typeof input)
        }
      })
    )

    expect(failed).toContain(
      "delete honours a range, removing what has expired and keeping what has not"
    )
  })
})
