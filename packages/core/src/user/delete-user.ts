import type { AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { writeAll } from "../lib/write-all"

const PAGE_SIZE = 100

/** Deletes a user and their rows. */
export async function deleteUser(internals: AuthInternals, user: AuthUser) {
  const owned = { userId: { eq: user.id } }
  // A racing sign-in must find neither
  await writeAll(internals, [
    { delete: { table: "passkeys", where: owned } },
    { delete: { table: "verifications", where: owned } },
    { delete: { table: "sessions", where: owned } }
  ])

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

  await writeAll(internals, [
    { delete: { table: "identities", where: owned } },
    { delete: { table: "users", where: { id: { eq: user.id } } } }
  ])
  internals.log.info("userDeleted", { userId: user.id })
}
