import type {
  AdditionalFieldsSchema,
  AuthRow,
  AuthTable,
  AuthWrite,
  AuthWriteResult
} from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { insertedRow } from "./insert-row"

type Result<W> = W extends { insert: { table: infer T extends AuthTable } }
  ? AuthRow<"date", AdditionalFieldsSchema, T>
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
  const results: AuthWriteResult[] = db.transaction
    ? await db.transaction([...writes])
    : []
  for (const [index, write] of writes.entries()) {
    if (!db.transaction) {
      results.push(
        await ("insert" in write
          ? db.insert(write.insert)
          : "update" in write
            ? db.update(write.update)
            : db.delete(write.delete))
      )
    }
    if ("insert" in write) insertedRow(write.insert.table, results[index])
  }

  return results as never
}
