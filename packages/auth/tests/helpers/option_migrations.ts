import { DatabaseSync } from "node:sqlite"
import { afterAll, beforeAll, describe, expect, test } from "vitest"
import { type SQLNames, type Dialect, renameColumn, renameTable } from "../../src/database_names"
import { generateDrizzleSchema, generateSQL, type SchemaOptions } from "../../src/schema"
import { type D1, type D1Database, openD1, runD1Batch } from "./d1"
import { type DrizzleVersion, generateMigrations } from "./migrations"
import { openPostgres } from "./postgres"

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

interface Change {
  name: string
  off: Options
  on: Options
}

// What each option needs, so it's turned off along with it.
const requirements: Partial<Record<Option, Option[]>> = {
  passkeyOnly: ["passkey"],
  twoFactor: ["password"],
  twoFactorTOTP: ["password", "twoFactor"]
}

// What each option saves. Turning it off may only remove this, unless another option needs it too.
const savedData: Record<Option, string[]> = {
  emailAddress: ["user.email_address", "verification.code_hash", "verification.code_salt"],
  phoneNumber: ["user.phone_number", "verification.code_hash", "verification.code_salt"],
  username: ["user.username", "user.display_username"],
  password: ["user.password_hash", "user.password_salt"],
  passkey: [
    "passkey",
    "verification.passkey_verification_challenge",
    "verification.webauthn_credential_id",
    "verification.webauthn_authenticator_id",
    "verification.cose_public_key",
    "verification.backup_eligible",
    "verification.sign_count"
  ],
  signinCode: [],
  oauth: [
    "oauth_account",
    "user.email_address",
    "verification.state",
    "verification.code_verifier",
    "verification.redirect_url",
    "verification.error_url"
  ],
  passkeyOnly: ["user.passkey_only", "recovery_code"],
  twoFactor: ["user.two_factor_enabled", "two_factor", "recovery_code"],
  twoFactorTOTP: ["verification.totp_key", "two_factor.key", "two_factor.last_used_time_step"],
  ipCountry: ["session.ip_country"],
  rateLimitsInDatabase: ["rate_limit"]
}

// The tables and columns that a change adds, and removes when it's turned off again.
export function getChangedData({ on, off }: Change, names: SQLNames): string[] {
  const getSavedData = (options: Options) =>
    (Object.keys(everything) as Option[]).flatMap((option) =>
      options[option] === true ? savedData[option] : []
    )

  const kept = getSavedData(off)
  const changed = new Set(getSavedData(on).filter((name) => !kept.includes(name)))

  return [...changed].flatMap((name) => {
    const [table, column] = name.split(".") as [string, string?]
    const newTable = renameTable(table, names)

    return column === undefined
      ? [newTable]
      : changed.has(table)
        ? []
        : [`${newTable}.${renameColumn(column, names)}`]
  })
}

export function createOptions(options: Options, dialect: Dialect, names: SQLNames): SchemaOptions {
  const { password, passkey, signinCode, oauth, ...others } = Object.fromEntries(
    Object.keys(everything).map((option) => [option, options[option as Option] === true])
  ) as Record<Option, boolean>

  return {
    dialect,
    ...names,
    authMethods: { password, passkey, signinCode, oauth },
    ...others
  }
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

export const changes: Change[] = (Object.keys(everything) as Option[]).flatMap((option) => [
  { name: `${option} next to everything`, off: getEverythingWithout(option), on: everything },
  {
    name: `${option} next to almost nothing`,
    off: getAlmostNothingWithout(option),
    on: { ...getAlmostNothingWithout(option), [option]: true }
  }
])

changes.push(
  // Without a code to send, nothing else needs the columns for one.
  {
    name: "emailAddress next to only oauth",
    off: { oauth: true },
    on: { oauth: true, emailAddress: true }
  },
  {
    name: "phoneNumber next to only oauth",
    off: { oauth: true },
    on: { oauth: true, phoneNumber: true }
  },
  {
    name: "emailAddress, ipCountry and rateLimitsInDatabase next to only oauth",
    off: { oauth: true },
    on: { oauth: true, emailAddress: true, ipCountry: true, rateLimitsInDatabase: true }
  },
  {
    name: "twoFactor and passkeyOnly together",
    off: { ...everything, twoFactor: false, twoFactorTOTP: false, passkeyOnly: false },
    on: everything
  },
  {
    name: "everything at once",
    off: { emailAddress: true, password: true },
    on: everything
  }
)

export interface MigratedDatabase {
  run(statements: string): Promise<unknown>
  query(statement: string): Promise<Record<string, unknown>[]>
  close(): Promise<void>
}

export function createSQLite(path = ":memory:"): MigratedDatabase {
  // D1 always enforces foreign keys, and so does node:sqlite.
  const client = new DatabaseSync(path)

  return {
    // Migrations run in a transaction, where SQLite ignores drizzle-kit's PRAGMA foreign_keys = OFF.
    run: async (statements) => client.exec(`BEGIN;\n${statements}\n;COMMIT;`),
    query: async (statement) =>
      client
        .prepare(statement)
        .all()
        .map((row) => ({ ...row })),
    close: async () => client.close()
  }
}

export function createD1(d1: D1Database): MigratedDatabase {
  return {
    // Like a migration, a batch is one transaction.
    run: (statements) => runD1Batch(d1, statements.split(/--> statement-breakpoint|;\n/)),
    query: async (statement) => (await d1.prepare(statement).all()).results,
    close: async () => {}
  }
}

async function createPostgres(): Promise<MigratedDatabase> {
  const { client, close } = await openPostgres()

  return {
    run: (statements) => client.exec(`BEGIN;\n${statements}\n;COMMIT;`),
    query: async (statement) => (await client.query<Record<string, unknown>>(statement)).rows,
    close
  }
}

interface DatabaseQueries {
  create: () => Promise<MigratedDatabase>
  columns: string
  indexes: string
  foreignKeys: string
}

export const databases: Record<Dialect, DatabaseQueries> = {
  sqlite: {
    create: async () => createSQLite(),
    columns: `SELECT tables.name AS "table", columns.name AS "column", upper(columns.type) AS type, columns."notnull" AS required, columns.dflt_value AS "default"
FROM sqlite_master AS tables, pragma_table_info(tables.name) AS columns
WHERE tables.type = 'table' AND substr(tables.name, 1, 4) NOT IN ('sqli', '_cf_') ORDER BY 1, 2`,
    // Unique columns have indexes without a name of their own.
    indexes: `SELECT tables.name AS "table", CASE list.origin WHEN 'c' THEN list.name ELSE list.origin END AS name, list."unique", list.partial, group_concat(info.name) AS columns
FROM sqlite_master AS tables, pragma_index_list(tables.name) AS list, pragma_index_info(list.name) AS info
WHERE tables.type = 'table' AND substr(tables.name, 1, 4) <> '_cf_' GROUP BY tables.name, list.name ORDER BY 1, 2, 5`,
    foreignKeys: `SELECT tables.name AS "table", keys."from" AS "column", keys."table" AS "references", keys.on_delete AS "delete"
FROM sqlite_master AS tables, pragma_foreign_key_list(tables.name) AS keys
WHERE substr(tables.name, 1, 4) <> '_cf_' ORDER BY 1, 2`
  },
  postgresql: {
    create: createPostgres,
    columns: `SELECT table_name AS "table", column_name AS "column", upper(data_type) AS type, is_nullable AS required, column_default AS "default"
FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2`,
    indexes: `SELECT tablename AS name, regexp_replace(indexdef, 'INDEX \\S+ ', 'INDEX ') AS definition FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2`,
    foreignKeys: `SELECT conrelid::regclass::text AS "table", pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE contype = 'f' ORDER BY 1, 2`
  }
}

// The app's own tables. Creating the table of the users again would empty or change them.
function createAppTables(names: SQLNames): string {
  const [user, session] = ["user", "session"].map((name) => renameTable(name, names))
  const [userId, sessionId] = ["user_id", "session_id"].map((name) => renameColumn(name, names))

  return `CREATE TABLE note (id TEXT PRIMARY KEY, "${userId}" TEXT NOT NULL REFERENCES "${user}"(id) ON DELETE CASCADE, body TEXT NOT NULL);
CREATE TABLE comment (id TEXT PRIMARY KEY, "${userId}" TEXT REFERENCES "${user}"(id) ON DELETE SET NULL, body TEXT NOT NULL);
CREATE TABLE device (id TEXT PRIMARY KEY, "${sessionId}" TEXT NOT NULL REFERENCES "${session}"(id) ON DELETE CASCADE, name TEXT NOT NULL)`
}

type Rows = Map<string, Record<string, unknown>[]>

export async function readRows(database: MigratedDatabase, dialect: Dialect): Promise<Rows> {
  const columns = await database.query(databases[dialect].columns)
  const rows: Rows = new Map()

  for (const table of new Set(columns.map(({ table }) => String(table)))) {
    rows.set(table, await database.query(`SELECT * FROM "${table}" ORDER BY 1`))
  }

  return rows
}

// A row for each number in every table, with a value in every column.
export async function fillTables(
  database: MigratedDatabase,
  dialect: Dialect,
  numbers: number[]
): Promise<void> {
  const columns = await database.query(databases[dialect].columns)
  const tables = [...new Set(columns.map(({ table }) => String(table)))]
  const order = (table: string) => ["user", "session"].indexOf(table.replace(/s$/, "")) >>> 0

  for (const table of tables.toSorted((a, b) => order(a) - order(b))) {
    const names = columns.filter((column) => column.table === table)

    // SQLite has no type for them.
    const flags = names.filter(
      (column) => column.type === "BOOLEAN" || /^(true|false)$/.test(String(column.default))
    )

    for (const row of numbers) {
      const values = names.map((name, index) => {
        const { column, type } = name
        // Each column has its own, so mixing them up is noticed.
        const number = index * 16 + row
        const bytes = number.toString(16).padStart(4, "0")
        const [, reference] = /^(user|session)_?id$/i.exec(String(column)) ?? []

        return column === "id"
          ? `'${table.replace(/s$/, "")}${row}'`
          : reference !== undefined
            ? `'${reference}${row}'`
            : type === "BLOB"
              ? `X'${bytes}'`
              : type === "BYTEA"
                ? `'\\x${bytes}'`
                : type === "TEXT"
                  ? `'${String(column)}${row}'`
                  : flags.includes(name)
                    ? // Two flags have every combination in four rows.
                      String(((row >> flags.indexOf(name)) & 1) === 1)
                    : // A time in Postgres.
                      String(type).startsWith("TIMESTAMP")
                      ? `TO_TIMESTAMP(${number})`
                      : String(number)
      })

      await database.run(
        `INSERT INTO "${table}" (${names.map(({ column }) => `"${String(column)}"`).join(", ")}) VALUES (${values.join(", ")})`
      )
    }
  }
}

export async function describeTables(
  database: MigratedDatabase,
  dialect: Dialect
): Promise<Record<"columns" | "indexes" | "foreignKeys", Record<string, unknown>[]>> {
  const { columns, indexes, foreignKeys } = databases[dialect]

  return {
    columns: await database.query(columns),
    indexes: await database.query(indexes),
    foreignKeys: await database.query(foreignKeys)
  }
}

// The rows are the same, except for exactly the tables and columns in `removed`.
export function expectSameRows(before: Rows, after: Rows, removed: string[]): void {
  const missing: string[] = []

  for (const [table, rows] of before) {
    const newRows = after.get(table)

    if (newRows === undefined) {
      missing.push(table)
      continue
    }

    expect(newRows, table).toHaveLength(rows.length)
    const columns = Object.keys(rows[0]!)
    const newColumns = Object.keys(newRows[0]!)
    const kept = columns.filter((column) => newColumns.includes(column))
    const pick = (row: Record<string, unknown>) => kept.map((column) => [column, row[column]])

    missing.push(
      ...columns.filter((name) => !kept.includes(name)).map((name) => `${table}.${name}`)
    )

    expect(newRows.map(pick), table).toEqual(rows.map(pick))

    for (const column of newColumns.filter((name) => !columns.includes(name))) {
      for (const row of newRows) {
        expect([null, false, 0], `${table}.${column}`).toContain(row[column])
      }
    }
  }

  expect(missing.toSorted()).toEqual(removed.toSorted())
}

const drivers: Record<Dialect, string[]> = {
  sqlite: ["SQLite", "Cloudflare D1"],
  postgresql: ["Postgres"]
}

// Each database and version has a file of its own, so they can run in different jobs.
export function testOptionMigrations(
  dialect: Dialect,
  version: DrizzleVersion,
  names: SQLNames
): void {
  const { create } = databases[dialect]
  let d1: D1 | undefined

  if (dialect === "sqlite") {
    beforeAll(async () => {
      d1 = await openD1(changes.length)
    })

    afterAll(() => d1?.close())
  }

  const cases = changes.map((change, index) => {
    const [withoutOption, withOption] = [change.off, change.on].map((options) =>
      createOptions(options, dialect, names)
    ) as [SchemaOptions, SchemaOptions]

    let migrations: Promise<string[]> | undefined

    return {
      index,
      name: change.name,
      removed: getChangedData(change, names),
      withoutOption,
      withOption,
      // SQLite and D1 use the same ones.
      getMigrations: () =>
        (migrations ??= generateMigrations(
          dialect,
          [withoutOption, withOption, withOption, withoutOption].map(generateDrizzleSchema),
          version
        ))
    }
  })

  describe.each(drivers[dialect])(`with Drizzle ${version} on %s`, (driver) => {
    test.concurrent.each(cases)(
      "turning on and off $name keeps everything else",
      { timeout: 45_000 },
      async ({ index, removed, withoutOption, withOption, getMigrations }) => {
        const [first, turnOn, unchanged, turnOff] = await getMigrations()
        expect(unchanged).toBe("")
        expect(turnOn).not.toMatch(/\bDROP\b/i)

        // To make a table again, SQLite drops the old one and everything that refers to it.
        expect(`${turnOn}\n${turnOff}`).not.toMatch(
          /__new_|\bRENAME\b|(^|;)\s*(DELETE|TRUNCATE|UPDATE|INSERT)\b/im
        )

        const database =
          driver === "Cloudflare D1" ? createD1(d1!.databases[index]!) : await create()

        await database.run(first!)
        await database.run(createAppTables(names))
        await fillTables(database, dialect, [1, 2, 3, 4])
        const before = await readRows(database, dialect)

        expect([...before.keys()]).toEqual(
          expect.arrayContaining([
            "note",
            "comment",
            "device",
            ...["user", "session", "verification"].map((name) => renameTable(name, names))
          ])
        )

        if (turnOn !== "") {
          await database.run(turnOn!)
        }

        expectSameRows(before, await readRows(database, dialect), [])

        // An app that upgrades has to get the same tables as a new one.
        const fresh = await create()
        await fresh.run(generateSQL(withOption))
        await fresh.run(createAppTables(names))

        expect(await describeTables(database, dialect)).toEqual(
          await describeTables(fresh, dialect)
        )

        // The option is in use before it's turned off.
        await fillTables(database, dialect, [5, 6, 7, 8])
        const used = await readRows(database, dialect)

        for (const [table, rows] of used) {
          expect(rows.length, table).toBeGreaterThanOrEqual(4)
        }

        if (turnOff !== "") {
          await database.run(turnOff!)
        }

        expectSameRows(used, await readRows(database, dialect), removed)

        const freshWithoutOption = await create()
        await freshWithoutOption.run(generateSQL(withoutOption))
        await freshWithoutOption.run(createAppTables(names))

        expect(await describeTables(database, dialect)).toEqual(
          await describeTables(freshWithoutOption, dialect)
        )

        await freshWithoutOption.close()
        await fresh.close()
        await database.close()
      }
    )
  })
}
