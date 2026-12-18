import type {
  AdditionalFieldsSchema,
  AuthSession,
  AuthWhere
} from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"

/** Deletes the flows of deleted sessions. */
export function deleteSessionFlows(
  internals: AuthInternals,
  sessions: Pick<AuthSession, "id">[]
) {
  return Promise.all(
    sessions.map((session) =>
      internals.db.delete({
        table: "verifications",
        where: { sessionId: { eq: session.id } }
      })
    )
  )
}

/** Deletes sessions and their flows. */
export async function deleteSessions(
  internals: AuthInternals,
  where: AuthWhere<"date", AdditionalFieldsSchema, "sessions">
) {
  const deleted = await internals.db.delete({ table: "sessions", where })
  await deleteSessionFlows(internals, deleted)

  return deleted
}
