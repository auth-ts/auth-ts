import { type AsyncAdapter, AsyncDatabase, Rows } from "@pilcrowjs/db-query"

export interface DatabaseStatement {
  statement: string
  params: unknown[]
}

export interface DatabaseAdapter extends AsyncAdapter<unknown> {
  transaction(statements: DatabaseStatement[]): Promise<unknown[][][]>
}

export class Database extends AsyncDatabase<unknown> {
  private transactionAdapter: DatabaseAdapter

  constructor(adapter: DatabaseAdapter) {
    super(adapter)
    this.transactionAdapter = adapter
  }

  public async transaction(statements: DatabaseStatement[]): Promise<Rows[]> {
    const results = await this.transactionAdapter.transaction(statements)
    return results.map((result) => new Rows(result))
  }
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

export async function cleanDatabase(database: Database): Promise<void> {
  const now = Date.now()
  const nowSeconds = Math.floor(now / 1000)

  await database.transaction([
    ...hourlySessionTables.map((table) => ({
      statement: `DELETE FROM ${table} WHERE createdAt <= ?`,
      params: [nowSeconds - 60 * 60]
    })),
    { statement: "DELETE FROM auth_session WHERE expiresAt <= ?", params: [nowSeconds] },
    {
      statement: "DELETE FROM rate_limit WHERE lastRefilledAt <= ?",
      params: [now - 24 * 60 * 60 * 1000]
    }
  ])
}
