import { DatabaseSync } from "node:sqlite"
import type { PGlite } from "@electric-sql/pglite"
import { drizzle as drizzleNodeSQLite } from "drizzle-orm/node-sqlite"
import { drizzle as drizzlePGlite } from "drizzle-orm/pglite"
import { drizzle as drizzleSQLiteProxy } from "drizzle-orm/sqlite-proxy"
import { drizzle as drizzleStablePGlite } from "drizzle-orm-stable/pglite"
import { drizzle as drizzleStableSQLiteProxy } from "drizzle-orm-stable/sqlite-proxy"
import type { VerifyingAction } from "../../src/action_definitions"
import { type AuthOptions, createAuthDatabase } from "../../src/index"
import {
  type DatabaseAdapter,
  parent,
  relatedVerificationActions,
  type TableName
} from "../../src/database_adapter"
import { type Dialect, toCamelCase } from "../../src/database_names"
import { toDialectStatement } from "../../src/database_statements"
import { generateSQL, type SchemaOptions } from "../../src/schema"
import { type IdColumns, type IdOption, resolveIds } from "../../src/ids"
import { openPostgres } from "./postgres"

export type SchemaConfig = Omit<SchemaOptions, "dialect" | "ids"> & { id?: IdOption | undefined }

// Runs a test that doesn't choose the IDs with these instead, such as AUTH_TEST_ID=integer.
const { AUTH_TEST_ID: defaultId } = process.env as { AUTH_TEST_ID?: "integer" | "uuid" }

export function createSchemaSQL(
  { id = defaultId, ...config }: SchemaConfig,
  dialect: Dialect
): string {
  return generateSQL({ ...config, dialect, ids: resolveIds(id, dialect) })
}

export interface TestDatabase {
  ids: IdColumns
  database: AuthOptions["database"]
  query(statement: string): Promise<Record<string, unknown>[]>
  count(table: string): Promise<number>
  countOperations(...operations: Operation[]): Promise<number>
  // Rows left behind by the verification they belonged to.
  countOrphans(): Promise<number>
  tables(): Promise<string[]>
  close(): Promise<void>
}

export type Operation =
  | VerifyingAction
  | "signup"
  | "email_code_signin"
  | "phone_code_signin"
  | "passkey_signin"
  | "oauth_signin"
  | "password_reset"
  | "account_recovery"
  | "remembered_device"
  | "identity_verification"
  | "two_factor_verification"

const operations: Record<Operation, string[]> = {
  signup: ["signup", "phone_number_signup"],
  email_code_signin: ["email_code_signin"],
  phone_code_signin: ["phone_code_signin"],
  passkey_signin: ["passkey_signin"],
  oauth_signin: ["oauth_signin"],
  password_reset: [
    "password_reset",
    "username_password_reset",
    "phone_number_password_reset",
    "username_phone_number_password_reset"
  ],
  account_recovery: ["account_recovery"],
  remembered_device: ["remembered_device"],
  identity_verification: ["identity_verification"],
  two_factor_verification: ["two_factor_verification"],
  two_factor_registration: ["two_factor_registration"],
  two_factor_deletion: ["two_factor_deletion"],
  account_deletion: ["account_deletion"],
  application_action: ["application"],
  session_deletion: ["session_deletion", "other_sessions_deletion"],
  email_address_update: ["email_address_update"],
  oauth_account_connection: ["oauth_account_connection"],
  oauth_account_disconnection: ["oauth_account_disconnection"],
  passkey_deletion: ["passkey_deletion"],
  passkey_only_update: ["passkey_only_update", "passkey_only_removal"],
  passkey_registration: ["passkey_registration"],
  password_update: ["password_update", "initial_password_update"],
  phone_number_update: ["phone_number_update"],
  recovery_code_generation: ["recovery_code_generation"],
  username_update: ["username_update"]
}

// Everything a signed-in user can have unfinished, and how they confirm it's them.
export const accountOperations: Operation[] = [
  "account_deletion",
  "application_action",
  "session_deletion",
  "email_address_update",
  "identity_verification",
  "oauth_account_connection",
  "oauth_account_disconnection",
  "passkey_deletion",
  "passkey_only_update",
  "passkey_registration",
  "password_update",
  "phone_number_update",
  "recovery_code_generation",
  "username_update"
]

export function createOperationCondition(...names: Operation[]): string {
  const actions = names.flatMap((name) => operations[name]).map((action) => `'${action}'`)
  return `action IN (${actions.join(", ")})`
}

const relatedRows = `(action LIKE 'identity_verification%'
OR action LIKE '%\\_code' ESCAPE '\\'
OR action = 'password_reset_two_factor'
OR (action = 'two_factor_verification' AND identifier = 'password_reset' AND target_id IS NOT NULL))`

export type CreateTestDatabase = (config: SchemaConfig) => Promise<TestDatabase>

type Param = string | number | Uint8Array | null

export function createTestDatabase(
  dialect: Dialect,
  config: SchemaConfig,
  database: AuthOptions["database"],
  run: (statement: string) => Promise<Record<string, unknown>[]>,
  close: () => Promise<void>
): TestDatabase {
  // The library always has IDs as text.
  const toTextIds = (row: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(row).map(([name, value]) => [
        name,
        /^id$|(_i|I)d$/.test(name) && typeof value === "number" ? String(value) : value
      ])
    )

  const query = async (statement: string) =>
    (await run(toDialectStatement(statement, dialect, config))).map(toTextIds)

  return {
    ids: resolveIds(config.id ?? defaultId, dialect),
    database,
    query,
    async count(table) {
      const [row] = await query(`SELECT count(*) AS count FROM ${table}`)
      return Number(row!.count)
    },
    async countOperations(...names) {
      const [row] = await query(
        `SELECT count(*) AS count FROM verification WHERE ${createOperationCondition(...names)}`
      )

      return Number(row!.count)
    },
    async countOrphans() {
      const [row] = await query(
        `SELECT count(*) AS count FROM verification WHERE ${relatedRows} AND NOT EXISTS (SELECT 1 FROM verification AS parent WHERE CAST(parent.id AS TEXT) = verification.target_id)`
      )

      return Number(row!.count)
    },
    async tables() {
      const rows = await run(
        dialect === "sqlite"
          ? "SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'sqlite_sequence'"
          : "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'"
      )

      return rows.map((row) => row.name as string).sort()
    },
    close
  }
}

// Reads what the tests check through the adapter.
export function createDocumentTestDatabase(
  database: DatabaseAdapter,
  close: () => Promise<void>
): TestDatabase {
  return {
    ids: resolveIds(database.id),
    database,
    async query() {
      throw new Error("not an SQL database")
    },
    count: async (table) => await database.count(toCamelCase(table) as TableName, { where: {} }),
    countOperations: async (...names) =>
      await database.count("verification", {
        where: { action: { in: names.flatMap((name) => operations[name]) } }
      }),
    async countOrphans() {
      const verifications = await database.findMany("verification", {
        where: { action: { in: relatedVerificationActions } },
        include: {
          owner: { table: "verification", where: { id: parent("targetId") }, select: ["id"] }
        },
        select: ["action", "targetId"]
      })

      // Signing in with a password needs no other verification.
      return verifications.filter(({ owner, targetId }) => owner === null && targetId !== null)
        .length
    },
    tables: async () => ["session", "verification"],
    close
  }
}

interface SQLite {
  client: DatabaseSync
  all: (statement: string, params: unknown[]) => unknown[][]
  objects: (statement: string, params: unknown[]) => Record<string, unknown>[]
  transaction: <T>(run: () => T) => T
}

// The most that Cloudflare D1 allows.
function checkParamCount(params: unknown[]): void {
  if (params.length > 100) {
    throw new Error("too many SQL variables")
  }
}

function createSQLite(
  config: SchemaConfig,
  createDatabase: (sqlite: SQLite) => AuthOptions["database"],
  foreignKeys = true
): Promise<TestDatabase> {
  const client = new DatabaseSync(":memory:", { enableForeignKeyConstraints: foreignKeys })
  client.exec(createSchemaSQL(config, "sqlite"))

  const sqlite: SQLite = {
    client,
    all(statement, params) {
      checkParamCount(params)
      const prepared = client.prepare(statement)
      prepared.setReturnArrays(true)
      return prepared.all(...(params as Param[])) as unknown as unknown[][]
    },
    objects(statement, params) {
      checkParamCount(params)
      return client.prepare(statement).all(...(params as Param[]))
    },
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

export function getDatabaseOptions({
  plural,
  camelCase,
  id = defaultId
}: SchemaConfig): Pick<SchemaConfig, "plural" | "camelCase" | "id"> {
  return { plural, camelCase, id }
}

export function createSQLiteDatabase(
  config: SchemaConfig,
  { foreignKeys = true }: { foreignKeys?: boolean } = {}
): Promise<TestDatabase> {
  return createSQLite(
    config,
    ({ all, transaction }) =>
      createAuthDatabase({
        ...getDatabaseOptions(config),
        query: async (statement, params) => all(statement, params),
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
    ...getDatabaseOptions(config)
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
      ...getDatabaseOptions(config)
    }
  })

export const createDrizzleStableSQLiteProxyDatabase: CreateTestDatabase = (config) =>
  createSQLite(config, ({ all, transaction }) => ({
    db: drizzleStableSQLiteProxy(
      async (statement, params) => ({ rows: all(statement, params) }),
      async (queries) =>
        transaction(() => queries.map(({ sql, params }) => ({ rows: all(sql, params) })))
    ),
    ...getDatabaseOptions(config)
  }))

// A wrapper that leaves out batch, so the changes go through an asynchronous transaction.
const withoutBatch =
  (createDatabase: CreateTestDatabase): CreateTestDatabase =>
  async (config) => {
    const created = await createDatabase(config)
    Object.assign((created.database as { db: object }).db, { batch: undefined })
    return created
  }

export const createDrizzleTransactionDatabase: CreateTestDatabase = withoutBatch(
  createDrizzleSQLiteProxyDatabase
)

export const createDrizzleStableTransactionDatabase: CreateTestDatabase = withoutBatch(
  createDrizzleStableSQLiteProxyDatabase
)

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

    return { db: Object.assign(db, { $client }), ...getDatabaseOptions(config) }
  })

async function createPostgres(
  config: SchemaConfig,
  createDatabase: (client: PGlite) => AuthOptions["database"]
): Promise<TestDatabase> {
  const { client, close } = await openPostgres()
  await client.exec(createSchemaSQL(config, "postgresql"))

  return createTestDatabase(
    "postgresql",
    config,
    createDatabase(client),
    async (statement) => (await client.query<Record<string, unknown>>(statement)).rows,
    close
  )
}

export const createDrizzlePostgresDatabase: CreateTestDatabase = (config) =>
  createPostgres(config, (client) => ({
    db: drizzlePGlite({ client }),
    ...getDatabaseOptions(config)
  }))

export const createDrizzleStablePostgresDatabase: CreateTestDatabase = (config) =>
  createPostgres(config, (client) => ({
    db: drizzleStablePGlite({ client }),
    ...getDatabaseOptions(config)
  }))
