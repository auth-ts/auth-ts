import { type AsyncAdapter, AsyncDatabase, Rows } from "@pilcrowjs/db-query"
import type { SharedServer } from "./server"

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

const hourlySessionTables = [
  "signup_session",
  "email_address_update_session",
  "account_deletion_session"
]
const passwordSessionTables = ["password_update_session", "password_reset_session"]
const passkeySessionTables = [
  "passkey_signin_attempt",
  "passkey_registration_session",
  "passkey_deletion_session"
]
const emailCodeSessionTables = ["email_code_signin_session"]
const identityVerificationSessionTables = ["identity_verification_session"]

export interface AuthDatabaseOptions extends AuthDatabaseAdapter {
  plural?: boolean
  camelCase?: boolean
}

const tables = new Set([
  "user",
  "passkey",
  "auth_session",
  "rate_limit",
  ...hourlySessionTables,
  ...passwordSessionTables,
  ...passkeySessionTables,
  ...emailCodeSessionTables,
  ...identityVerificationSessionTables
])

export function createAuthDatabase(options: AuthDatabaseOptions): AuthDatabase {
  const { plural = false, camelCase = false } = options

  function rename(statement: string): string {
    if (!plural && !camelCase) {
      return statement
    }
    return statement.replace(/'[^']*'|\b[a-z][a-z_]*\b/g, (name) => {
      if (name.startsWith("'")) {
        return name
      }
      const renamed = plural && tables.has(name) ? `${name}s` : name
      return camelCase
        ? renamed.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
        : renamed
    })
  }

  return new AuthDatabase({
    async query(statement, params) {
      const rows = await options.query(rename(statement), params)
      return rows.map((row) => row.map(toValue))
    },
    async execute(statement, params) {
      return await options.execute(rename(statement), params)
    },
    async transaction(statements) {
      const results = await options.transaction(
        statements.map(({ statement, params }) => ({ statement: rename(statement), params }))
      )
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

export async function cleanDatabase(server: SharedServer): Promise<void> {
  const { password, passkey, emailCode } = server.authMethods
  const sessionTables = [
    ...hourlySessionTables,
    ...(password ? passwordSessionTables : []),
    ...(passkey ? passkeySessionTables : []),
    ...(emailCode ? emailCodeSessionTables : []),
    ...(server.identityVerification ? identityVerificationSessionTables : [])
  ]
  const now = Math.floor(Date.now() / 1000)

  await server.database.transaction([
    ...sessionTables.map((table) => ({
      statement: `DELETE FROM ${table} WHERE created_at <= ?`,
      params: [now - 60 * 60]
    })),
    { statement: "DELETE FROM auth_session WHERE expires_at <= ?", params: [now] }
  ])
}

export async function cleanRateLimits(database: AuthDatabase): Promise<void> {
  await database.execute("DELETE FROM rate_limit WHERE last_refilled_at <= ?", [
    Date.now() - 24 * 60 * 60 * 1000
  ])
}
