export type Dialect = "sqlite" | "postgresql"

export interface SQLNames {
  /** Names tables in the plural, such as `users`. Off by default. */
  plural?: boolean
  /** Names tables and columns like `emailAddress` instead of `email_address`. Off by default. */
  camelCase?: boolean
}

export function toCamelCase(name: string): string {
  return name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
}

export function renameColumn(name: string, { camelCase = false }: SQLNames): string {
  return camelCase ? toCamelCase(name) : name
}

export function renameTable(name: string, names: SQLNames): string {
  return renameColumn(names.plural === true ? `${name}s` : name, names)
}

export function quoteName(name: string, dialect: Dialect): string {
  return dialect === "postgresql" ? `"${name}"` : name
}

/** What the server and `auth-ts generate` have to know about an adapter that uses SQL. */
export interface SQLDetails {
  dialect: Dialect
  names: SQLNames
}

// The app's file can load another copy of this package than the CLI, and both find it by this.
export const sqlDetails: unique symbol = Symbol.for("@auth-ts/auth/sql")

export function getSQLDetails(database: object): SQLDetails | undefined {
  return (database as { [sqlDetails]?: SQLDetails })[sqlDetails]
}
