import { type AuthDatabase, type AuthDatabaseDriver, createAuthDatabase } from "./database"
import type { AuthDatabaseNames } from "./database_names"
import type { DatabaseStatement } from "./database_statements"
import { stripErrorParams } from "./error_redaction"
import type { IdOption } from "./ids"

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
  const isPostgres = "execute" in db
  const driver = isPostgres ? createPostgresDriver(db) : createSQLiteDriver(db)

  return createAuthDatabase({
    ...options,
    dialect: isPostgres ? "postgresql" : "sqlite",
    query: (statement, params) => withDriverError(driver.query(statement, params)),
    transaction: (statements) => withDriverError(driver.transaction(statements))
  })
}

function createPostgresDriver(db: PostgresDatabase): AuthDatabaseDriver {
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

function createSQLiteDriver(db: SQLiteDatabase): AuthDatabaseDriver {
  // Some drivers refuse to read the rows of a statement that has none.
  function run(database: SQLiteDatabase, statement: DatabaseStatement): unknown {
    return returnsRows(statement) ? database.all(toSQL(statement)) : database.run(toSQL(statement))
  }

  return {
    async query(statement, params) {
      const result = await run(db, { statement, params })
      return returnsRows({ statement, params }) ? toRows(result) : []
    },
    async transaction(statements) {
      const client = "$client" in db ? db.$client : null

      if (isD1(client)) {
        // Drizzle's own batch cannot send raw queries with parameters to D1.
        const results = await client.batch(
          statements.map(({ statement, params }) => client.prepare(statement).bind(...params))
        )

        return results.map(({ results }) => toRows(results))
      }

      const results = hasBatch(db)
        ? await db.batch(statements.map((statement) => run(db, statement)))
        : await db.transaction((tx) =>
            runInOrder(statements.map((statement) => () => run(tx, statement)))
          )

      return statements.map((statement, index) =>
        returnsRows(statement) ? toRows(results[index]) : []
      )
    }
  }
}

// A synchronous driver can't take a promise. Others commit as soon as this is done, and Drizzle only runs
// their queries once they're awaited.
function runInOrder(queries: (() => unknown)[]): unknown[] | Promise<unknown[]> {
  const [first, ...rest] = queries
  const result = first?.()

  if (typeof (result as PromiseLike<unknown> | undefined)?.then !== "function") {
    return first === undefined ? [] : [result, ...rest.map((query) => query())]
  }

  return (async () => {
    const results = [await result]

    for (const query of rest) {
      results.push(await query())
    }

    return results
  })()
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
  return "batch" in db
}

function isD1(client: any): client is D1 {
  return typeof client?.batch === "function" && typeof client.prepare === "function"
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
