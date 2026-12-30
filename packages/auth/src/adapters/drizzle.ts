import type { KeyOfUnion, MakesUserIds } from "../client_types"
import type { DatabaseAdapter } from "../database_adapter"
import type { SQLStatement } from "../database_statements"
import { stripErrorParams } from "../error_redaction"
import type { IdOption } from "../ids"
import { checkAdapterSettings, checkMethods } from "../option_checks"
import { SQLDatabase, type SQLDriver, type SQLSettings } from "../sql_database"

export type { DatabaseAdapter } from "../database_adapter"

interface PostgresDatabase {
  execute(query: any): any
  transaction(run: (tx: any) => Promise<any>, config?: any): Promise<any>
  refreshMaterializedView: unknown
}

interface SQLiteDatabase {
  all(query: any): any
  run(query: any): any
  transaction(run: (tx: any) => any): any
}

interface Batch {
  batch(queries: any): Promise<any[]>
}

interface D1 extends Batch {
  prepare(statement: string): { bind(...params: unknown[]): unknown }
}

export interface DrizzleAdapterOptions extends SQLSettings {}

/** Connects your Drizzle connection, on SQLite, Cloudflare D1 or Postgres. */
export function drizzleAdapter(
  db: PostgresDatabase | SQLiteDatabase,
  options?: DrizzleAdapterOptions & { id?: undefined }
): DatabaseAdapter & {
  /** Whether the database makes the IDs of users, which decides what the client has to send. */
  readonly makesUserIds: false
}
// TypeScript only knows the parameter of an `id` function if `Id` has no default. That takes two signatures.
export function drizzleAdapter<
  DB extends PostgresDatabase | SQLiteDatabase,
  const Id extends IdOption | undefined
>(
  db: DB,
  options: DrizzleAdapterOptions & { id?: Id }
): DatabaseAdapter & {
  /** Whether the database makes the IDs of users, which decides what the client has to send. */
  readonly makesUserIds: MakesUserIds<
    Id,
    // Only Postgres makes UUIDs itself, and only its connection has execute.
    "integer" | ("execute" extends KeyOfUnion<DB> ? "uuid" : never)
  >
}

export function drizzleAdapter(
  db: PostgresDatabase | SQLiteDatabase,
  options: DrizzleAdapterOptions = {}
): DatabaseAdapter {
  checkAdapterSettings("drizzleAdapter", options, {
    id: null,
    plural: "switch",
    camelCase: "switch"
  })

  const [dialect, driver, isSerialized] = isPostgres(db)
    ? (["postgresql", createPostgresDriver(db), false] as const)
    : (["sqlite", ...createSQLiteDriver(db)] as const)

  return new SQLDatabase(
    {
      query: (statement, params) => withDriverError(driver.query(statement, params)),
      transaction: (statements) => withDriverError(driver.transaction(statements))
    },
    dialect,
    options,
    isSerialized
  )
}

// Throws for any other connection. MySQL also has execute, and would only fail at the first query.
function isPostgres(db: PostgresDatabase | SQLiteDatabase): db is PostgresDatabase {
  const connection = Object(db)
  const hasExecute = "execute" in connection

  checkMethods(
    "drizzleAdapter needs a Drizzle connection on SQLite or Postgres",
    connection,
    hasExecute
      ? ["execute", "transaction", "refreshMaterializedView"]
      : ["all", "run", "transaction"]
  )

  // These have the same methods. Drizzle's own `is` finds a class by this symbol too.
  const kind: unknown = connection.constructor?.[Symbol.for("drizzle:entityKind")]

  if (typeof kind === "string" && /Cockroach|Effect/.test(kind)) {
    throw new Error(`drizzleAdapter needs a Drizzle connection on SQLite or Postgres, not ${kind}`)
  }

  return hasExecute
}

function createPostgresDriver(db: PostgresDatabase): SQLDriver {
  return {
    query: async (statement, params) => toRows(await db.execute(toSQL({ statement, params }))),
    async transaction(statements) {
      if (hasBatch(db)) {
        const [, ...results] = await db.batch([
          db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"),
          ...statements.map((statement) => db.execute(toSQL(statement)))
        ])

        return results.map(toRows)
      }

      return await db.transaction(
        async (tx) => {
          const results: unknown[][][] = []

          for (const statement of statements) {
            results.push(toRows(await tx.execute(toSQL(statement))))
          }

          return results
        },
        { isolationLevel: "repeatable read" }
      )
    }
  }
}

// D1 runs a batch as one transaction, and nothing else at the same time. Other connections can have
// several transactions open at once.
function createSQLiteDriver(
  connection: SQLiteDatabase
): [driver: SQLDriver, isSerialized: boolean] {
  // withReplicas of Drizzle 0.45 leaves out batch. Everything here goes to the primary anyway.
  const db = "$primary" in connection ? (connection.$primary as SQLiteDatabase) : connection

  // Any other would commit its transaction before the changes in it have run.
  if (!hasBatch(db) && !("resultKind" in db && db.resultKind === "sync")) {
    throw new Error("Drizzle needs a SQLite connection that is synchronous or has batch")
  }

  const client = "$client" in db ? db.$client : null

  // Some drivers refuse to read the rows of a statement that has none.
  function run(database: SQLiteDatabase, statement: SQLStatement): unknown {
    return returnsRows(statement) ? database.all(toSQL(statement)) : database.run(toSQL(statement))
  }

  const driver: SQLDriver = {
    async query(statement, params) {
      const result = await run(db, { statement, params })
      return returnsRows({ statement, params }) ? toRows(result) : []
    },
    async transaction(statements) {
      if (isD1(client)) {
        // Drizzle's own batch cannot send raw queries with parameters to D1.
        const results = await client.batch(
          statements.map(({ statement, params }) => client.prepare(statement).bind(...params))
        )

        return results.map(({ results }) => toRows(results))
      }

      const results = hasBatch(db)
        ? await db.batch(statements.map((statement) => run(db, statement)))
        : await db.transaction((tx) => statements.map((statement) => run(tx, statement)))

      return statements.map((statement, index) =>
        returnsRows(statement) ? toRows(results[index]) : []
      )
    }
  }

  return [driver, isD1(client)]
}

// Drizzle's own errors list the query's parameters, which must not reach the logs.
async function withDriverError<T>(result: Promise<T>): Promise<T> {
  try {
    return await result
  } catch (error) {
    const unwrapped =
      error instanceof Error && "params" in error && error.cause !== undefined ? error.cause : error

    throw stripErrorParams(unwrapped)
  }
}

function hasBatch<T extends object>(db: T): db is T & Batch {
  return "batch" in db && typeof db.batch === "function"
}

function isD1(client: any): client is D1 {
  return typeof client?.batch === "function" && typeof client.prepare === "function"
}

function returnsRows({ statement }: SQLStatement): boolean {
  return /^SELECT\b|\bRETURNING\b/.test(statement)
}

// Drizzle only calls these two methods on a raw query, so drizzle-orm is not needed here.
function toSQL({ statement, params }: SQLStatement): unknown {
  const query = { getSQL: () => query, toQuery: () => ({ sql: statement, params }) }
  return query
}

function toRows(result: unknown): unknown[][] {
  const rows = Array.isArray(result) ? result : (result as { rows: unknown[] }).rows
  return rows.map((row) => (Array.isArray(row) ? row : Object.values(row as object)))
}
