import { readFile, realpath, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { pushSQLiteSchema } from "drizzle-kit-stable/api"
import { drizzle } from "drizzle-orm-stable/sqlite-proxy"
import { describe, expect, onTestFinished, test } from "vitest"
import { generateDrizzleSchema, generateSQL } from "../src/schema"
import { openD1 } from "./helpers/d1"
import {
  type DrizzleVersion,
  drizzles,
  generateMigrations,
  importSchema,
  inApp,
  execDrizzleKit
} from "./helpers/migrations"
import {
  changes,
  createD1,
  createOptions,
  createSQLite,
  expectSameRows,
  fillTables,
  getChangedData,
  type MigratedDatabase,
  readRows
} from "./helpers/option_migrations"

// drizzle-kit 0.31 takes a default of `false` or `0` for a missing one. To add such a column to a
// table with rows, `push` proposes to delete them on SQLite and D1. These tests only read its plan.

test.each<[DrizzleVersion, string, string]>([
  ["0.45", "0.31.11", "0.45.4"],
  ["1.0", "1.0.0-rc.6", "1.0.0-rc.6"]
])("Drizzle %s runs drizzle-kit %s with drizzle-orm %s", async (version, kit, orm) => {
  const file = await realpath(drizzles[version].kit)

  const readVersion = async (directory: string) =>
    JSON.parse(await readFile(join(directory, "package.json"), "utf8")).version as string

  expect(await readVersion(dirname(file))).toBe(kit)
  expect(await readVersion(drizzles[version].orm)).toBe(orm)
  expect(await readVersion(dirname(createRequire(file).resolve("drizzle-orm")))).toBe(orm)
})

const flags = ["twoFactor", "passkeyOnly"] as const

const cases = changes.map(({ name, off, on }) => ({
  name,
  added: getChangedData({ name, off, on }, {}).toSorted(),
  addsFlag: flags.some((flag) => on[flag] === true && off[flag] !== true),
  withoutOption: createOptions(off, "sqlite", {}),
  withOption: createOptions(on, "sqlite", {})
}))

type Case = (typeof cases)[number]

async function seed(database: MigratedDatabase, { withoutOption }: Case) {
  await database.run(generateSQL(withoutOption))
  await fillTables(database, "sqlite", [1, 2])
  return await readRows(database, "sqlite")
}

// Drizzle quotes an index differently from our SQL.
const normalizeIndex = (definition: string) =>
  definition
    .toLowerCase()
    .replace(/["`\\]/g, "")
    .replace(/\w+\./g, "")
    .replace(/[\s(),[\]{}]+/g, " ")
    .trim()

async function planPush(database: MigratedDatabase, change: Case) {
  const plan = await pushSQLiteSchema(
    await importSchema("0.45", generateDrizzleSchema(change.withOption)),
    drizzle(async (statement) => ({ rows: await database.query(statement) })) as never
  )

  const statements = plan.statementsToExecute
    .flatMap((statement) => statement.split(";"))
    .map((statement) => statement.trim())

  const additions = statements.flatMap((statement) => {
    const [, table, column] =
      /^(?:CREATE TABLE|ALTER TABLE) `(\w+)`(?: ADD `(\w+)`)?/.exec(statement) ?? []

    return table === undefined ? [] : [column === undefined ? table : `${table}.${column}`]
  })

  expect(additions.toSorted()).toEqual(change.added)

  const indexes = await database.query("SELECT name, sql FROM sqlite_master WHERE type = 'index'")

  // It makes the partial indexes again each time.
  const droppedIndexes = statements.filter((statement, position) => {
    const name = /^DROP INDEX `(\w+)`$/.exec(statement)?.[1]
    const definition = normalizeIndex(String(indexes.find((index) => index.name === name)?.sql))

    return (
      name !== undefined &&
      !statements.slice(position).some((later) => normalizeIndex(later) === definition)
    )
  })

  expect(droppedIndexes).toEqual([])

  return {
    ...plan,
    // Everything that does more than add something.
    others: statements.filter(
      (statement) =>
        !/^(|CREATE TABLE .*|CREATE (UNIQUE )?INDEX .*|DROP INDEX `\w+`|ALTER TABLE \S+ ADD .*)$/s.test(
          statement
        )
    )
  }
}

describe.each(["SQLite", "Cloudflare D1"])("push with drizzle-kit 0.31 on %s", (driver) => {
  async function open(): Promise<MigratedDatabase> {
    if (driver === "SQLite") {
      return createSQLite()
    }

    const { databases, close } = await openD1(1)
    onTestFinished(close)
    return createD1(databases[0]!)
  }

  test.each(cases.filter(({ addsFlag }) => addsFlag))(
    "may propose to delete the users for $name, but a migration keeps them",
    async (change) => {
      const database = await open()
      const before = await seed(database, change)

      const { others, hasDataLoss, warnings } = await planPush(database, change)

      // A later version may have none. Then the warning in the docs can go too.
      if (others.length > 0) {
        expect(new Set(others)).toEqual(new Set(["delete from user"]))
        expect(hasDataLoss).toBe(true)
        expect(warnings.join("\n")).toMatch(/two_factor_enabled|passkey_only/)

        const docs = resolve(import.meta.dirname, "../../../apps/docs/content/docs/database.mdx")
        expect(await readFile(docs, "utf8")).toContain("don't use `drizzle-kit push`")
      }

      expectSameRows(before, await readRows(database, "sqlite"), [])

      const [, turnOn] = await generateMigrations(
        "sqlite",
        [change.withoutOption, change.withOption].map(generateDrizzleSchema),
        "0.45"
      )

      await database.run(turnOn!)
      expectSameRows(before, await readRows(database, "sqlite"), [])
      await database.close()
    }
  )

  test.each(cases.filter(({ addsFlag }) => !addsFlag))(
    "proposes to delete nothing for $name",
    async (change) => {
      const database = await open()
      await seed(database, change)
      expect((await planPush(database, change)).others).toEqual([])
      await database.close()
    }
  )
})

test.concurrent.each(cases)(
  "push with drizzle-kit 1.0 on SQLite proposes to delete nothing for $name",
  async (change) => {
    await inApp("1.0", async (directory) => {
      const database = createSQLite(join(directory, "auth.sqlite"))
      await seed(database, change)
      await database.close()
      await writeFile(join(directory, "auth-schema.ts"), generateDrizzleSchema(change.withOption))

      const output = await execDrizzleKit("1.0", directory, [
        "push",
        "--dialect=sqlite",
        "--schema=./auth-schema.ts",
        "--url=auth.sqlite",
        "--explain",
        "--output=json"
      ])

      const { status, statements, hints } = JSON.parse(output) as {
        status: string
        statements?: {
          type: string
          table?: { name: string }
          column?: { table: string; name: string }
          index?: {
            table: string
            name: string
            columns: unknown[]
            isUnique: boolean
            where: string | null
          }
        }[]
        hints?: unknown[]
      }

      const types = (statements ?? []).map(({ type }) => type)
      expect(["ok", "no_changes"]).toContain(status)
      expect(hints ?? []).toEqual([])

      const planned = (statements ?? []).map(({ type, index }) => ({
        type,
        definition: normalizeIndex(
          JSON.stringify([index?.table, index?.name, index?.columns, index?.isUnique, index?.where])
        )
      }))

      // It makes the partial indexes again each time.
      const droppedIndexes = planned.filter(
        ({ type, definition }, position) =>
          type === "drop_index" &&
          !planned
            .slice(position)
            .some((later) => later.type === "create_index" && later.definition === definition)
      )

      expect(droppedIndexes).toEqual([])

      expect(["add_column", "create_table", "create_index", "drop_index"]).toEqual(
        expect.arrayContaining([...new Set(types)])
      )

      const additions = (statements ?? []).flatMap(({ type, table, column }) =>
        type === "create_table"
          ? [table!.name]
          : type === "add_column"
            ? [`${column!.table}.${column!.name}`]
            : []
      )

      expect(additions.toSorted()).toEqual(change.added)
    })
  }
)
