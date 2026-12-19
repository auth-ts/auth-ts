import type { AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { unchangedSince } from "../lib/row-stamp"
import { selectOne } from "../lib/select-one"
import type {
  FindOrCreateUserInput,
  UserLink
} from "../user/find-or-create-user"
import { fillProfile, findOrCreateUser } from "../user/find-or-create-user"

/** Identity verified while completing a guest sign-in. */
export type GuestIdentity = FindOrCreateUserInput

/** Result of resolving a guest sign-in. */
export interface GuestConversion {
  user: AuthUser
  created: boolean
}

/** Resolves a guest's verified sign-in identity. */
export async function convertGuest(
  internals: AuthInternals,
  guest: AuthUser,
  input: GuestIdentity,
  link?: UserLink
): Promise<GuestConversion> {
  const { identifier, additionalFields } = input
  const find = () =>
    selectOne(internals, "users", {
      [identifier.kind]: { eq: identifier.value }
    })

  const existing = await find()
  if (existing) {
    await link?.claim(existing.id)
    return {
      user: await fillProfile(internals, existing, input),
      created: false
    }
  }

  const claimed = await link?.claim(guest.id)
  const release = async () => {
    if (!claimed) return
    await internals.db.delete({
      table: "identities",
      where: {
        id: { eq: claimed.id },
        userId: { eq: guest.id },
        updatedAt: unchangedSince(claimed.updatedAt)
      }
    })
  }

  const values = Object.fromEntries(
    Object.entries({
      ...additionalFields,
      [identifier.kind]: identifier.value,
      type: "user",
      updatedAt: new Date()
    }).filter(([, value]) => value !== undefined)
  )

  let upgraded: AuthUser | undefined
  try {
    ;[upgraded] = await internals.db.update({
      table: "users",
      where: {
        id: { eq: guest.id },
        type: { eq: "guest" },
        primaryUserId: { eq: null }
      },
      values
    })
  } catch (error) {
    const raced = await find()
    if (raced?.id === guest.id) {
      return {
        user: await fillProfile(internals, raced, input),
        created: true
      }
    }
    if (!raced) {
      await release()
      throw error
    }
  }
  if (!upgraded) {
    await release()
    return findOrCreateUser(internals, input, link)
  }

  internals.log.info("guestConverted", { userId: upgraded.id })
  return { user: await fillProfile(internals, upgraded, input), created: true }
}

/** Records the guest's first merge destination. */
export async function mergeGuestInto(
  internals: AuthInternals,
  guest: AuthUser,
  existing: AuthUser
): Promise<GuestConversion> {
  const values = { primaryUserId: existing.id, updatedAt: new Date() }
  const [merged] = await internals.db.update({
    table: "users",
    where: {
      id: { eq: guest.id },
      type: { eq: "guest" },
      primaryUserId: { eq: null }
    },
    values
  })
  // Setting it again reruns merge triggers
  if (!merged) {
    await internals.db.update({
      table: "users",
      where: {
        id: { eq: guest.id },
        type: { eq: "guest" },
        primaryUserId: { eq: existing.id }
      },
      values
    })
  }
  internals.log.info("guestMerged", {
    guestUserId: guest.id,
    userId: existing.id
  })

  return { user: existing, created: false }
}
