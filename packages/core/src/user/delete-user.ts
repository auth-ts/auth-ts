import type { AuthIdentity, AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { deleteSessions } from "../session/delete-sessions"

const PAGE_SIZE = 100

/**
 * Deletes a user and everything of theirs core owns.
 *
 * Core deletes the children itself rather than requiring `ON DELETE CASCADE`,
 * because a forgotten cascade is silent until a deleted account signs in with a
 * refresh token that still works. Three extra deletes cost nothing and remove
 * the requirement from the contract entirely.
 *
 * The order is the safety property. Sessions go first, so a failure part-way
 * through leaves an account with no live token rather than a live token with no
 * account — the direction that fails closed. Provider tokens go before the
 * identities that address them. Verification codes go by identifier,
 * since that is how they are keyed: sign-in codes under the address, identity
 * codes and markers under each session, so none outlives the account.
 */
export async function deleteUser(internals: AuthInternals, user: AuthUser) {
  await deleteSessions(internals, { userId: { eq: user.id } })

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

  for (const identifier of [user.emailAddress, user.phoneNumber]) {
    if (!identifier) continue
    await internals.db.delete({
      table: "verifications",
      where: { identifier: { eq: identifier } }
    })
  }

  await internals.db.delete({ table: "users", where: { id: { eq: user.id } } })
  internals.log.info("user deleted with their sessions and identities")
}
