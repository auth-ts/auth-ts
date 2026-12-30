import { expect, test } from "vitest"
import {
  type DatabaseAdapter,
  DatabaseConstraintError,
  type InsertStep,
  parent,
  type Step,
  type TableName,
  type Values
} from "../../src/database_adapter"
import { toCamelCase } from "../../src/database_names"
import type { IdColumns, IdTable } from "../../src/ids"
import { tables } from "../../src/schema"
import type { TestDatabase } from "./databases"
import { nameIds } from "./named_ids"

const references = tables.flatMap(({ name, columns }) =>
  columns.flatMap(({ name: column, references: target, notNull = false }) =>
    target === undefined
      ? []
      : [{ table: name, field: toCamelCase(column), target: target as TableName, notNull }]
  )
)

const createUser = (id: string, values: Values<"user"> = {}): InsertStep<"user"> => ({
  insert: "user",
  values: { id, createdAt: new Date(1), updatedAt: new Date(1), ...values }
})

// Only has the values a record needs. Whatever it refers to has the ID in `owner`.
function createRecord(name: string, id: string, owner: string, values: object = {}): Step {
  const { columns } = tables.find((table) => table.name === name)!

  const required = columns
    .filter((column) => column.notNull && column.default === undefined)
    .map(({ name: column, type, references: target }) => [
      toCamelCase(column),
      target !== undefined
        ? owner
        : type === "TEXT"
          ? id
          : type === "BLOB"
            ? new TextEncoder().encode(id)
            : type === "TIME"
              ? new Date(1)
              : 1
    ])

  return {
    insert: toCamelCase(name),
    values: { ...Object.fromEntries(required), ...values }
  } as Step
}

const createSession = (id: string, owner: string) =>
  createRecord("session", id, owner) as InsertStep<"session">

/**
 * For a database that checks references itself, or an adapter that does it. The library also works
 * without: its own flows delete everything that belongs to a user.
 */
export function testReferences(open: () => Promise<TestDatabase>): void {
  async function use(
    run: (database: DatabaseAdapter, ids: IdColumns) => Promise<void>
  ): Promise<void> {
    const { database, ids, acceptOwnIds, close } = await open()

    try {
      await acceptOwnIds()
      await run(nameIds(database, ids.user.storage), ids)
    } finally {
      await close()
    }
  }

  test("a value that is left out has its default", () =>
    use(async (database) => {
      await database.transaction([createUser("a"), createSession("a", "a")])

      for (const { name, columns } of tables) {
        const table = toCamelCase(name) as TableName
        const key = table === "rateLimit" ? "key" : "id"
        await database.transaction([createRecord(name, "x", "a")])

        // The default tables don't have the handle.
        const optional = columns.filter(
          (column) =>
            (!column.notNull || column.default !== undefined) &&
            column.name !== "webauthn_user_handle"
        )

        const record = await database.findOne(table, {
          where: { [key]: "x" },
          select: optional.map((column) => toCamelCase(column.name)) as never[]
        })

        expect(record, name).toEqual(
          Object.fromEntries(
            optional.map((column) => [toCamelCase(column.name), column.default ?? null])
          )
        )
      }
    }))

  test("a required value can't be missing", () =>
    use(async (database, ids) => {
      await database.transaction([createUser("a"), createSession("a", "a")])

      for (const { name, columns } of tables) {
        const table = toCamelCase(name) as TableName
        const key = table === "rateLimit" ? "key" : "id"
        const where = { [key]: "x" } as object
        const count = await database.count(table, { where: {} })

        for (const column of columns.filter(({ notNull }) => notNull)) {
          const field = toCamelCase(column.name)
          const message = `${name}.${field}`

          // The database makes it, so only this one can be left out.
          if (column.primaryKey === true && ids[table as IdTable]?.generate === null) {
            const { id: _, ...values } = (createRecord(name, "x", "a") as InsertStep<IdTable>)
              .values

            await database.transaction([{ insert: table, values } as Step])
            const made = { id: { not: "a" } } as object
            expect(await database.delete(table, { where: made }), message).toBe(1)
            continue
          }

          const empty = createRecord(name, "x", "a", { [field]: null })
          await expect(database.transaction([empty]), message).rejects.toThrow()

          // The user has no name or password. Postgres refuses a value of another type anyway.
          if (column.type === "TEXT" || column.type === "BLOB") {
            const value = parent(column.type === "TEXT" ? "name" : "passwordHash")

            const copied = {
              ...createRecord(name, "x", "a", { [field]: value }),
              from: { table: "user", where: { id: "a" } }
            } as Step

            await expect(database.transaction([copied]), message).rejects.toThrow()
          }

          if (column.default === undefined) {
            const { values, ...step } = createRecord(name, "x", "a") as InsertStep<TableName>
            const others = Object.entries(values).filter(([other]) => other !== field)
            const missing = { ...step, values: Object.fromEntries(others) } as Step
            await expect(database.transaction([missing]), message).rejects.toThrow()
          }

          expect(await database.count(table, { where: {} }), message).toBe(count)
          await database.transaction([createRecord(name, "x", "a")])
          const update = database.update(table, { where, set: { [field]: null } as object })
          await expect(update, message).rejects.toThrow()
          expect(await database.delete(table, { where }), message).toBe(1)
        }
      }
    }))

  test.each(references)("$table: $field refers to a $target", ({ table, field, target, notNull }) =>
    use(async (database) => {
      const name = toCamelCase(table) as TableName
      const count = () => database.count(name, { where: { id: { in: ["x", "y"] } } as object })

      await database.transaction([
        createUser("a"),
        createUser("b"),
        createSession("a", "a"),
        createSession("b", "b")
      ])

      await expect(
        database.transaction([createUser("c"), createRecord(table, "x", "a", { [field]: "none" })])
      ).rejects.toThrow(DatabaseConstraintError)

      expect(await database.count("user", { where: {} })).toBe(2)

      // The user has no name.
      const empty = database.transaction([
        {
          ...createRecord(table, "x", "a", { [field]: parent("name") }),
          from: { table: "user", where: { id: "a" } },
          result: "count"
        } as Step
      ])

      if (notNull) {
        await expect(empty).rejects.toThrow()
        expect(await count()).toBe(0)
      } else {
        expect(await empty).toEqual([1])
        await database.delete(name, { where: { id: "x" } as object })
      }

      await database.transaction([
        createRecord(table, "x", "a", { [field]: "a" }),
        createRecord(table, "y", "b", { [field]: "b" })
      ])

      await expect(
        database.update(name, { where: { id: "x" } as object, set: { [field]: "none" } })
      ).rejects.toThrow(DatabaseConstraintError)

      // What it deletes with it isn't counted.
      expect(await database.delete(target, { where: { id: "a" } as object })).toBe(1)

      expect(await database.findMany(name, { where: {}, select: ["id"] as never })).toContainEqual({
        id: "y"
      })

      expect(await count()).toBe(1)
    })
  )

  test("deleting a user also deletes what refers to its sessions", () =>
    use(async (database) => {
      await database.transaction([
        createUser("a"),
        createSession("a", "a"),
        createRecord("verification", "x", "a", { sessionId: "a" })
      ])

      expect(await database.delete("user", { where: { id: "a" } })).toBe(1)
      expect(await database.count("session", { where: {} })).toBe(0)
      expect(await database.count("verification", { where: {} })).toBe(0)
    }))

  test("a conflict only checks what is saved", () =>
    use(async (database) => {
      await database.transaction([createUser("a"), createUser("b"), createSession("1", "a")])

      const insert = (userId: string, onConflict: InsertStep<"session">["onConflict"]) =>
        database.insert("session", { values: createSession("1", userId).values, onConflict })

      const getUserId = async () =>
        (await database.findOne("session", { where: { id: "1" }, select: ["userId"] }))!.userId

      expect(await insert("none", [])).toBe(0)
      expect(await insert("none", [{ set: { expiresAt: new Date(2) } }])).toBe(1)

      const branches = [
        { where: { expiresAt: new Date(1) }, set: { userId: "none" } },
        { where: { expiresAt: new Date(2) }, set: { userId: "b" } },
        { set: { userId: "none" } }
      ]

      expect(await insert("a", branches)).toBe(1)
      expect(await getUserId()).toBe("b")

      const { values } = createSession("1", "a")

      await expect(
        database.transaction([
          createUser("c"),
          { insert: "session", values, onConflict: [{ set: { userId: "none" } }] }
        ])
      ).rejects.toThrow(DatabaseConstraintError)

      expect(await getUserId()).toBe("b")
      expect(await database.count("user", { where: {} })).toBe(2)
      await database.delete("session", { where: {} })
      await expect(insert("none", [])).rejects.toThrow(DatabaseConstraintError)
      expect(await database.count("session", { where: {} })).toBe(0)
    }))

  test("a conflict checks every reference it changes", () =>
    use(async (database) => {
      const { values } = createRecord("verification", "x", "a", {
        userId: "a",
        sessionId: "a"
      }) as InsertStep<"verification">

      await database.transaction([
        createUser("a"),
        createSession("a", "a"),
        { insert: "verification", values }
      ])

      for (const set of [{ userId: "none" }, { sessionId: "none" }]) {
        await expect(
          database.insert("verification", { values, onConflict: [{ set }] })
        ).rejects.toThrow(DatabaseConstraintError)
      }

      expect(
        await database.findOne("verification", {
          where: { id: "x" },
          select: ["userId", "sessionId"]
        })
      ).toEqual({ userId: "a", sessionId: "a" })
    }))
}
