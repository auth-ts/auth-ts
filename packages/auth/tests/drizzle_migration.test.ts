import { execFile } from "node:child_process"
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { promisify } from "node:util"
import { expect, test } from "vitest"
import { type AuthDatabaseNames, renameColumn, renameTable } from "../src/database_names"
import { generateDrizzleSchema, generateSQL, type SchemaOptions } from "../src/schema"

const exampleDirectory = resolve(import.meta.dirname, "../../../examples/tanstack-start-d1")

function createOptions(names: AuthDatabaseNames): SchemaOptions {
  return {
    dialect: "sqlite",
    ...names,
    authMethods: { password: true, passkey: true, signinCode: true, oauth: true },
    passkeyOnly: true,
    twoFactor: true,
    twoFactorTOTP: true,
    emailAddress: true,
    phoneNumber: true,
    username: true,
    ipCountry: true,
    rateLimitsInDatabase: true
  }
}

async function readMigration(directory: string): Promise<string> {
  const migrations = (await readdir(directory, { withFileTypes: true })).filter((entry) =>
    entry.isDirectory()
  )

  expect(migrations).toHaveLength(1)
  return await readFile(join(directory, migrations[0]!.name, "migration.sql"), "utf8")
}

// Runs the drizzle-kit of the example, so this is what an app gets.
async function generateMigration(schema: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "auth-ts-"))

  try {
    await symlink(join(exampleDirectory, "node_modules"), join(directory, "node_modules"), "dir")
    await writeFile(join(directory, "auth-schema.ts"), schema)

    await promisify(execFile)(
      process.execPath,
      [
        join(exampleDirectory, "node_modules/drizzle-kit/bin.js"),
        "generate",
        "--dialect=sqlite",
        "--schema=./auth-schema.ts",
        "--out=./migrations"
      ],
      { cwd: directory }
    )

    return await readMigration(join(directory, "migrations"))
  } finally {
    await rm(directory, { recursive: true })
  }
}

function describeTables(client: DatabaseSync) {
  const all = (statement: string, ...params: string[]) =>
    client
      .prepare(statement)
      .all(...params)
      .map((row) => ({ ...row }))

  const tables = all(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  ).map(({ name }) => String(name))

  return tables.map((name) => ({
    name,
    columns: all(
      'SELECT name, upper(type) AS type, "notnull", dflt_value, pk FROM pragma_table_info(?)',
      name
    ),
    foreignKeys: all(
      'SELECT "table", "from", "to", on_delete FROM pragma_foreign_key_list(?) ORDER BY "from"',
      name
    ),
    // Unique columns have indexes without a name of their own.
    indexes: all(
      `SELECT CASE origin WHEN 'c' THEN list.name ELSE origin END AS name, "unique", partial, group_concat(info.name) AS columns
FROM pragma_index_list(?) AS list, pragma_index_info(list.name) AS info GROUP BY list.name ORDER BY 1, 4`,
      name
    )
  }))
}

function expectTablesOfSQL(migration: string, names: AuthDatabaseNames): void {
  const migrated = new DatabaseSync(":memory:")
  migrated.exec(migration)
  const expected = new DatabaseSync(":memory:")
  expected.exec(generateSQL(createOptions(names)))
  const tables = describeTables(migrated)
  expect(tables).toHaveLength(8)
  expect(tables).toEqual(describeTables(expected))

  for (const { name, columns } of tables) {
    const primaryKey = columns.find(({ pk }) => pk === 1)!.name

    // Everything else that is required has a value, so only the primary key is missing.
    const required = columns.filter(({ notnull, pk }) => notnull === 1 && pk === 0)
    const columnNames = required.map((column) => `"${String(column.name)}"`).join(", ")
    const values = required.map(({ type }) => (type === "BLOB" ? "X'00'" : "1")).join(", ")
    migrated.exec("PRAGMA foreign_keys = off")

    expect(
      () => migrated.exec(`INSERT INTO "${name}" (${columnNames}) VALUES (${values})`),
      name
    ).toThrow(`NOT NULL constraint failed: ${name}.${String(primaryKey)}`)
  }

  const user = renameTable("user", names)

  const [createdAt, updatedAt] = ["created_at", "updated_at"].map((name) =>
    renameColumn(name, names)
  )

  const insert = migrated.prepare(
    `INSERT INTO "${user}" (id, "${createdAt}", "${updatedAt}") VALUES (?, 0, 0)`
  )

  insert.run("a")
  expect(() => insert.run("a")).toThrow(`UNIQUE constraint failed: ${user}.id`)
  migrated.close()
  expected.close()
}

test.concurrent.each([
  { plural: false, camelCase: false },
  { plural: false, camelCase: true },
  { plural: true, camelCase: false },
  { plural: true, camelCase: true }
])("drizzle-kit creates the tables of the SQL (%j)", async (names) => {
  expectTablesOfSQL(await generateMigration(generateDrizzleSchema(createOptions(names))), names)
})

test("the D1 example creates the tables of the SQL", async () => {
  expectTablesOfSQL(await readMigration(join(exampleDirectory, "migrations")), {
    plural: true,
    camelCase: true
  })
})
