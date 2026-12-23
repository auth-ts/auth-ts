import { openAsBlob } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { PGlite } from "@electric-sql/pglite"
import { describe, expect, inject, test } from "vitest"
import type { AuthDatabaseNames, Dialect } from "../src/database_names"
import { generateDrizzleSchema, generateSQL, type SchemaOptions } from "../src/schema"
import { generateMigrations } from "./helpers/migrations"

const everything = {
  emailAddress: true,
  phoneNumber: true,
  username: true,
  password: true,
  passkey: true,
  signinCode: true,
  oauth: true,
  passkeyOnly: true,
  twoFactor: true,
  twoFactorTOTP: true,
  ipCountry: true,
  rateLimitsInDatabase: true
}

type Option = keyof typeof everything
type Options = Partial<Record<Option, boolean>>

// What each option needs, so it's turned off along with it.
const requirements: Partial<Record<Option, Option[]>> = {
  passkeyOnly: ["passkey"],
  twoFactor: ["password"],
  twoFactorTOTP: ["password", "twoFactor"]
}

function createOptions(options: Options, dialect: Dialect, names: AuthDatabaseNames) {
  const { password, passkey, signinCode, oauth, ...others } = Object.fromEntries(
    Object.keys(everything).map((option) => [option, options[option as Option] === true])
  ) as Record<Option, boolean>

  return {
    dialect,
    ...names,
    authMethods: { password, passkey, signinCode, oauth },
    ...others
  } satisfies SchemaOptions
}

function getEverythingWithout(option: Option): Options {
  const removed = Object.keys(everything).filter(
    (name) => name === option || requirements[name as Option]?.includes(option)
  )

  // A provider keeps the email addresses.
  if (option === "emailAddress") {
    removed.push("oauth")
  }

  return { ...everything, ...Object.fromEntries(removed.map((name) => [name, false])) }
}

function getAlmostNothingWithout(option: Option): Options {
  return {
    ...(option === "phoneNumber" ? { emailAddress: true } : { phoneNumber: true }),
    ...(option === "signinCode" ? { password: true } : { signinCode: true }),
    ...Object.fromEntries((requirements[option] ?? []).map((name) => [name, true]))
  }
}

const changes = (Object.keys(everything) as Option[]).flatMap((option) => [
  { name: `${option} next to everything`, off: getEverythingWithout(option), on: everything },
  {
    name: `${option} next to almost nothing`,
    off: getAlmostNothingWithout(option),
    on: { ...getAlmostNothingWithout(option), [option]: true }
  }
])

changes.push({
  name: "everything at once",
  off: { emailAddress: true, password: true },
  on: everything
})

interface MigratedDatabase {
  run(statements: string): Promise<unknown>
  query(statement: string): Promise<Record<string, unknown>[]>
  close(): Promise<void>
}

function createSQLite(): MigratedDatabase {
  // D1 always enforces foreign keys, and so does node:sqlite.
  const client = new DatabaseSync(":memory:")

  return {
    run: async (statements) => client.exec(statements),
    query: async (statement) =>
      client
        .prepare(statement)
        .all()
        .map((row) => ({ ...row })),
    close: async () => client.close()
  }
}

async function createPostgres(): Promise<MigratedDatabase> {
  const client = new PGlite({ loadDataDir: await openAsBlob(inject("emptyPostgresFile")) })

  return {
    run: (statements) => client.exec(statements),
    query: async (statement) => (await client.query<Record<string, unknown>>(statement)).rows,
    close: () => client.close()
  }
}

const databases = {
  sqlite: {
    create: async () => createSQLite(),
    columns: `SELECT tables.name AS "table", columns.name AS "column", upper(columns.type) AS type, columns."notnull" AS required, columns.dflt_value AS "default"
FROM sqlite_master AS tables, pragma_table_info(tables.name) AS columns
WHERE tables.type = 'table' AND tables.name NOT LIKE 'sqlite_%' ORDER BY 1, 2`,
    // Unique columns have indexes without a name of their own.
    indexes: `SELECT tables.name AS "table", CASE list.origin WHEN 'c' THEN list.name ELSE list.origin END AS name, list."unique", list.partial, group_concat(info.name) AS columns
FROM sqlite_master AS tables, pragma_index_list(tables.name) AS list, pragma_index_info(list.name) AS info
WHERE tables.type = 'table' GROUP BY tables.name, list.name ORDER BY 1, 2, 5`,
    foreignKeys: `SELECT tables.name AS "table", keys."from" AS "column", keys."table" AS "references", keys.on_delete AS "delete"
FROM sqlite_master AS tables, pragma_foreign_key_list(tables.name) AS keys ORDER BY 1, 2`
  },
  postgresql: {
    create: createPostgres,
    columns: `SELECT table_name AS "table", column_name AS "column", upper(data_type) AS type, is_nullable AS required, column_default AS "default"
FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2`,
    indexes: `SELECT tablename AS name, regexp_replace(indexdef, 'INDEX \\S+ ', 'INDEX ') AS definition FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2`,
    foreignKeys: `SELECT conrelid::regclass::text AS "table", pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE contype = 'f' ORDER BY 1, 2`
  }
}

type Rows = Map<string, Record<string, unknown>[]>

async function readRows(database: MigratedDatabase, dialect: Dialect): Promise<Rows> {
  const columns = await database.query(databases[dialect].columns)
  const rows: Rows = new Map()

  for (const table of new Set(columns.map(({ table }) => String(table)))) {
    rows.set(table, await database.query(`SELECT * FROM "${table}" ORDER BY 1`))
  }

  return rows
}

// A row for each number in every table, with a value in every column.
async function fillTables(
  database: MigratedDatabase,
  dialect: Dialect,
  numbers: number[]
): Promise<void> {
  const columns = await database.query(databases[dialect].columns)
  const tables = [...new Set(columns.map(({ table }) => String(table)))]
  const order = (table: string) => ["user", "session"].indexOf(table.replace(/s$/, "")) >>> 0

  for (const table of tables.toSorted((a, b) => order(a) - order(b))) {
    const names = columns.filter((column) => column.table === table)

    for (const row of numbers) {
      const values = names.map(({ column, type }) => {
        const [, reference] = /^(user|session)_?id$/i.exec(String(column)) ?? []

        return column === "id"
          ? `'${table.replace(/s$/, "")}${row}'`
          : reference !== undefined
            ? `'${reference}${row}'`
            : type === "BLOB"
              ? `X'0${row}'`
              : type === "BYTEA"
                ? `'\\x0${row}'`
                : type === "TEXT"
                  ? `'${String(column)}${row}'`
                  : type === "BOOLEAN"
                    ? String(row % 2 === 1)
                    : String(row)
      })

      await database.run(
        `INSERT INTO "${table}" (${names.map(({ column }) => `"${String(column)}"`).join(", ")}) VALUES (${values.join(", ")})`
      )
    }
  }
}

async function describeTables(database: MigratedDatabase, dialect: Dialect) {
  const { columns, indexes, foreignKeys } = databases[dialect]

  return {
    columns: await database.query(columns),
    indexes: await database.query(indexes),
    foreignKeys: await database.query(foreignKeys)
  }
}

async function migrate(database: MigratedDatabase, statements: string): Promise<void> {
  // Migrations run in a transaction, where SQLite ignores drizzle-kit's PRAGMA foreign_keys = OFF.
  await database.run(`BEGIN;\n${statements}\n;COMMIT;`)
}

// Everything that is in both the old and the new tables.
function expectSameRows(before: Rows, after: Rows): void {
  for (const [table, rows] of before) {
    const newRows = after.get(table)

    if (newRows === undefined) {
      continue
    }

    expect(newRows, table).toHaveLength(rows.length)

    for (const [index, row] of rows.entries()) {
      const kept = Object.entries(row).filter(([column]) => column in newRows[index]!)
      expect(newRows[index], table).toMatchObject(Object.fromEntries(kept))
    }
  }
}

describe.each<{ dialect: Dialect; names: AuthDatabaseNames }>([
  { dialect: "sqlite", names: { plural: true, camelCase: true } },
  { dialect: "postgresql", names: {} }
])("on $dialect", ({ dialect, names }) => {
  test.concurrent.each(changes)(
    "turning on and off $name keeps everything else",
    async ({ off, on }) => {
      const [withoutOption, withOption] = [off, on].map((options) =>
        createOptions(options, dialect, names)
      ) as [SchemaOptions, SchemaOptions]

      const [first, turnOn, turnOff] = await generateMigrations(
        dialect,
        [withoutOption, withOption, withoutOption].map(generateDrizzleSchema)
      )

      const database = await databases[dialect].create()
      await database.run(first!)
      await fillTables(database, dialect, [1, 2])
      const before = await readRows(database, dialect)
      expect(before.get(names.plural === true ? "users" : "user")).toHaveLength(2)

      await migrate(database, turnOn!)
      expectSameRows(before, await readRows(database, dialect))

      // An app that upgrades has to get the same tables as a new one.
      const fresh = await databases[dialect].create()
      await fresh.run(generateSQL(withOption))
      expect(await describeTables(database, dialect)).toEqual(await describeTables(fresh, dialect))

      // The option is in use before it's turned off.
      await fillTables(database, dialect, [3, 4])
      const used = await readRows(database, dialect)
      await migrate(database, turnOff!)
      expectSameRows(used, await readRows(database, dialect))

      const freshWithoutOption = await databases[dialect].create()
      await freshWithoutOption.run(generateSQL(withoutOption))

      expect(await describeTables(database, dialect)).toEqual(
        await describeTables(freshWithoutOption, dialect)
      )

      // To make a table again, SQLite drops the old one and everything that refers to it.
      expect(`${turnOn}${turnOff}`).not.toContain("__new_")
      await freshWithoutOption.close()
      await fresh.close()
      await database.close()
    }
  )
})
