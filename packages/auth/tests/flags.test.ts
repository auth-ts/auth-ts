import { DatabaseSync } from "node:sqlite"
import { drizzle as drizzleD1 } from "drizzle-orm/d1"
import { drizzle as drizzleNodeSQLite, nodeSQLiteCodecs } from "drizzle-orm/node-sqlite"
import { drizzle as drizzlePGlite } from "drizzle-orm/pglite"
import { drizzle as drizzleSQLiteProxy } from "drizzle-orm/sqlite-proxy"
import { drizzle as drizzleStableD1 } from "drizzle-orm-stable/d1"
import { drizzle as drizzleStablePGlite } from "drizzle-orm-stable/pglite"
import { drizzle as drizzleStableSQLiteProxy } from "drizzle-orm-stable/sqlite-proxy"
import { expect, onTestFinished, test } from "vitest"
import type { Dialect } from "../src/database_names"
import { generateDrizzleSchema, generateSQL } from "../src/schema"
import { getAuthDatabase } from "../src/server"
import { openD1 } from "./helpers/d1"
import { type DrizzleVersion, importSchema } from "./helpers/migrations"
import { openPostgres } from "./helpers/postgres"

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
  const { client, close } = await openPostgres()
  onTestFinished(close)
  await client.exec(generateSQL({ ...everything, dialect: "postgresql" }))
  return client
}

const createD1Tables = async () => {
  const { databases, close } = await openD1(1)
  onTestFinished(close)
  const statements = generateSQL({ ...everything, dialect: "sqlite" }).split(";\n")
  await databases[0]!.batch(statements.map((statement) => databases[0]!.prepare(statement)))
  return databases[0]!
}

test.each<{ name: string; dialect: Dialect; version: DrizzleVersion; open: () => Promise<any> }>([
  {
    name: "Drizzle 1.0 on node:sqlite",
    dialect: "sqlite",
    version: "1.0",
    open: async () => drizzleNodeSQLite({ client: createSQLiteTables().client })
  },
  {
    name: "Drizzle 1.0 on the SQLite proxy",
    dialect: "sqlite",
    version: "1.0",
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
    version: "0.45",
    async open() {
      const { all } = createSQLiteTables()
      return drizzleStableSQLiteProxy(async (statement, params) => ({
        rows: all(statement, params)
      }))
    }
  },
  {
    name: "Drizzle 1.0 on Cloudflare D1",
    dialect: "sqlite",
    version: "1.0",
    open: async () => drizzleD1(await createD1Tables())
  },
  {
    name: "Drizzle 0.45 on Cloudflare D1",
    dialect: "sqlite",
    version: "0.45",
    open: async () => drizzleStableD1(await createD1Tables())
  },
  {
    name: "Drizzle 1.0 on Postgres",
    dialect: "postgresql",
    version: "1.0",
    open: async () => drizzlePGlite({ client: await createPostgresTables() })
  },
  {
    name: "Drizzle 0.45 on Postgres",
    dialect: "postgresql",
    version: "0.45",
    open: async () => drizzleStablePGlite({ client: await createPostgresTables() })
  }
])("an app's own queries get booleans with $name", async ({ dialect, version, open }) => {
  const { user } = await importSchema(version, generateDrizzleSchema({ ...everything, dialect }))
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
