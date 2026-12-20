import { beforeEach, describe, expect, it } from "vitest"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { required } from "../helpers/required"
import { insertFlow } from "../helpers/rows"

let db: MemoryDatabase

beforeEach(() => {
  db = createMemoryDatabase()
})

const user = async (fields: Record<string, unknown> = {}) => {
  const row = await db.insert({
    table: "users",
    values: {
      emailAddress: null,
      phoneNumber: null,
      name: null,
      image: null,
      primaryUserId: null,
      type: "user",
      createdAt: new Date(),
      updatedAt: new Date(),
      ...fields
    }
  })

  return required(row, "inserted user")
}

const bucket = (key: string) =>
  db.insert({
    table: "rateLimits",
    values: {
      key,
      tokenCount: 4,
      lastRefilledAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date()
    }
  })

const code = (emailAddress: string) => insertFlow(db, { emailAddress })

const read = <T extends "users" | "sessions" | "verifications" | "rateLimits">(
  table: T,
  where: Record<string, unknown> = {},
  limit = 100
) =>
  db.select({
    table,
    where: where as never,
    limit,
    orderBy: { id: "asc" } as never
  })

describe("insert", () => {
  it("returns the stored row and names it when the caller did not", async () => {
    const created = await user({ emailAddress: "ada@example.com" })

    expect(created.id).toEqual(expect.any(String))
    expect(created.emailAddress).toBe("ada@example.com")
    expect(db.users()).toHaveLength(1)
  })

  it("keeps an id the caller supplied, which is what generateId produces", async () => {
    const created = await user({
      id: "user_ada",
      emailAddress: "ada@example.com"
    })

    expect(created.id).toBe("user_ada")
    expect(await read("users", { id: { eq: "user_ada" } })).toHaveLength(1)
  })

  it("refuses a duplicate email, the constraint the contract requires", async () => {
    await user({ emailAddress: "ada@example.com" })

    await expect(user({ emailAddress: "ada@example.com" })).rejects.toThrow(
      /unique constraint/
    )
  })

  it("refuses a duplicate provider identity", async () => {
    const owner = await user({ emailAddress: "ada@example.com" })
    const link = {
      userId: owner.id,
      provider: "github",
      providerUserId: "1",
      label: null,
      createdAt: new Date(),
      updatedAt: new Date()
    }
    await db.insert({ table: "identities", values: link })

    await expect(
      db.insert({ table: "identities", values: link })
    ).rejects.toThrow(/unique constraint/)
  })

  it("refuses an id already in use and keeps the stored row", async () => {
    const ada = await user({ id: "user_ada", emailAddress: "ada@example.com" })

    await expect(
      user({ id: "user_ada", emailAddress: "grace@example.com" })
    ).rejects.toThrow(/unique constraint on users\(id\)/)
    expect(db.users()).toEqual([ada])
  })

  it("lets many rows share a null identifier, because guests have none", async () => {
    await user({ type: "guest" })
    await user({ type: "guest" })

    expect(db.users()).toHaveLength(2)
  })

  it("refuses a second bucket under one key", async () => {
    await bucket("send:ada@example.com")

    await expect(bucket("send:ada@example.com")).rejects.toThrow(/unique/)
    expect(await read("rateLimits")).toHaveLength(1)
  })
})

describe("select", () => {
  beforeEach(async () => {
    await user({ emailAddress: "ada@example.com", name: "Ada", type: "admin" })
    await user({ emailAddress: "grace@example.com", name: "Grace" })
    await user({ emailAddress: "alan@example.com", name: "Alan" })
  })

  it("matches on every column given, and only on equality", async () => {
    expect(
      await read("users", { name: { eq: "Ada" }, type: { eq: "admin" } })
    ).toHaveLength(1)
    expect(
      await read("users", { name: { eq: "Ada" }, type: { eq: "user" } })
    ).toHaveLength(0)
  })

  it("returns every row when the query is empty", async () => {
    expect(await read("users")).toHaveLength(3)
  })

  it("caps the result at the limit", async () => {
    expect(await read("users", {}, 2)).toHaveLength(2)
  })

  it("orders by the named column in both directions", async () => {
    const ascending = await db.select({
      table: "users",
      where: {},
      limit: 10,
      orderBy: { name: "asc" }
    })
    const descending = await db.select({
      table: "users",
      where: {},
      limit: 10,
      orderBy: { name: "desc" }
    })

    expect(ascending.map((row) => row.name)).toEqual(["Ada", "Alan", "Grace"])
    expect(descending.map((row) => row.name)).toEqual(["Grace", "Alan", "Ada"])
  })

  it("orders dates chronologically rather than as strings", async () => {
    const identifier = "ada@example.com"
    const older = new Date("2026-01-01T00:00:00Z")
    const newer = new Date("2026-06-01T00:00:00Z")
    await insertFlow(db, {
      emailAddress: identifier,
      emailCodeHash: "old",
      createdAt: older
    })
    await insertFlow(db, {
      emailAddress: identifier,
      emailCodeHash: "new",
      createdAt: newer
    })

    const [newest] = await db.select({
      table: "verifications",
      where: { emailAddress: { eq: identifier } },
      limit: 1,
      orderBy: { createdAt: "desc" }
    })

    expect(newest?.emailCodeHash).toBe("new")
  })

  it("hands back copies, so a caller cannot edit the table by mutating a row", async () => {
    const [row] = await read("users", {
      emailAddress: { eq: "ada@example.com" }
    })
    if (row) row.name = "mutated"

    const [stored] = await read("users", {
      emailAddress: { eq: "ada@example.com" }
    })
    expect(stored?.name).toBe("Ada")
  })

  it("never matches a null column on a range, as SQL does not", async () => {
    await user({ emailAddress: "nameless@example.com" })

    expect(await read("users", { name: { lt: new Date() } })).toEqual([])
    expect(await read("users", { name: { gt: new Date(-1) } })).toEqual([])
  })
})

describe("update", () => {
  it("applies the given fields to every match and leaves the rest alone", async () => {
    const ada = await user({ emailAddress: "ada@example.com", name: "Ada" })

    await db.update({
      table: "users",
      where: { id: { eq: ada.id } },
      values: { name: "Ada Lovelace" }
    })

    const [stored] = await read("users", { id: { eq: ada.id } })
    expect(stored?.name).toBe("Ada Lovelace")
    expect(stored?.emailAddress).toBe("ada@example.com")
  })

  it("refuses a set with nothing defined in it, as a query builder would", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })

    await expect(
      db.update({
        table: "users",
        where: { id: { eq: ada.id } },
        values: { name: undefined }
      })
    ).rejects.toThrow(/no values to set/)
  })

  it("refuses an update that would duplicate a unique value", async () => {
    await user({ emailAddress: "ada@example.com" })
    const grace = await user({ emailAddress: "grace@example.com" })

    await expect(
      db.update({
        table: "users",
        where: { id: { eq: grace.id } },
        values: { emailAddress: "ada@example.com" }
      })
    ).rejects.toThrow(/unique constraint/)
  })

  it("changes no row when any row it would write breaks a unique constraint", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })
    const grace = await user({ emailAddress: "grace@example.com" })

    await expect(
      db.update({
        table: "users",
        where: { type: { eq: "user" } },
        values: { emailAddress: "linus@example.com" }
      })
    ).rejects.toThrow(/unique constraint/)

    expect(db.users()).toEqual([ada, grace])
  })

  it("refuses to give a row an id already in use", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })
    const grace = await user({ emailAddress: "grace@example.com" })

    await expect(
      db.update({
        table: "users",
        where: { id: { eq: grace.id } },
        values: { id: ada.id, emailAddress: "linus@example.com" }
      })
    ).rejects.toThrow(/unique constraint on users\(id\)/)

    expect(db.users()).toEqual([ada, grace])
  })

  it("moves a row to a new id in place", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })
    const grace = await user({ emailAddress: "grace@example.com" })

    await db.update({
      table: "users",
      where: { id: { eq: ada.id } },
      values: { id: "lovelace" }
    })

    expect(await read("users", { id: { eq: ada.id } })).toEqual([])
    expect(db.users()).toEqual([{ ...ada, id: "lovelace" }, grace])
  })
})

describe("delete", () => {
  it("returns what it removed, which is how core answers 404 rather than 204", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })

    const removed = await db.delete({
      table: "users",
      where: { id: { eq: ada.id } }
    })
    const missed = await db.delete({
      table: "users",
      where: { id: { eq: ada.id } }
    })

    expect(removed.map((row) => row.id)).toEqual([ada.id])
    expect(missed).toEqual([])
    expect(db.users()).toEqual([])
  })

  it("removes every match, not just the first", async () => {
    await code("ada@example.com")
    await code("ada@example.com")
    await code("grace@example.com")

    const removed = await db.delete({
      table: "verifications",
      where: { emailAddress: { eq: "ada@example.com" } }
    })

    expect(removed).toHaveLength(2)
    expect(await read("verifications")).toHaveLength(1)
  })

  it("matches on every column, so an id that belongs to someone else matches nothing", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })
    const grace = await user({ emailAddress: "grace@example.com" })
    const session = await db.insert({
      table: "sessions",
      values: {
        userId: ada.id,
        secretHash: "hash",
        createdAt: new Date(),
        userAgent: null,
        ipAddress: null,
        updatedAt: new Date()
      }
    })

    const stolen = await db.delete({
      table: "sessions",
      where: {
        id: { eq: required(session, "inserted session").id },
        userId: { eq: grace.id }
      }
    })

    expect(stolen).toEqual([])
    expect(await read("sessions")).toHaveLength(1)
  })
})

describe("reset", () => {
  it("empties every table", async () => {
    await user({ emailAddress: "ada@example.com" })
    await bucket("key")

    db.reset()

    expect(db.users()).toEqual([])
    expect(await read("rateLimits")).toEqual([])
  })
})

describe("transaction", () => {
  const person = (emailAddress: string, id?: string) => ({
    ...(id ? { id } : {}),
    emailAddress,
    phoneNumber: null,
    name: null,
    image: null,
    primaryUserId: null,
    type: "user" as const,
    createdAt: new Date(),
    updatedAt: new Date()
  })
  const transaction = () => required(db.transaction, "transaction")

  it("resolves to each write's result, in order", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })

    const results = await transaction()([
      { insert: { table: "users", values: person("grace@example.com", "g") } },
      {
        update: {
          table: "users",
          where: { id: { eq: ada.id } },
          values: { name: "Ada" }
        }
      },
      { delete: { table: "users", where: { id: { eq: "nobody" } } } }
    ])

    expect(results).toEqual([
      expect.objectContaining({ id: "g" }),
      [expect.objectContaining({ id: ada.id, name: "Ada" })],
      []
    ])
  })

  it("throws on a unique violation and applies none of its writes", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })
    const linus = await user({ emailAddress: "linus@example.com" })

    await expect(
      transaction()([
        {
          update: {
            table: "users",
            where: { id: { eq: ada.id } },
            values: { name: "Ada" }
          }
        },
        { delete: { table: "users", where: { id: { eq: linus.id } } } },
        { insert: { table: "users", values: person("grace@example.com") } },
        { insert: { table: "users", values: person("ada@example.com") } }
      ])
    ).rejects.toThrow(/unique/)

    expect(db.users()).toEqual([ada, linus])
  })

  it("keeps what another request wrote meanwhile", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })
    const commit = transaction()
    db.transaction = async (writes) => {
      await user({ emailAddress: "linus@example.com" })
      return commit(writes)
    }

    await expect(
      transaction()([
        {
          update: {
            table: "users",
            where: { id: { eq: ada.id } },
            values: { name: "Ada" }
          }
        },
        { insert: { table: "users", values: person("linus@example.com") } }
      ])
    ).rejects.toThrow(/unique/)

    expect(db.users().map((row) => [row.emailAddress, row.name])).toEqual([
      ["ada@example.com", null],
      ["linus@example.com", null]
    ])
  })

  it("refuses an id already in use and keeps every stored row", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })
    const linus = await user({ emailAddress: "linus@example.com" })

    await expect(
      transaction()([
        {
          insert: {
            table: "users",
            values: person("grace@example.com", ada.id)
          }
        },
        { insert: { table: "users", values: person("linus@example.com") } }
      ])
    ).rejects.toThrow(/unique/)

    expect(db.users()).toEqual([ada, linus])
  })

  it("hides its writes until it commits, and keeps a concurrent update to the same row", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })

    const pending = transaction()([
      {
        update: {
          table: "users",
          where: { id: { eq: ada.id } },
          values: { name: "Ada" }
        }
      },
      { insert: { table: "users", values: person("ada@example.com") } }
    ])
    const [seen] = await read("users", { id: { eq: ada.id } })
    await db.update({
      table: "users",
      where: { id: { eq: ada.id } },
      values: { name: "Grace" }
    })

    await expect(pending).rejects.toThrow(/unique/)
    expect(seen?.name).toBeNull()
    expect(db.users().map((row) => row.name)).toEqual(["Grace"])
  })

  it("keeps a concurrent delete of a row it updated", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })
    const linus = await user({ emailAddress: "linus@example.com" })

    const pending = transaction()([
      {
        update: {
          table: "users",
          where: { id: { eq: ada.id } },
          values: { name: "Ada" }
        }
      },
      { insert: { table: "users", values: person("linus@example.com") } }
    ])
    await db.delete({ table: "users", where: { id: { eq: ada.id } } })

    await expect(pending).rejects.toThrow(/unique/)
    expect(db.users()).toEqual([linus])
  })

  it("refuses an update that gives a row an id already in use", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })
    const grace = await user({ emailAddress: "grace@example.com" })

    await expect(
      transaction()([
        {
          update: {
            table: "users",
            where: { id: { eq: grace.id } },
            values: { id: ada.id }
          }
        }
      ])
    ).rejects.toThrow(/unique constraint on users\(id\)/)

    expect(db.users()).toEqual([ada, grace])
  })

  it("keeps a concurrent update that reuses one of its inputs", async () => {
    const ada = await user({ emailAddress: "ada@example.com" })
    const rename = {
      table: "users",
      where: { id: { eq: ada.id } },
      values: { name: "Ada" }
    } as const

    const pending = transaction()([
      { update: rename },
      { insert: { table: "users", values: person("ada@example.com") } }
    ])
    await db.update(rename)

    await expect(pending).rejects.toThrow(/unique/)
    expect(db.users().map((row) => row.name)).toEqual(["Ada"])
  })

  it.each([
    [
      "a shallow copy",
      (write: (input: never) => Promise<unknown>) => (input: object) =>
        write({ ...input } as never)
    ],
    [
      "its destructured fields",
      (write: (input: never) => Promise<unknown>) =>
        ({ table, where, values }: Record<string, unknown>) =>
          write({ table, where, values } as never)
    ]
  ])("applies nothing behind wrappers forwarding %s", async (_, forward) => {
    const ada = await user({ emailAddress: "ada@example.com" })
    db.insert = forward(db.insert.bind(db)) as never
    db.update = forward(db.update.bind(db)) as never
    db.delete = forward(db.delete.bind(db)) as never

    await expect(
      transaction()([
        {
          update: {
            table: "users",
            where: { id: { eq: ada.id } },
            values: { name: "Ada" }
          }
        },
        { insert: { table: "users", values: person("ada@example.com") } }
      ])
    ).rejects.toThrow(/unique/)

    expect(db.users()).toEqual([ada])
  })

  it("is left out on request", () => {
    expect(createMemoryDatabase({ transaction: false }).transaction).toBe(
      undefined
    )
  })
})
