import type {
  AdditionalFieldsSchema,
  AuthRow,
  AuthTable,
  AuthUser,
  AuthWhere
} from "../../src/core/auth-database"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { required } from "./required"

/** Seeds a user, filling the columns core always writes so tests name only what they care about. */
export async function insertUser(
  db: MemoryDatabase,
  fields: Partial<AuthUser> = {}
): Promise<AuthUser> {
  const user = await db.insert({
    table: "users",
    values: {
      emailAddress: null,
      phoneNumber: null,
      name: null,
      image: null,
      primaryUserId: null,
      type: "user",
      createdAt: new Date(),
      updatedAt: new Date(),
      ...fields
    }
  })

  return required(user, "inserted user")
}

/** Reads matching rows, unbounded enough for a test and ordered by insertion. */
export function selectRows<T extends AuthTable>(
  db: MemoryDatabase,
  table: T,
  where: AuthWhere<"date", AdditionalFieldsSchema, T> = {} as never
): Promise<AuthRow<"date", AdditionalFieldsSchema, T>[]> {
  return db.select({
    table,
    where,
    limit: 1000,
    orderBy: { id: "asc" } as never
  })
}

/** Reads the first matching row, or `null`. */
export async function selectRow<T extends AuthTable>(
  db: MemoryDatabase,
  table: T,
  where: AuthWhere<"date", AdditionalFieldsSchema, T> = {} as never
): Promise<AuthRow<"date", AdditionalFieldsSchema, T> | null> {
  const [row] = await selectRows(db, table, where)
  return row ?? null
}
