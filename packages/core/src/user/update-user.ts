import type {
  AdditionalFieldsSchema,
  AuthUser,
  AuthWhere
} from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"

/** Columns core writes to a user row. */
export type UserValues = Partial<Record<string, unknown>>

/** Writes defined columns; none when the user is gone. */
export async function updateUser(
  internals: AuthInternals,
  user: AuthUser,
  values: UserValues,
  where: AuthWhere<"date", AdditionalFieldsSchema, "users"> = {}
): Promise<AuthUser | undefined> {
  const defined = Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined)
  )
  if (Object.keys(defined).length === 0) return user

  const [updated] = await internals.db.update({
    table: "users",
    where: { ...where, id: { eq: user.id } },
    values: { ...defined, updatedAt: new Date() }
  })

  return updated
}
