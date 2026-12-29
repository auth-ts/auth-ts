import { type AuthDatabase, type AuthDatabaseDriver, createAuthDatabase } from "./database"
import type { AuthDatabaseNames } from "./database_names"
import type { DatabaseStatement } from "./database_statements"
import { stripErrorParams } from "./error_redaction"
import type { IdOption } from "./ids"
import { checkMethods } from "./option_checks"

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
  const isPostgres = isPostgresDatabase(db)
  const driver = isPostgres ? createPostgresDriver(db) : createSQLiteDriver(db)

  return createAuthDatabase({
    ...options,
    dialect: isPostgres ? "postgresql" : "sqlite",
    query: (statement, params) => withDriverError(driver.query(statement, params)),
    transaction: (statements) => withDriverError(driver.transaction(statements))
  })
}

// Only Postgres has execute. A wrapper can have it as undefined.
function isPostgresDatabase(db: PostgresDatabase | SQLiteDatabase): db is PostgresDatabase {
  return "execute" in Object(db) && (db as PostgresDatabase).execute !== undefined
}

const notDrizzle = "database.db must be your Drizzle connection"

function createPostgresDriver(db: PostgresDatabase): AuthDatabaseDriver {
  const batches = hasBatch(db)
  checkMethods(notDrizzle, db, batches ? ["execute"] : ["execute", "transaction"])

  return {
    query: async (statement, params) => toRows(await db.execute(toSQL({ statement, params }))),
    async transaction(statements) {
      if (batches) {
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
  const d1 = getD1(db)
  const batches = d1 === null && hasBatch(db)

  checkMethods(
    notDrizzle,
    db,
    d1 !== null || batches ? ["all", "run"] : ["all", "run", "transaction"]
  )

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
      if (d1 !== null) {
        // Drizzle's own batch cannot send raw queries with parameters to D1.
        const results = await d1.batch(
          statements.map(({ statement, params }) => d1.prepare(statement).bind(...params))
        )

        return results.map(({ results }) => toRows(results))
      }

      const results = batches
        ? await db.batch(statements.map((statement) => run(db, statement)))
        : await db.transaction((tx) => statements.map((statement) => run(tx, statement)))

      return statements.map((statement, index) =>
        returnsRows(statement) ? toRows(results[index]) : []
      )
    }
  }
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
  return typeof Object(db).batch === "function"
}

function getD1(db: object): D1 | null {
  const client = Object(db).$client
  return typeof client?.batch === "function" && typeof client.prepare === "function" ? client : null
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
