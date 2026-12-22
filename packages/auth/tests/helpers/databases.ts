import { DatabaseSync } from "node:sqlite"
import { PGlite, types } from "@electric-sql/pglite"
import { drizzle as drizzleNodeSQLite } from "drizzle-orm/node-sqlite"
import { drizzle as drizzlePGlite } from "drizzle-orm/pglite"
import { drizzle as drizzleSQLiteProxy } from "drizzle-orm/sqlite-proxy"
import { drizzle as drizzleStablePGlite } from "drizzle-orm-stable/pglite"
import { drizzle as drizzleStableSQLiteProxy } from "drizzle-orm-stable/sqlite-proxy"
import { type AuthOptions, createAuthDatabase } from "../../src/index"
import { type Dialect, toDialectStatement } from "../../src/database_names"
import { generateSQL, type SchemaOptions } from "../../src/schema"

export type SchemaConfig = Omit<SchemaOptions, "dialect">

export interface TestDatabase {
  database: AuthOptions["database"]
  query(statement: string): Promise<Record<string, unknown>[]>
  count(table: string): Promise<number>
  tables(): Promise<string[]>
  close(): Promise<void>
}

export type CreateTestDatabase = (config: SchemaConfig) => Promise<TestDatabase>

type Param = string | number | Uint8Array | null

function createTestDatabase(
  dialect: Dialect,
  config: SchemaConfig,
  database: AuthOptions["database"],
  run: (statement: string) => Promise<Record<string, unknown>[]>,
  close: () => Promise<void>
): TestDatabase {
  const query = (statement: string) => run(toDialectStatement(statement, dialect, config))

  return {
    database,
    query,
    async count(table) {
      const [row] = await query(`SELECT count(*) AS count FROM ${table}`)
      return Number(row!.count)
    },
    async tables() {
      const rows = await run(
        dialect === "sqlite"
          ? "SELECT name FROM sqlite_master WHERE type = 'table'"
          : "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'"
      )

      return rows.map((row) => row.name as string).sort()
    },
    close
  }
}

interface SQLite {
  client: DatabaseSync
  all: (statement: string, params: unknown[]) => unknown[][]
  objects: (statement: string, params: unknown[]) => Record<string, unknown>[]
  transaction: <T>(run: () => T) => T
}

function createSQLite(
  config: SchemaConfig,
  createDatabase: (sqlite: SQLite) => AuthOptions["database"],
  foreignKeys = true
): Promise<TestDatabase> {
  const client = new DatabaseSync(":memory:", { enableForeignKeyConstraints: foreignKeys })
  client.exec(generateSQL({ ...config, dialect: "sqlite" }))

  const sqlite: SQLite = {
    client,
    all(statement, params) {
      const prepared = client.prepare(statement)
      prepared.setReturnArrays(true)
      return prepared.all(...(params as Param[])) as unknown as unknown[][]
    },
    objects: (statement, params) => client.prepare(statement).all(...(params as Param[])),
    transaction(run) {
      client.exec("BEGIN")

      try {
        const result = run()
        client.exec("COMMIT")
        return result
      } catch (error) {
        client.exec("ROLLBACK")
        throw error
      }
    }
  }

  return Promise.resolve(
    createTestDatabase(
      "sqlite",
      config,
      createDatabase(sqlite),
      async (statement) => sqlite.objects(statement, []),
      async () => client.close()
    )
  )
}

function getNames({ plural, camelCase }: SchemaConfig) {
  return { plural, camelCase }
}

export function createSQLiteDatabase(
  config: SchemaConfig,
  { foreignKeys = true }: { foreignKeys?: boolean } = {}
): Promise<TestDatabase> {
  return createSQLite(
    config,
    ({ all, transaction }) =>
      createAuthDatabase({
        ...getNames(config),
        query: async (statement, params) => all(statement, params),
        execute: async (statement, params) => all(statement, params),
        transaction: async (statements) =>
          transaction(() => statements.map(({ statement, params }) => all(statement, params)))
      }),
    foreignKeys
  )
}

export const createSQLiteDatabaseWithoutForeignKeys: CreateTestDatabase = (config) =>
  createSQLiteDatabase(config, { foreignKeys: false })

export const createDrizzleNodeSQLiteDatabase: CreateTestDatabase = (config) =>
  createSQLite(config, ({ client }) => ({
    db: drizzleNodeSQLite({ client }),
    ...getNames(config)
  }))

export const createDrizzleSQLiteProxyDatabase: CreateTestDatabase = (config) =>
  createSQLite(config, ({ all, objects, transaction }) => {
    const read = (statement: string, params: unknown[], rowMode?: "array" | "object") =>
      rowMode === "object" ? objects(statement, params) : all(statement, params)

    return {
      db: drizzleSQLiteProxy({
        all: async (statement: string, params: unknown[], rowMode?: "array" | "object") =>
          read(statement, params, rowMode) as any,
        get: async (statement: string, params: unknown[], rowMode?: "array" | "object") =>
          read(statement, params, rowMode)[0] as any,
        run: async (statement, params) => all(statement, params),
        batch: async (queries) =>
          transaction(() => queries.map(({ sql, params, rowMode }) => read(sql, params, rowMode)))
      }),
      ...getNames(config)
    }
  })

export const createDrizzleStableSQLiteProxyDatabase: CreateTestDatabase = (config) =>
  createSQLite(config, ({ all, transaction }) => ({
    db: drizzleStableSQLiteProxy(
      async (statement, params) => ({ rows: all(statement, params) }),
      async (queries) =>
        transaction(() => queries.map(({ sql, params }) => ({ rows: all(sql, params) })))
    ),
    ...getNames(config)
  }))

// Has the methods of a Cloudflare D1 binding that Drizzle and the library use.
export const createDrizzleD1Database: CreateTestDatabase = (config) =>
  createSQLite(config, ({ all, objects, transaction }) => {
    interface Statement {
      results(): Record<string, unknown>[]
    }

    const $client = {
      prepare: (statement: string) => ({
        bind: (...params: unknown[]) => ({
          results: () => objects(statement, params).map((row) => ({ ...row }))
        })
      }),
      batch: async (statements: Statement[]) =>
        transaction(() => statements.map((statement) => ({ results: statement.results() })))
    }

    const db = drizzleStableSQLiteProxy(async (statement, params) => ({
      rows: all(statement, params)
    }))

    return { db: Object.assign(db, { $client }), ...getNames(config) }
  })

let emptyPostgres: Promise<Blob> | null = null

// Loading a copy of an empty database is much faster than creating one.
async function createEmptyPostgres(): Promise<Blob> {
  const client = await PGlite.create()
  const data = await client.dumpDataDir("none")
  await client.close()
  return data
}

async function createPostgres(
  config: SchemaConfig,
  createDatabase: (client: PGlite) => AuthOptions["database"]
): Promise<TestDatabase> {
  // Real drivers return bigint columns as strings.
  const client = new PGlite({
    loadDataDir: await (emptyPostgres ??= createEmptyPostgres()),
    parsers: { [types.INT8]: (value) => value }
  })

  await client.exec(generateSQL({ ...config, dialect: "postgresql" }))

  return createTestDatabase(
    "postgresql",
    config,
    createDatabase(client),
    async (statement) => (await client.query<Record<string, unknown>>(statement)).rows,
    () => client.close()
  )
}

export const createDrizzlePostgresDatabase: CreateTestDatabase = (config) =>
  createPostgres(config, (client) => ({ db: drizzlePGlite({ client }), ...getNames(config) }))

export const createDrizzleStablePostgresDatabase: CreateTestDatabase = (config) =>
  createPostgres(config, (client) => ({ db: drizzleStablePGlite({ client }), ...getNames(config) }))
