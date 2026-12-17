import type {
  AdditionalFieldsSchema,
  AuthOrderBy,
  AuthRow,
  AuthTable,
  AuthWhere
} from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"

/** Reads at most one row. */
export async function selectOne<T extends AuthTable>(
  internals: AuthInternals,
  table: T,
  where: AuthWhere<"date", AdditionalFieldsSchema, T>,
  orderBy?: AuthOrderBy<AdditionalFieldsSchema, T>
): Promise<AuthRow<"date", AdditionalFieldsSchema, T> | null> {
  const [row] = await internals.db.select({
    table,
    where,
    limit: 1,
    // Generic `T` cannot prove `id` exists.
    orderBy:
      orderBy ?? ({ id: "asc" } as AuthOrderBy<AdditionalFieldsSchema, T>)
  })

  return row ?? null
}
