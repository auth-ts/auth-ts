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
  "passkey_registration_session",
  "passkey_deletion_session",
  "account_deletion_session",
  "password_update_session",
  "password_reset_session",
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

export function renameStatement(statement: string, names: AuthDatabaseNames): string {
  if (names.plural !== true && names.camelCase !== true) {
    return statement
  }
  return statement.replace(/'[^']*'|\b[a-z][a-z_]*\b/g, (name) => {
    if (name.startsWith("'")) {
      return name
    }
    return tableNames.has(name) ? renameTable(name, names) : renameColumn(name, names)
  })
}
