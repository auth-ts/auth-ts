import type {
  AdditionalFieldsSchema,
  AuthInsert,
  AuthRow,
  AuthTable
} from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"

/** Inserts a row, stamping timestamps and id. */
export async function insertRow<T extends AuthTable>(
  internals: AuthInternals,
  table: T,
  values: Omit<
    AuthInsert<"date", AdditionalFieldsSchema, T>,
    "createdAt" | "updatedAt"
  >
): Promise<AuthRow<"date", AdditionalFieldsSchema, T>> {
  const id = await internals.config.generateId?.(table)
  const now = new Date()
  const stamped =
    table === "verifications" || table === "passkeys"
      ? { ...values, createdAt: now }
      : { ...values, createdAt: now, updatedAt: now }

  const row = await internals.db.insert({
    table,
    values: (id === undefined ? stamped : { ...stamped, id }) as AuthInsert<
      "date",
      AdditionalFieldsSchema,
      T
    >
  })
  if (!row) throw new Error(`insert into ${table} returned no row`)

  return row
}
