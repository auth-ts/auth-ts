import { type AuthDatabase, type AuthDatabaseDriver, createAuthDatabase } from "./database"
import type { AuthDatabaseNames } from "./database_names"
import type { DatabaseStatement } from "./database_statements"
import { stripErrorParams } from "./error_redaction"
import { getMethod } from "./feature_options"
import type { IdOption } from "./ids"

interface Batch {
  batch(queries: any): Promise<any[]>
}

interface D1 {
  batch(statements: any): Promise<any[]>
  prepare(statement: string): { bind(...params: any[]): unknown }
}

type PostgresDatabase = {
  execute(query: any): any
  refreshMaterializedView: unknown
} & (Batch | { transaction(run: (tx: any) => Promise<any>, config?: any): Promise<any> })

interface SQLiteQueries {
  all(query: any): any
  run(query: any): any
}

type SQLiteDatabase = SQLiteQueries &
  (Batch | { $client: D1 } | { transaction(run: (tx: any) => any): any })

export interface DrizzleDatabaseOptions extends AuthDatabaseNames {
  /** Your Drizzle connection, on SQLite or Postgres. */
  db: PostgresDatabase | SQLiteDatabase
  /**
   * Who makes the IDs: `"integer"`, `"uuid"` or your own function, for every table or for each.
   * Random strings by default. Generate the tables again before you use another one.
   */
  id?: IdOption
}

export function createDrizzleAuthDatabase({
  db,
  ...options
}: DrizzleDatabaseOptions): AuthDatabase {
  // Only Postgres has execute.
  const execute = "execute" in Object(db) ? getMethod(db, "execute") : null
  const isPostgres = execute !== null
  const driver = isPostgres ? createPostgresDriver(db, execute) : createSQLiteDriver(db)

  return createAuthDatabase({
    ...options,
    dialect: isPostgres ? "postgresql" : "sqlite",
    query: (statement, params) => withDriverError(driver.query(statement, params)),
    transaction: (statements) => withDriverError(driver.transaction(statements))
  })
}

function getRequiredMethod(db: object, name: string): (...args: any[]) => any {
  const method = getMethod(db, name)

  if (method === null) {
    throw new Error(`database.db must be your Drizzle connection, but it has no ${name} function`)
  }

  return method
}

function createPostgresDriver(db: object, execute: (query: unknown) => any): AuthDatabaseDriver {
  const batch = getMethod(db, "batch")
  const transaction = batch === null ? getRequiredMethod(db, "transaction") : null

  return {
    query: async (statement, params) => toRows(await execute(toSQL({ statement, params }))),
    async transaction(statements) {
      if (transaction === null) {
        const [, ...results] = await batch!([
          execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"),
          ...statements.map((statement) => execute(toSQL(statement)))
        ])

        return results.map(toRows)
      }

      return await transaction(
        async (tx: PostgresDatabase) => {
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

function createSQLiteDriver(db: object): AuthDatabaseDriver {
  const queries = { all: getRequiredMethod(db, "all"), run: getRequiredMethod(db, "run") }
  const d1 = getD1(db)
  const batch = getMethod(db, "batch")
  const transaction = d1 === null && batch === null ? getRequiredMethod(db, "transaction") : null

  return {
    async query(statement, params) {
      const result = await runSQLite(queries, { statement, params })
      return returnsRows({ statement, params }) ? toRows(result) : []
    },
    async transaction(statements) {
      if (d1 !== null) {
        // Drizzle's own batch cannot send raw queries with parameters to D1.
        const results = await d1.batch(
          statements.map(({ statement, params }) => d1.prepare(statement).bind(...params))
        )

        return results.map(({ results }) => toRows(results))
      }

      const results: unknown[] =
        transaction === null
          ? await batch!(statements.map((statement) => runSQLite(queries, statement)))
          : await transaction((tx: SQLiteQueries) => runInOrder(tx, statements))

      return statements.map((statement, index) =>
        returnsRows(statement) ? toRows(results[index]) : []
      )
    }
  }
}

// Some drivers refuse to read the rows of a statement that has none.
function runSQLite(queries: SQLiteQueries, statement: DatabaseStatement): unknown {
  return returnsRows(statement) ? queries.all(toSQL(statement)) : queries.run(toSQL(statement))
}

// A synchronous driver can't take a promise. Any other commits as soon as this is done, and Drizzle only
// runs a query of one when it's awaited.
function runInOrder(
  tx: SQLiteQueries,
  statements: DatabaseStatement[]
): unknown[] | Promise<unknown[]> {
  const results: unknown[] = []

  async function runRest(first: unknown, rest: DatabaseStatement[]): Promise<unknown[]> {
    results.push(await first)

    for (const statement of rest) {
      results.push(await runSQLite(tx, statement))
    }

    return results
  }

  for (const [index, statement] of statements.entries()) {
    const result = runSQLite(tx, statement)

    if (getMethod(result, "then") !== null) {
      return runRest(result, statements.slice(index + 1))
    }

    results.push(result)
  }

  return results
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

function getD1(db: object): D1 | null {
  const { $client: client } = db as { $client?: unknown }
  const batch = getMethod(client, "batch")
  const prepare = getMethod(client, "prepare")
  return batch === null || prepare === null ? null : { batch, prepare }
}

function returnsRows({ statement }: DatabaseStatement): boolean {
  return /^SELECT\b|\bRETURNING\b/.test(statement)
}

// Drizzle only calls these two methods on a raw query, so drizzle-orm is not needed here.
function toSQL({ statement, params }: DatabaseStatement): unknown {
  const query = { getSQL: () => query, toQuery: () => ({ sql: statement, params }) }
  return query
}

function toRows(result: unknown): unknown[][] {
  const rows = Array.isArray(result) ? result : (result as { rows: unknown[] }).rows
  return rows.map((row) => (Array.isArray(row) ? row : Object.values(row as object)))
}
