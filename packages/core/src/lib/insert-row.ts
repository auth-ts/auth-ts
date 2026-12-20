import type {
  AdditionalFieldsSchema,
  AuthInsert,
  AuthRow,
  AuthTable
} from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"

type Unstamped<T extends AuthTable> = Omit<
  AuthInsert<"date", AdditionalFieldsSchema, T>,
  "createdAt" | "updatedAt"
>

/** Stamps timestamps and a generated id. */
export async function stampRow<T extends AuthTable>(
  internals: AuthInternals,
  table: T,
  values: Unstamped<T>
): Promise<AuthInsert<"date", AdditionalFieldsSchema, T>> {
  const id = await internals.config.generateId?.(table)
  const now = new Date()
  const stamped =
    table === "verifications" || table === "passkeys"
      ? { ...values, createdAt: now }
      : { ...values, createdAt: now, updatedAt: now }

  return (id === undefined ? stamped : { ...stamped, id }) as AuthInsert<
    "date",
    AdditionalFieldsSchema,
    T
  >
}

/** Throws unless an insert returned its row. */
export function insertedRow<R>(table: AuthTable, row: R | undefined): R {
  if (!row) throw new Error(`insert into ${table} returned no row`)

  return row
}

/** Inserts a row, stamping timestamps and id. */
export async function insertRow<T extends AuthTable>(
  internals: AuthInternals,
  table: T,
  values: Unstamped<T>
): Promise<AuthRow<"date", AdditionalFieldsSchema, T>> {
  return insertedRow(
    table,
    await internals.db.insert({
      table,
      values: await stampRow(internals, table, values)
    })
  )
}
