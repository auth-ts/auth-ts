import {
  type AuthDatabase,
  type AuthDatabaseAdapter,
  createAuthDatabase,
  type DatabaseStatement
} from "./database"
import type { AuthDatabaseNames } from "./database_names"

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
  db: PostgresDatabase | SQLiteDatabase
}

export function createDrizzleAuthDatabase({ db, ...names }: DrizzleDatabaseOptions): AuthDatabase {
  const isPostgres = "execute" in db
  const adapter = isPostgres ? createPostgresAdapter(db) : createSQLiteAdapter(db)
  return createAuthDatabase({
    ...names,
    dialect: isPostgres ? "postgresql" : "sqlite",
    query: (statement, params) => withDriverError(adapter.query(statement, params)),
    execute: (statement, params) => withDriverError(adapter.execute(statement, params)),
    transaction: (statements) => withDriverError(adapter.transaction(statements))
  })
}

function createPostgresAdapter(db: PostgresDatabase): AuthDatabaseAdapter {
  return {
    query: async (statement, params) => toRows(await db.execute(toSQL({ statement, params }))),
    execute: async (statement, params) => await db.execute(toSQL({ statement, params })),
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

function createSQLiteAdapter(db: SQLiteDatabase): AuthDatabaseAdapter {
  function run(database: SQLiteDatabase, statement: DatabaseStatement): unknown {
    return returnsRows(statement) ? database.all(toSQL(statement)) : database.run(toSQL(statement))
  }

  return {
    query: async (statement, params) => toRows(await run(db, { statement, params })),
    execute: async (statement, params) => await run(db, { statement, params }),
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
    throw error instanceof Error && "params" in error ? error.cause : error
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
