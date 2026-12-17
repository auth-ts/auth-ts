import type { AuthIdentity, AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"

const PAGE_SIZE = 100

/** Deletes a user and their rows. */
export async function deleteUser(internals: AuthInternals, user: AuthUser) {
  await internals.db.delete({
    table: "sessions",
    where: { userId: { eq: user.id } }
  })
  await internals.db.delete({
    table: "verifications",
    where: { userId: { eq: user.id } }
  })

  let guests: AuthUser[]
  do {
    guests = await internals.db.select({
      table: "users",
      where: { primaryUserId: { eq: user.id } },
      limit: PAGE_SIZE,
      orderBy: { createdAt: "asc" }
    })
    for (const guest of guests) await deleteUser(internals, guest)
  } while (guests.length === PAGE_SIZE)

  let identities: AuthIdentity[]
  do {
    identities = await internals.db.select({
      table: "identities",
      where: { userId: { eq: user.id } },
      limit: PAGE_SIZE,
      orderBy: { createdAt: "asc" }
    })
    for (const identity of identities) {
      await internals.db.delete({
        table: "identitySecrets",
        where: { identityId: { eq: identity.id } }
      })
      await internals.db.delete({
        table: "identities",
        where: { id: { eq: identity.id } }
      })
    }
  } while (identities.length === PAGE_SIZE)

  await internals.db.delete({ table: "users", where: { id: { eq: user.id } } })
  internals.log.info("user deleted with their sessions and identities")
}
