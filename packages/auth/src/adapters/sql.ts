import type { MakesUserIds } from "../client_types"
import type { DatabaseAdapter } from "../database_adapter"
import type { Dialect } from "../database_names"
import type { IdOption } from "../ids"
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
export function sqlAdapter(
  driver: SQLDriver,
  options: SQLAdapterOptions & { id?: undefined }
): DatabaseAdapter & {
  /** Whether the database makes the IDs of users, which decides what the client has to send. */
  readonly makesUserIds: false
}
// Like in `drizzleAdapter`, `Id` can't have a default.
export function sqlAdapter<const Id extends IdOption | undefined, D extends Dialect>(
  driver: SQLDriver,
  options: SQLAdapterOptions & { id?: Id; dialect: D }
): DatabaseAdapter & {
  /** Whether the database makes the IDs of users, which decides what the client has to send. */
  readonly makesUserIds: MakesUserIds<Id, "integer" | ("postgresql" extends D ? "uuid" : never)>
}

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
