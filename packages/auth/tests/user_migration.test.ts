import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { PGlite } from "@electric-sql/pglite"
import { expect, test } from "vitest"
import type { Dialect } from "../src/database_names"
import { generateSQL } from "../src/schema"

const databaseGuide = join(import.meta.dirname, "../../../apps/docs/content/docs/database.mdx")

// The statements people copy from the guide, for tables from before picture and updated_at.
async function readMigration(dialect: Dialect): Promise<string[]> {
  const [, section] = (await readFile(databaseGuide, "utf8")).split(
    "## Move from `image` to `picture`"
  )

  const [sqlite, postgresql] = [...section!.matchAll(/```sql\n([^`]*)```/g)].map(([, sql]) => sql!)
  return (dialect === "sqlite" ? sqlite! : postgresql!).split("--> statement-breakpoint")
}

function generateOldSQL(dialect: Dialect): string {
  const sql = generateSQL({
    dialect,
    authMethods: { password: true, passkey: false, signinCode: false, oauth: false },
    passkeyOnly: false,
    twoFactor: false,
    twoFactorTOTP: false,
    emailAddress: true,
    phoneNumber: false,
    username: false,
    ipCountry: false,
    rateLimitsInDatabase: false
  })

  const [user, ...rest] = sql.split(";")
  const oldUser = user!.replace("picture", "image").replace(/,\n *"?updated_at"? .*/, "")
  expect(oldUser).toMatch(/image/)
  expect(oldUser).not.toMatch(/picture|updated_at/)
  return [oldUser, ...rest].join(";")
}

const rows = `INSERT INTO "user" (id, name, image, created_at) VALUES ('a', 'Ada', '/a.png', 100), ('b', NULL, NULL, 200);
INSERT INTO "session" (id, user_id, secret_hash, created_at, updated_at, expires_at) VALUES ('s', 'a', 'secret', 100, 100, 100);`

const users = [
  { id: "a", name: "Ada", picture: "/a.png", created_at: 100, updated_at: 100 },
  { id: "b", name: null, picture: null, created_at: 200, updated_at: 200 }
]

const query = 'SELECT id, name, picture, created_at, updated_at FROM "user" ORDER BY id'

test("the guide keeps pictures, dates and sessions on SQLite", async () => {
  const database = new DatabaseSync(":memory:")
  database.exec(generateOldSQL("sqlite"))
  database.exec(rows.replace("'secret'", "X'00'"))

  for (const statement of await readMigration("sqlite")) {
    database.exec(statement)
  }

  expect(database.prepare(query).all()).toEqual(users)
  expect(database.prepare('SELECT id FROM "session"').all()).toHaveLength(1)

  expect(() => database.exec('UPDATE "user" SET updated_at = NULL')).toThrow(
    "NOT NULL constraint failed"
  )

  database.close()
})

test("the guide keeps pictures, dates and sessions on Postgres", async () => {
  const database = new PGlite()
  await database.exec(generateOldSQL("postgresql"))
  await database.exec(rows)
  const statements = await readMigration("postgresql")

  // drizzle-kit applies a migration in one transaction.
  await database.transaction(async (transaction) => {
    for (const statement of statements) {
      await transaction.exec(statement)
    }
  })

  expect((await database.query(query)).rows).toEqual(users)
  expect((await database.query('SELECT id FROM "session"')).rows).toHaveLength(1)

  await expect(database.exec('UPDATE "user" SET updated_at = NULL')).rejects.toThrow(
    "violates not-null constraint"
  )

  await database.close()
})
