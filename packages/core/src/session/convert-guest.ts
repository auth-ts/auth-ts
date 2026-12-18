import type { AuthIdentity, AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { selectOne } from "../lib/select-one"
import { writeAll } from "../lib/write-all"
import type { FindOrCreateUserInput } from "../user/find-or-create-user"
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
  link?: Parameters<typeof findOrCreateUser>[2]
): Promise<GuestConversion & { linked?: boolean }> {
  const { identifier, additionalFields } = input
  const find = () =>
    selectOne(internals, "users", {
      [identifier.kind]: { eq: identifier.value }
    })

  const existing = await find()
  if (existing) {
    return {
      user: await fillProfile(internals, existing, input),
      created: false
    }
  }

  const values = Object.fromEntries(
    Object.entries({
      ...additionalFields,
      [identifier.kind]: identifier.value,
      type: "user",
      updatedAt: new Date()
    }).filter(([, value]) => value !== undefined)
  )

  const convert = {
    table: "users",
    where: {
      id: { eq: guest.id },
      type: { eq: "guest" },
      primaryUserId: { eq: null }
    },
    values
  } as const
  let upgraded: AuthUser | undefined
  let linked: AuthIdentity | undefined
  try {
    ;[[upgraded], linked] = link
      ? await writeAll(internals, [{ update: convert }, await link(guest.id)])
      : [await internals.db.update(convert), undefined]
  } catch (error) {
    const raced = await find()
    if (!raced) throw error
    return { user: await fillProfile(internals, raced, input), created: false }
  }
  if (!upgraded) {
    if (linked) {
      await internals.db.delete({
        table: "identities",
        where: { id: { eq: linked.id }, userId: { eq: guest.id } }
      })
    }
    return findOrCreateUser(internals, input, link)
  }

  internals.log.info("guestConverted", { userId: upgraded.id })
  return {
    user: await fillProfile(internals, upgraded, input),
    created: true,
    ...(linked ? { linked: true } : {})
  }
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
