import type {
  AdditionalFieldsSchema,
  AuthRow,
  AuthTable,
  AuthWrite
} from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"

type Result<W> = W extends { insert: { table: infer T extends AuthTable } }
  ? AuthRow<"date", AdditionalFieldsSchema, T> | undefined
  : W extends
        | { update: { table: infer T extends AuthTable } }
        | { delete: { table: infer T extends AuthTable } }
    ? AuthRow<"date", AdditionalFieldsSchema, T>[]
    : never

/** Applies writes all or none when the database can, else in order. */
export async function writeAll<const W extends readonly AuthWrite[]>(
  internals: AuthInternals,
  writes: W
): Promise<{ -readonly [K in keyof W]: Result<W[K]> }> {
  const { db } = internals
  if (db.transaction) return (await db.transaction([...writes])) as never

  const results: unknown[] = []
  for (const write of writes) {
    results.push(
      await ("insert" in write
        ? db.insert(write.insert)
        : "update" in write
          ? db.update(write.update)
          : db.delete(write.delete))
    )
  }

  return results as never
}
