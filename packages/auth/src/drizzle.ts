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

function stripErrorParams(error: unknown, seen = new Set<unknown>()): unknown {
  if (typeof error !== "object" || error === null || seen.has(error)) {
    return error
  }

  seen.add(error)

  let sanitizedCause: unknown
  let causeReplaced = false

  if ("cause" in error && error.cause !== undefined) {
    sanitizedCause = stripErrorParams(error.cause, seen)

    if (sanitizedCause !== error.cause) {
      const causeDescriptor = Object.getOwnPropertyDescriptor(error, "cause")

      if (causeDescriptor?.writable) {
        ;(error as { cause?: unknown }).cause = sanitizedCause
      } else {
        causeReplaced = true
      }
    }
  }

  if ("params" in error) {
    const descriptor = Object.getOwnPropertyDescriptor(error, "params")

    if (descriptor?.configurable) {
      delete (error as { params?: unknown }).params
    }
  }

  if (!("params" in error) && !causeReplaced) {
    return error
  }

  if (error instanceof Error) {
    const sanitized = new Error(
      error.message,
      causeReplaced ? { cause: sanitizedCause } : undefined
    )

    sanitized.name = error.name

    if (error.stack !== undefined) {
      sanitized.stack = error.stack
    }

    for (const key of Object.keys(error)) {
      if (key !== "params" && !(causeReplaced && key === "cause")) {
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

  for (const key of Object.keys(error)) {
    if (key !== "params") {
      sanitized[key] =
        causeReplaced && key === "cause" ? sanitizedCause : (error as Record<string, unknown>)[key]
    }
  }

  if (causeReplaced && !("cause" in sanitized)) {
    sanitized.cause = sanitizedCause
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
