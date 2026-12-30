import type { DatabaseAdapter } from "../database_adapter"
import type { Dialect } from "../database_names"
import { checkAdapterSettings, checkMethods } from "../option_checks"
import { SQLDatabase, type SQLDriver, type SQLSettings } from "../sql_database"

export type { DatabaseAdapter } from "../database_adapter"
export type { SQLStatement } from "../database_statements"
export type { SQLDriver } from "../sql_database"

export interface SQLAdapterOptions extends SQLSettings {
  /** What your functions run the statements on. Nothing else can tell. */
  dialect: Dialect
}

/** Connects SQLite or Postgres through two functions of your own that run SQL. */
export function sqlAdapter(driver: SQLDriver, options: SQLAdapterOptions): DatabaseAdapter {
  checkMethods("sqlAdapter needs your functions that run SQL", driver, ["query", "transaction"])

  checkAdapterSettings("sqlAdapter", options, {
    dialect: null,
    id: null,
    plural: "switch",
    camelCase: "switch"
  })

  const { dialect } = options

  if (dialect !== "sqlite" && dialect !== "postgresql") {
    throw new Error('sqlAdapter needs a dialect, which is "sqlite" or "postgresql"')
  }

  return new SQLDatabase(driver, dialect, options)
}
