import { type AsyncAdapter, AsyncDatabase, Row, Rows } from "@pilcrowjs/db-query"
import {
  type AuthDatabaseNames,
  type Dialect,
  quoteName,
  renameColumn,
  renameTable,
  toDialectStatement
} from "./database_names"
import type { SharedServer } from "./server"
import {
  createAuthSessionVerificationsCondition,
  createVerificationDeletionStatement
} from "./verification"

export interface DatabaseStatement {
  statement: string
  params: unknown[]
}

export interface AuthDatabaseAdapter extends AsyncAdapter<unknown> {
  transaction(statements: DatabaseStatement[]): Promise<unknown[][][]>
}

class AuthRow extends Row {
  // Postgres drivers return bigint columns as strings.
  public override number(index: number): number {
    const value = this.get(index)
    return typeof value === "string" ? Number(value) : super.number(index)
  }
}

class AuthRows extends Rows {
  private rows: unknown[][]

  constructor(rows: unknown[][]) {
    super(rows)
    this.rows = rows
  }

  public override *[Symbol.iterator](): Iterator<Row> {
    for (const row of this.rows) {
      yield new AuthRow(row)
    }
  }
}

export class AuthDatabase extends AsyncDatabase<unknown> {
  public readonly dialect: Dialect
  public readonly names: AuthDatabaseNames
  private authAdapter: AuthDatabaseAdapter

  constructor(adapter: AuthDatabaseAdapter, dialect: Dialect, names: AuthDatabaseNames) {
    super(adapter)
    this.authAdapter = adapter
    this.dialect = dialect
    this.names = names
  }

  public override async query(statement: string, params: unknown[]): Promise<Rows> {
    return new AuthRows(await this.authAdapter.query(statement, params))
  }

  public override async queryOne(statement: string, params: unknown[]): Promise<Row | null> {
    const [row] = await this.authAdapter.query(statement, params)
    return row === undefined ? null : new AuthRow(row)
  }

  public async transaction(statements: DatabaseStatement[]): Promise<Rows[]> {
    const results = await this.authAdapter.transaction(statements)
    return results.map((result) => new AuthRows(result))
  }
}

export interface AuthDatabaseOptions extends AuthDatabaseAdapter, AuthDatabaseNames {
  dialect?: Dialect
}

export function createAuthDatabase(options: AuthDatabaseOptions): AuthDatabase {
  const { dialect = "sqlite", plural = false, camelCase = false } = options
  const names = { plural, camelCase }

  const adapter: AuthDatabaseAdapter = {
    async query(statement, params) {
      const rows = await options.query(toDialectStatement(statement, dialect, names), params)
      return rows.map((row) => row.map(toValue))
    },
    async execute(statement, params) {
      return await options.execute(toDialectStatement(statement, dialect, names), params)
    },
    async transaction(statements) {
      const results = await retryConflicts(() =>
        options.transaction(
          statements.map(({ statement, params }) => ({
            statement: toDialectStatement(statement, dialect, names),
            params
          }))
        )
      )

      return results.map((rows) => rows.map((row) => row.map(toValue)))
    }
  }

  return new AuthDatabase(adapter, dialect, names)
}

// Postgres undoes a transaction that changes the same row as another one, or that waits for one
// that is waiting for it, and expects a retry.
async function retryConflicts<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run()
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code

      if (attempt === 5 || (code !== "40001" && code !== "40P01")) {
        throw error
      }
    }
  }
}

function toValue(value: unknown): unknown {
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value)
  }

  if (Array.isArray(value)) {
    return Uint8Array.from(value as number[])
  }

  return value
}

export function isConstraintError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /UNIQUE constraint failed|FOREIGN KEY constraint failed|violates unique constraint|violates foreign key constraint/.test(
      error.message
    )
  )
}

export async function checkColumnExists(
  database: AuthDatabase,
  table: string,
  column: string
): Promise<boolean> {
  // Names in capitals aren't renamed.
  const row = await database.queryOne(
    database.dialect === "postgresql"
      ? "SELECT 1 FROM PG_ATTRIBUTE WHERE ATTRELID = TO_REGCLASS(?) AND ATTNAME = ?"
      : "SELECT 1 FROM PRAGMA_TABLE_INFO(?) WHERE NAME = ?",
    [
      quoteName(renameTable(table, database.names), database.dialect),
      renameColumn(column, database.names)
    ]
  )

  return row !== null
}

export async function cleanDatabase(server: SharedServer): Promise<void> {
  const now = Math.floor(Date.now() / 1000)

  const expiredAuthSessions = "SELECT session.id FROM session WHERE session.expires_at <= ?"

  await server.database.transaction([
    createVerificationDeletionStatement(
      // Turning allowRememberDevice off and on again shouldn't bring them back.
      `verification.expires_at <= ? ${server.allowRememberDevice ? "" : "OR verification.action = 'remembered_device'"} OR ${createAuthSessionVerificationsCondition(expiredAuthSessions)}`,
      [now, now, now]
    ),
    { statement: "DELETE FROM session WHERE expires_at <= ?", params: [now] }
  ])
}

export async function cleanRateLimits(database: AuthDatabase): Promise<void> {
  await database.execute("DELETE FROM rate_limit WHERE last_refilled_at <= ?", [
    Date.now() - 24 * 60 * 60 * 1000
  ])
}
