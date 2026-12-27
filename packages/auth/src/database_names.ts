export type Dialect = "sqlite" | "postgresql"

export interface AuthDatabaseNames {
  /** Names tables in the plural, such as `users`. Off by default. */
  plural?: boolean
  /** Names tables and columns like `emailAddress` instead of `email_address`. Off by default. */
  camelCase?: boolean
}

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
