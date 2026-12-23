import { openAsBlob } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { PGlite } from "@electric-sql/pglite"
import { drizzle as drizzleNodeSQLite } from "drizzle-orm/node-sqlite"
import { drizzle as drizzlePGlite } from "drizzle-orm/pglite"
import { describe, expect, inject, test } from "vitest"
import { type DatabaseAdapter, parent } from "../src/index"
import { generateDrizzleSchema, generateSQL, type SchemaOptions } from "../src/schema"
import { getAuthDatabase } from "../src/server"
import { generateMigrations } from "./helpers/migrations"

// Flags used to be integers in every schema.

const everything = {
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

const cases = [
  { name: "every option", options: everything, flags: true },
  {
    name: "no optional flags",
    options: { ...everything, passkeyOnly: false, twoFactor: false, twoFactorTOTP: false },
    flags: false
  }
]

function withIntegers(schema: string): string {
  return schema
    .replaceAll(', { mode: "boolean" }', "")
    .replaceAll("0 as never", "0")
    .replaceAll('boolean("', 'integer("')
    .replaceAll("default(false)", "default(0)")
}

// The table `note` belongs to the app.
function createRows(flags: boolean): string {
  const values = (user: string) =>
    flags && user !== "c" ? (user === "a" ? ", 1, 0" : ", 0, 1") : ""

  const users = ["a", "b", "c"]

  return [
    `CREATE TABLE note (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE)`,
    ...users.flatMap((user) => [
      `INSERT INTO "user" (id, created_at, updated_at${values(user) && ", two_factor_enabled, passkey_only"}) VALUES ('${user}', 1, 1${values(user)})`,
      `INSERT INTO note VALUES ('${user}', '${user}')`,
      `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at) VALUES ('${user}', '${user}', '', 1, 1, 9)`,
      `INSERT INTO passkey (id, user_id, webauthn_credential_id, webauthn_authenticator_id, cose_public_key, name, created_at) VALUES ('${user}', '${user}', '${user}', '', '', '', 1)`,
      `INSERT INTO oauth_account (id, user_id, provider, provider_user_id, label, access_token, created_at) VALUES ('${user}', '${user}', '', '${user}', '', '', 1)`,
      ...(flags
        ? [
            `INSERT INTO two_factor (id, user_id, method, created_at) VALUES ('${user}', '${user}', 'totp', 1)`,
            `INSERT INTO recovery_code (id, user_id, code_hash, created_at) VALUES ('${user}', '${user}', '${user}', 1)`
          ]
        : [])
    ]),
    `INSERT INTO verification (id, action, user_id, session_id, created_at, expires_at, identity_verified) VALUES ('a', 'account_deletion', 'a', 'a', 1, 9, 1)`,
    `INSERT INTO verification (id, action, user_id, session_id, created_at, expires_at) VALUES ('b', 'account_deletion', 'b', 'b', 1, 9)`
  ].join(";\n")
}

const tables = (flags: boolean) => [
  "user",
  "note",
  "session",
  "passkey",
  "oauth_account",
  "verification",
  ...(flags ? ["two_factor", "recovery_code"] : [])
]

const flagColumns = ["two_factor_enabled", "passkey_only", "identity_verified"]

function withBooleans(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([column, value]) => [
        column,
        flagColumns.includes(column) ? value === 1 : value
      ])
    )
  )
}

async function expectFlags(database: DatabaseAdapter, flags: boolean): Promise<void> {
  expect(
    await database.findMany("verification", {
      where: {},
      select: ["id", "identityVerified"],
      include: {
        user: {
          table: "user",
          where: { id: parent("userId") },
          select: flags ? ["twoFactorEnabled", "passkeyOnly"] : ["id"]
        }
      },
      orderBy: [["id", "asc"]]
    })
  ).toEqual([
    {
      id: "a",
      identityVerified: true,
      user: flags ? { twoFactorEnabled: true, passkeyOnly: false } : { id: "a" }
    },
    {
      id: "b",
      identityVerified: false,
      user: flags ? { twoFactorEnabled: false, passkeyOnly: true } : { id: "b" }
    }
  ])

  const [verified] = await database.transaction([
    {
      update: "verification",
      where: { identityVerified: false },
      set: { identityVerified: true },
      result: "count"
    },
    { insert: "user", values: { id: "new", createdAt: 1, updatedAt: 1 } }
  ])

  expect(verified).toBe(1)
  expect(await database.count("verification", { where: { identityVerified: true } })).toBe(2)

  if (flags) {
    const off = { twoFactorEnabled: false, passkeyOnly: false }
    expect(await database.count("user", { where: off })).toBe(2)
  }

  for (const field of ["twoFactorEnabled", "passkeyOnly"] as const) {
    const user = await database.findOne("user", {
      where: { [field]: true },
      select: ["id"],
      optional: [field]
    })

    expect(user !== null).toBe(flags)
  }
}

describe.each(cases)("a database with integer flags and $name", ({ options, flags }) => {
  test.concurrent("needs no migration on SQLite", async () => {
    const schema = generateDrizzleSchema({ ...options, dialect: "sqlite" })
    const [first, upgrade] = await generateMigrations("sqlite", [withIntegers(schema), schema])
    expect(upgrade).toBe("")

    const client = new DatabaseSync(":memory:")
    client.exec(first!)
    client.exec(createRows(flags))
    await expectFlags(getAuthDatabase({ database: { db: drizzleNodeSQLite({ client }) } }), flags)

    for (const table of tables(flags)) {
      const [{ count } = {}] = client.prepare(`SELECT count(*) AS count FROM "${table}"`).all()
      expect(count, table).toBe(table === "user" ? 4 : table === "verification" ? 2 : 3)
    }

    client.close()
  })

  test.concurrent("keeps every row on Postgres", async () => {
    const schemaOptions: SchemaOptions = { ...options, dialect: "postgresql" }
    const schema = generateDrizzleSchema(schemaOptions)

    const [first, generated] = await generateMigrations("postgresql", [
      withIntegers(schema),
      schema
    ])

    const open = async () =>
      new PGlite({ loadDataDir: await openAsBlob(inject("emptyPostgresFile")) })

    const client = await open()
    await client.exec(first!)
    await client.exec(createRows(flags))

    const readRows = async () => {
      const rows: Record<string, unknown[]> = {}

      for (const table of tables(flags)) {
        rows[table] = (await client.query(`SELECT * FROM "${table}" ORDER BY id`)).rows
      }

      return rows as Record<string, Record<string, unknown>[]>
    }

    const before = await readRows()

    // drizzle-kit leaves the old default in its way, so its own migration changes nothing.
    await expect(client.exec(`BEGIN;\n${generated}\n;COMMIT;`)).rejects.toThrow(
      "cannot be cast automatically to type boolean"
    )

    await client.exec("ROLLBACK")
    expect(await readRows()).toEqual(before)

    // The same as in the changeset.
    const convert = (table: string, columns: string[]) =>
      `ALTER TABLE "${table}"\n${columns
        .flatMap((column) => [
          `  ALTER COLUMN "${column}" DROP DEFAULT`,
          `  ALTER COLUMN "${column}" TYPE boolean USING "${column}" <> 0`,
          `  ALTER COLUMN "${column}" SET DEFAULT false`
        ])
        .join(",\n")};`

    await client.exec(
      [
        ...(flags ? [convert("user", ["two_factor_enabled", "passkey_only"])] : []),
        convert("verification", ["identity_verified"])
      ].join("\n")
    )

    expect(await readRows()).toEqual(
      Object.fromEntries(Object.entries(before).map(([table, rows]) => [table, withBooleans(rows)]))
    )

    const fresh = await open()
    await fresh.exec(generateSQL(schemaOptions))

    const describeColumns = async (database: PGlite) =>
      (
        await database.query(
          `SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name <> 'note' ORDER BY 1, 2`
        )
      ).rows

    expect(await describeColumns(client)).toEqual(await describeColumns(fresh))
    await expectFlags(getAuthDatabase({ database: { db: drizzlePGlite({ client }) } }), flags)
    await fresh.close()
    await client.close()
  })
})

const importSchema = async (example: string) =>
  await import(`../../../examples/${example}/src/lib/auth-schema.ts`)

test("an app reads and writes booleans with its own Drizzle queries", async () => {
  const sqlite = new DatabaseSync(":memory:")
  sqlite.exec(generateSQL({ ...everything, dialect: "sqlite", plural: true, camelCase: true }))
  const d1 = drizzleNodeSQLite({ client: sqlite })
  const values = { createdAt: 1, updatedAt: 1 }

  const rows = [
    { ...values, id: "a", passkeyOnly: true },
    { ...values, id: "b" }
  ]

  const { users } = await importSchema("tanstack-start-d1")

  expect(await d1.insert(users).values(rows).returning()).toMatchObject([
    { passkeyOnly: true, twoFactorEnabled: false },
    { passkeyOnly: false, twoFactorEnabled: false }
  ])

  expect(sqlite.prepare("SELECT passkeyOnly FROM users ORDER BY id").all()).toEqual([
    { passkeyOnly: 1 },
    { passkeyOnly: 0 }
  ])

  sqlite.close()

  const client = new PGlite({ loadDataDir: await openAsBlob(inject("emptyPostgresFile")) })
  await client.exec(generateSQL({ ...everything, dialect: "postgresql" }))

  const { user } = await importSchema("tanstack-start-neon")

  expect(await drizzlePGlite({ client }).insert(user).values(rows).returning()).toMatchObject([
    { passkeyOnly: true, twoFactorEnabled: false },
    { passkeyOnly: false, twoFactorEnabled: false }
  ])

  await client.close()
})
