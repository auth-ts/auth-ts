import { type AuthDatabase, type AuthDatabaseDriver, createAuthDatabase } from "./database"
import type { AuthDatabaseNames } from "./database_names"
import type { DatabaseStatement } from "./database_statements"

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
  const driver = isPostgres ? createPostgresDriver(db) : createSQLiteDriver(db)

  return createAuthDatabase({
    ...names,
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

function stripErrorParams(error: unknown): unknown {
  if (!hasParamsInChain(error)) {
    return error
  }

  return cloneWithoutParams(error, new Map())
}

function hasParamsInChain(error: unknown): boolean {
  const visited = new Set<object>()
  let current: unknown = error

  while (typeof current === "object" && current !== null && !visited.has(current)) {
    visited.add(current)

    if ("params" in current) {
      return true
    }

    current = "cause" in current ? (current as { cause?: unknown }).cause : undefined
  }

  return false
}

function cloneWithoutParams(error: unknown, clones: Map<object, unknown>): unknown {
  if (typeof error !== "object" || error === null) {
    return error
  }

  if (clones.has(error)) {
    return clones.get(error)
  }

  if (error instanceof Error) {
    const sanitized = new Error(error.message)
    clones.set(error, sanitized)
    sanitized.name = error.name

    if (error.stack !== undefined) {
      sanitized.stack = error.stack
    }

    if ("cause" in error && error.cause !== undefined) {
      Object.defineProperty(sanitized, "cause", {
        value: cloneWithoutParams(error.cause, clones),
        writable: true,
        enumerable: false,
        configurable: true
      })
    }

    for (const key of Object.keys(error)) {
      if (key !== "params" && key !== "cause") {
        ;(sanitized as unknown as Record<string, unknown>)[key] = (
          error as unknown as Record<string, unknown>
        )[key]
      }
    }

    if ("code" in error && !("code" in sanitized)) {
      ;(sanitized as unknown as Record<string, unknown>).code = (
        error as unknown as Record<string, unknown>
      ).code
    }

    if ("errno" in error && !("errno" in sanitized)) {
      ;(sanitized as unknown as Record<string, unknown>).errno = (
        error as unknown as Record<string, unknown>
      ).errno
    }

    return sanitized
  }

  const sanitized: Record<string, unknown> = {}
  clones.set(error, sanitized)

  for (const key of Object.keys(error)) {
    if (key !== "params") {
      sanitized[key] =
        key === "cause"
          ? cloneWithoutParams((error as Record<string, unknown>).cause, clones)
          : (error as Record<string, unknown>)[key]
    }
  }

  if ("cause" in error && error.cause !== undefined && !("cause" in sanitized)) {
    sanitized.cause = cloneWithoutParams((error as { cause?: unknown }).cause, clones)
  }

  if ("code" in error && !("code" in sanitized)) {
    sanitized.code = (error as Record<string, unknown>).code
  }

  if ("errno" in error && !("errno" in sanitized)) {
    sanitized.errno = (error as Record<string, unknown>).errno
  }

  return sanitized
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
