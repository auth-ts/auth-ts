import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { PGlite } from "@electric-sql/pglite"
import { expect, test } from "vitest"
import type { Dialect } from "../src/database_names"
import { generateDrizzleSchema, generateSQL, type SchemaOptions } from "../src/schema"
import { generateMigrations } from "./helpers/migrations"

const databaseGuide = join(import.meta.dirname, "../../../apps/docs/content/docs/database.mdx")

// What people copy from the guide, for tables from before picture and updated_at.
async function readGuide() {
  const [, section] = (await readFile(databaseGuide, "utf8")).split(
    "## Move from `image` to `picture`"
  )

  const [addition, replacement, correction] = [...section!.matchAll(/```sql\n([^`]*)```/g)].map(
    ([, sql]) => sql!
  )

  return { addition: addition!, replacement: replacement!, correction: correction! }
}

function createOptions(dialect: Dialect, hasEveryUniqueColumn = true): SchemaOptions {
  return {
    dialect,
    authMethods: { password: true, passkey: true, signinCode: false, oauth: false },
    passkeyOnly: false,
    twoFactor: hasEveryUniqueColumn,
    twoFactorTOTP: hasEveryUniqueColumn,
    emailAddress: true,
    phoneNumber: hasEveryUniqueColumn,
    username: hasEveryUniqueColumn,
    ipCountry: false,
    rateLimitsInDatabase: false
  }
}

// The tables from before, when a unique column had no index of its own. drizzle-kit asks about a
// rename and can't be answered here, so image has its new name already.
function generateOldSchema(options: SchemaOptions): string {
  const schema = generateDrizzleSchema(options)
    .replace(/ {2}updatedAt: .*default\(0\)\n/, "")
    .split("export const ")
    .map((table) =>
      [...table.matchAll(/ {2}uniqueIndex\(.*table\.(\w+)\),?\n?/g)].reduce(
        (result, [index, column]) =>
          result
            .replace(index, "")
            .replace(new RegExp(`(  ${column}: .*?)(,?)$`, "m"), "$1.unique()$2"),
        table
      )
    )
    .join("export const ")

  expect(schema.match(/\.unique\(\)/g)).toHaveLength(options.username ? 6 : 2)
  expect(schema).not.toMatch(/uniqueIndex\("/)
  return schema
}

const rename = 'ALTER TABLE "user" RENAME COLUMN image TO picture;'
const undoRename = 'ALTER TABLE "user" RENAME COLUMN picture TO image;'

const rows = `INSERT INTO "user" (id, name, image, created_at) VALUES ('a', 'Ada', '/a.png', 100), ('b', NULL, NULL, 200);
INSERT INTO "session" (id, user_id, secret_hash, created_at, updated_at, expires_at) VALUES ('s', 'a', 'secret', 100, 100, 100);`

const users = [
  { id: "a", name: "Ada", picture: "/a.png", created_at: 100, updated_at: 100 },
  { id: "b", name: null, picture: null, created_at: 200, updated_at: 200 }
]

const query = 'SELECT id, name, picture, created_at, updated_at FROM "user" ORDER BY id'

test.each([
  ["every unique column", true],
  ["only some of them", false]
])("the guide keeps pictures, dates and sessions on SQLite with %s", async (_, hasAll) => {
  const options = createOptions("sqlite", hasAll)
  const [oldTables] = await generateMigrations("sqlite", [generateOldSchema(options)])
  const database = new DatabaseSync(":memory:")
  database.exec(oldTables! + undoRename)
  database.exec(rows.replace("'secret'", "X'00'"))
  const { replacement, correction } = await readGuide()
  const newTables = generateSQL(options)

  // Without the indexes they don't have, as the guide says.
  const migration = replacement
    .split("\n")
    .filter((line) => {
      const [, index] = /CREATE UNIQUE INDEX (\w+)/.exec(line) ?? []
      return index === undefined || newTables.includes(index)
    })
    .join("\n")

  // The migrator prepares every statement, so an empty one after the last breakpoint fails.
  for (const statement of migration.split("--> statement-breakpoint")) {
    database.prepare(statement).run()
  }

  expect(database.prepare(query).all()).toEqual(users)

  // The old version can finish a sign-up until the new one runs.
  database.exec("INSERT INTO user (id, created_at) VALUES ('c', 300)")
  database.exec(correction)

  expect(database.prepare("SELECT id, updated_at FROM user ORDER BY id").all()).toEqual([
    { id: "a", updated_at: 100 },
    { id: "b", updated_at: 200 },
    { id: "c", updated_at: 300 }
  ])

  expect(database.prepare('SELECT id FROM "session"').all()).toHaveLength(1)

  // A new table has these indexes too.
  const indexes = "SELECT name FROM sqlite_master WHERE name LIKE '%_index' ORDER BY name"
  const newDatabase = new DatabaseSync(":memory:")
  newDatabase.exec(newTables)
  expect(database.prepare(indexes).all()).toEqual(newDatabase.prepare(indexes).all())
  newDatabase.close()

  expect(() => database.exec('UPDATE "user" SET updated_at = NULL')).toThrow(
    "NOT NULL constraint failed"
  )

  database.close()
})

test("the guide keeps pictures, dates and sessions on Postgres", async () => {
  const [oldTables, migration] = await generateMigrations("postgresql", [
    generateOldSchema(createOptions("postgresql")),
    generateDrizzleSchema(createOptions("postgresql"))
  ])

  const database = new PGlite()
  await database.exec(oldTables! + undoRename)
  await database.exec(rows)
  const { addition } = await readGuide()

  // drizzle-kit applies a migration in one transaction, and can only run one statement at a time.
  await database.transaction(async (transaction) => {
    await transaction.query(rename)

    for (const statement of (migration! + addition).split("--> statement-breakpoint")) {
      await transaction.query(statement)
    }
  })

  expect((await database.query(query)).rows).toEqual(users)
  expect((await database.query('SELECT id FROM "session"')).rows).toHaveLength(1)

  await expect(database.exec('UPDATE "user" SET updated_at = NULL')).rejects.toThrow(
    "violates not-null constraint"
  )

  // The same indexes as a new table.
  const indexes = `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`
  const newDatabase = new PGlite()
  await newDatabase.exec(generateSQL(createOptions("postgresql")))
  expect((await database.query(indexes)).rows).toEqual((await newDatabase.query(indexes)).rows)
  await newDatabase.close()
  await database.close()
})
