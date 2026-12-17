import type { AdditionalFieldsSchema, AuthWhere } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"

/** Deletes sessions and their flows. */
export async function deleteSessions(
  internals: AuthInternals,
  where: AuthWhere<"date", AdditionalFieldsSchema, "sessions">
) {
  const deleted = await internals.db.delete({ table: "sessions", where })
  await Promise.all(
    deleted.map((session) =>
      internals.db.delete({
        table: "verifications",
        where: { sessionId: { eq: session.id } }
      })
    )
  )

  return deleted
}
