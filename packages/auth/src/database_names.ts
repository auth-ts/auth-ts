export type Dialect = "sqlite" | "postgresql"

export interface AuthDatabaseNames {
  plural?: boolean
  camelCase?: boolean
}

const tableNames = new Set([
  "user",
  "passkey",
  "auth_session",
  "signup_session",
  "passkey_signin_attempt",
  "email_code_signin_session",
  "identity_verification_session",
  "email_address_update_session",
  "phone_code_signin_session",
  "phone_number_update_session",
  "username_update_session",
  "passkey_registration_session",
  "passkey_deletion_session",
  "passkey_only_update_session",
  "recovery_code",
  "recovery_code_generation_session",
  "account_recovery_session",
  "auth_session_deletion_session",
  "application_action_session",
  "account_deletion_session",
  "password_update_session",
  "password_reset_session",
  "totp_credential",
  "two_factor_verification_session",
  "two_factor_registration_session",
  "two_factor_deletion_session",
  "oauth_account",
  "oauth_signin_session",
  "oauth_account_connection_session",
  "oauth_account_disconnection_session",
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
