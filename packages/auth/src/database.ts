import { type AsyncAdapter, AsyncDatabase, Rows } from "@pilcrowjs/db-query"

export interface DatabaseStatement {
  statement: string
  params: unknown[]
}

interface AuthDatabaseAdapter extends AsyncAdapter<unknown> {
  transaction(statements: DatabaseStatement[]): Promise<unknown[][][]>
}

export class AuthDatabase extends AsyncDatabase<unknown> {
  private transactionAdapter: AuthDatabaseAdapter

  constructor(adapter: AuthDatabaseAdapter) {
    super(adapter)
    this.transactionAdapter = adapter
  }

  public async transaction(statements: DatabaseStatement[]): Promise<Rows[]> {
    const results = await this.transactionAdapter.transaction(statements)
    return results.map((result) => new Rows(result))
  }
}

export function createAuthDatabase(adapter: AuthDatabaseAdapter): AuthDatabase {
  return new AuthDatabase({
    async query(statement, params) {
      const rows = await adapter.query(statement, params)
      return rows.map((row) => row.map(toValue))
    },
    async execute(statement, params) {
      return await adapter.execute(statement, params)
    },
    async transaction(statements) {
      const results = await adapter.transaction(statements)
      return results.map((rows) => rows.map((row) => row.map(toValue)))
    }
  })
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
    /UNIQUE constraint failed|FOREIGN KEY constraint failed/.test(error.message)
  )
}

const hourlySessionTables = [
  "signup_session",
  "passkey_signin_attempt",
  "email_code_signin_session",
  "identity_verification_session",
  "email_address_update_session",
  "passkey_registration_session",
  "passkey_deletion_session",
  "account_deletion_session",
  "password_update_session",
  "password_reset_session"
]

export async function cleanDatabase(database: AuthDatabase): Promise<void> {
  const now = Math.floor(Date.now() / 1000)

  await database.transaction([
    ...hourlySessionTables.map((table) => ({
      statement: `DELETE FROM ${table} WHERE createdAt <= ?`,
      params: [now - 60 * 60]
    })),
    { statement: "DELETE FROM auth_session WHERE expiresAt <= ?", params: [now] }
  ])
}

export async function cleanRateLimits(database: AuthDatabase): Promise<void> {
  await database.execute("DELETE FROM rate_limit WHERE lastRefilledAt <= ?", [
    Date.now() - 24 * 60 * 60 * 1000
  ])
}
