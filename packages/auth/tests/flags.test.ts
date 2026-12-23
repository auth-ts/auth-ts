import { openAsBlob } from "node:fs"
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { PGlite } from "@electric-sql/pglite"
import { drizzle as drizzleNodeSQLite, nodeSQLiteCodecs } from "drizzle-orm/node-sqlite"
import { drizzle as drizzlePGlite } from "drizzle-orm/pglite"
import { drizzle as drizzleSQLiteProxy } from "drizzle-orm/sqlite-proxy"
import { drizzle as drizzleStablePGlite } from "drizzle-orm-stable/pglite"
import { drizzle as drizzleStableSQLiteProxy } from "drizzle-orm-stable/sqlite-proxy"
import { describe, expect, inject, test } from "vitest"
import type { Dialect } from "../src/database_names"
import { type AuthOptions, parent } from "../src/index"
import { generateDrizzleSchema, generateSQL, type SchemaOptions } from "../src/schema"
import { getAuthDatabase } from "../src/server"
import { generateMigrations } from "./helpers/migrations"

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

const withoutFlags = {
  ...everything,
  passkeyOnly: false,
  twoFactor: false,
  twoFactorTOTP: false
}

interface Client {
  database: AuthOptions["database"]
  run(statements: string): Promise<unknown>
  query(statement: string): Promise<Record<string, unknown>[]>
  close(): Promise<void>
}

const openPostgres = async () =>
  new PGlite({ loadDataDir: await openAsBlob(inject("emptyPostgresFile")) })

const clients: Record<Dialect, () => Promise<Client>> = {
  async sqlite() {
    const client = new DatabaseSync(":memory:")

    return {
      database: { db: drizzleNodeSQLite({ client }) },
      run: async (statements) => client.exec(statements),
      query: async (statement) =>
        client
          .prepare(statement)
          .all()
          .map((row) => ({ ...row })),
      close: async () => client.close()
    }
  },
  async postgresql() {
    const client = await openPostgres()

    return {
      database: { db: drizzlePGlite({ client }) },
      run: (statements) => client.exec(statements),
      query: async (statement) => (await client.query<Record<string, unknown>>(statement)).rows,
      close: () => client.close()
    }
  }
}

// The table `note` belongs to the app.
const rows = [
  `CREATE TABLE note (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE)`,
  ...["a", "b", "c"].flatMap((id) => [
    `INSERT INTO "user" (id, username, created_at, updated_at) VALUES ('${id}', '${id}', 1, 1)`,
    `INSERT INTO note VALUES ('${id}', '${id}')`,
    `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at) VALUES ('${id}', '${id}', '', 1, 1, 9)`,
    `INSERT INTO passkey (id, user_id, webauthn_credential_id, webauthn_authenticator_id, cose_public_key, name, created_at) VALUES ('${id}', '${id}', '${id}', '', '', '', 1)`,
    `INSERT INTO oauth_account (id, user_id, provider, provider_user_id, label, access_token, created_at) VALUES ('${id}', '${id}', '', '${id}', '', '', 1)`
  ]),
  `INSERT INTO verification (id, action, user_id, session_id, created_at, expires_at, identity_verified) VALUES ('a', 'account_deletion', 'a', 'a', 1, 9, TRUE)`,
  `INSERT INTO verification (id, action, user_id, session_id, created_at, expires_at) VALUES ('b', 'account_deletion', 'b', 'b', 1, 9)`
].join(";\n")

const linkedTables = ["note", "session", "passkey", "oauth_account"]

describe.each<Dialect>(["sqlite", "postgresql"])("on %s", (dialect) => {
  test("changing options keeps every flag and what belongs to the user", async () => {
    const withFlags: SchemaOptions = { ...everything, dialect }

    const [create, addFlags, unchanged, removeOthers] = await generateMigrations(
      dialect,
      [
        { ...withoutFlags, dialect },
        withFlags,
        withFlags,
        { ...withFlags, username: false, ipCountry: false, phoneNumber: false }
      ].map(generateDrizzleSchema)
    )

    expect(unchanged).toBe("")
    expect(`${addFlags}${removeOthers}`).not.toMatch(/__new_|DROP TABLE/)

    const client = await clients[dialect]()
    const database = getAuthDatabase({ database: client.database })

    // SQLite ignores drizzle-kit's PRAGMA foreign_keys = OFF in a transaction, and so does D1.
    const migrate = (statements: string) => client.run(`BEGIN;\n${statements}\n;COMMIT;`)

    const readLinkedRows = async () =>
      await Promise.all(
        linkedTables.map((table) => client.query(`SELECT id, user_id FROM "${table}" ORDER BY id`))
      )

    const readFlags = async () =>
      await database.findMany("user", {
        where: {},
        select: ["twoFactorEnabled", "passkeyOnly"],
        include: {
          verification: {
            table: "verification",
            where: { userId: parent("id") },
            select: ["identityVerified"]
          },
          twoFactor: { table: "twoFactor", where: { userId: parent("id") }, select: ["method"] }
        },
        orderBy: [["id", "asc"]]
      })

    await client.run(create!)
    await client.run(rows)
    const linkedRows = await readLinkedRows()
    expect(linkedRows.map((list) => list.length)).toEqual([3, 3, 3, 3])

    await migrate(addFlags!)
    expect(await readLinkedRows()).toEqual(linkedRows)
    const off = { twoFactorEnabled: false, passkeyOnly: false, twoFactor: null }

    expect(await readFlags()).toEqual([
      { ...off, verification: { identityVerified: true } },
      { ...off, verification: { identityVerified: false } },
      { ...off, verification: null }
    ])

    await database.transaction([
      { update: "user", where: { id: "a" }, set: { twoFactorEnabled: true } },
      { update: "user", where: { id: "b" }, set: { passkeyOnly: true } },
      {
        insert: "twoFactor",
        values: { id: "a", userId: "a", method: "email_code", createdAt: 1 }
      }
    ])

    const flags = await readFlags()

    expect(flags).toEqual([
      {
        twoFactorEnabled: true,
        passkeyOnly: false,
        twoFactor: { method: "email_code" },
        verification: { identityVerified: true }
      },
      { ...off, passkeyOnly: true, verification: { identityVerified: false } },
      { ...off, verification: null }
    ])

    await migrate(removeOthers!)
    expect(await readLinkedRows()).toEqual(linkedRows)
    expect(await readFlags()).toEqual(flags)
    await client.close()
  })
})

type Table = Record<string, any>

// The schema an app gets, with the version of Drizzle it uses.
async function importUserTable(dialect: Dialect, drizzle: string): Promise<Table> {
  const directory = await mkdtemp(join(tmpdir(), "auth-ts-"))

  try {
    const modules = resolve(import.meta.dirname, "../node_modules")
    await symlink(modules, join(directory, "node_modules"), "dir")
    const file = join(directory, "auth-schema.ts")
    const schema = generateDrizzleSchema({ ...everything, dialect })
    await writeFile(file, schema.replaceAll('from "drizzle-orm', `from "${drizzle}`))
    return ((await import(file)) as { user: Table }).user
  } finally {
    await rm(directory, { recursive: true })
  }
}

const createSQLiteTables = () => {
  const client = new DatabaseSync(":memory:")
  client.exec(generateSQL({ ...everything, dialect: "sqlite" }))

  const all = (statement: string, params: unknown[]) => {
    const prepared = client.prepare(statement)
    prepared.setReturnArrays(true)
    return prepared.all(...(params as string[])) as any[]
  }

  return { client, all }
}

const createPostgresTables = async () => {
  const client = await openPostgres()
  await client.exec(generateSQL({ ...everything, dialect: "postgresql" }))
  return client
}

test.each<{ name: string; dialect: Dialect; drizzle: string; open: () => Promise<any> }>([
  {
    name: "Drizzle 1.0 on node:sqlite",
    dialect: "sqlite",
    drizzle: "drizzle-orm",
    open: async () => drizzleNodeSQLite({ client: createSQLiteTables().client })
  },
  {
    name: "Drizzle 1.0 on the SQLite proxy",
    dialect: "sqlite",
    drizzle: "drizzle-orm",
    async open() {
      const all = async (statement: string, params: unknown[]) => tables.all(statement, params)
      const tables = createSQLiteTables()
      const get = async (statement: string, params: unknown[]) => (await all(statement, params))[0]
      const executors = { all, get, run: all, batch: async () => [] }
      return drizzleSQLiteProxy(executors, { codecs: nodeSQLiteCodecs })
    }
  },
  {
    name: "Drizzle 0.45 on the SQLite proxy",
    dialect: "sqlite",
    drizzle: "drizzle-orm-stable",
    async open() {
      const { all } = createSQLiteTables()
      return drizzleStableSQLiteProxy(async (statement, params) => ({
        rows: all(statement, params)
      }))
    }
  },
  {
    name: "Drizzle 1.0 on Postgres",
    dialect: "postgresql",
    drizzle: "drizzle-orm",
    open: async () => drizzlePGlite({ client: await createPostgresTables() })
  },
  {
    name: "Drizzle 0.45 on Postgres",
    dialect: "postgresql",
    drizzle: "drizzle-orm-stable",
    open: async () => drizzleStablePGlite({ client: await createPostgresTables() })
  }
])("an app's own queries get booleans with $name", async ({ dialect, drizzle, open }) => {
  const user = await importUserTable(dialect, drizzle)
  const db = await open()
  const values = { createdAt: 1, updatedAt: 1 }

  await db.insert(user).values([
    { ...values, id: "a", passkeyOnly: true },
    { ...values, id: "b" }
  ])

  const flags = { passkeyOnly: user.passkeyOnly, twoFactorEnabled: user.twoFactorEnabled }

  expect(await db.select(flags).from(user).orderBy(user.id)).toEqual([
    { passkeyOnly: true, twoFactorEnabled: false },
    { passkeyOnly: false, twoFactorEnabled: false }
  ])

  // The library reads what the app wrote.
  const database = getAuthDatabase({ database: { db } })
  expect(await database.count("user", { where: { passkeyOnly: true } })).toBe(1)
  expect(await database.count("user", { where: { twoFactorEnabled: false } })).toBe(2)
})
