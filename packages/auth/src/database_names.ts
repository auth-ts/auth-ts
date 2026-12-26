export type Dialect = "sqlite" | "postgresql"

export interface AuthDatabaseNames {
  /** Names tables in the plural, such as `users`. Off by default. */
  plural?: boolean
  /** Names tables and columns like `emailAddress` instead of `email_address`. Off by default. */
  camelCase?: boolean
}

const tableNames = new Set([
  "user",
  "session",
  "verification",
  "passkey",
  "oauth_account",
  "two_factor",
  "recovery_code",
  "rate_limit"
])

export function toCamelCase(name: string): string {
  return name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
}

export function renameColumn(name: string, { camelCase = false }: AuthDatabaseNames): string {
  return camelCase ? toCamelCase(name) : name
}

export function renameTable(name: string, names: AuthDatabaseNames): string {
  return renameColumn(names.plural === true ? `${name}s` : name, names)
}

export function quoteName(name: string, dialect: Dialect): string {
  return dialect === "postgresql" ? `"${name}"` : name
}

export function toDialectStatement(
  statement: string,
  dialect: Dialect,
  names: AuthDatabaseNames
): string {
  let paramCount = 0
  return statement.replace(/'[^']*'|\?|\b[a-z][a-z_]*\b/g, (match) => {
    if (match.startsWith("'")) {
      return match
    }

    if (match === "?") {
      paramCount++
      return dialect === "postgresql" ? `$${paramCount}` : match
    }

    return quoteName(
      tableNames.has(match) ? renameTable(match, names) : renameColumn(match, names),
      dialect
    )
  })
}
