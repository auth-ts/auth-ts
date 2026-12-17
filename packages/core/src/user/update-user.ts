import type { AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"

/** Columns core writes to a user row. */
export type UserValues = Partial<Record<string, unknown>>

/** Writes defined columns; skips an empty update. */
export async function updateUser<T extends AuthUser>(
  internals: AuthInternals,
  user: T,
  values: UserValues
): Promise<T> {
  const defined = Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined)
  )
  if (Object.keys(defined).length === 0) return user

  const stamped = { ...defined, updatedAt: new Date() }
  await internals.db.update({
    table: "users",
    where: { id: { eq: user.id } },
    values: stamped
  })

  return { ...user, ...stamped }
}
