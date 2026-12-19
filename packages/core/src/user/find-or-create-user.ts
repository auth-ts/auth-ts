import type { AuthIdentity, AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import type { AdditionalFieldValues } from "../http/validate-additional-fields"
import { insertRow } from "../lib/insert-row"
import { unchangedSince } from "../lib/row-stamp"
import { selectOne } from "../lib/select-one"

/** Which identifier a sign-in proved, and its normalized value. */
export interface UserIdentifier {
  kind: "emailAddress" | "phoneNumber"
  value: string
}

/** What a sign-in knows about the person behind the identifier. */
export interface FindOrCreateUserInput {
  identifier: UserIdentifier
  name?: string
  image?: string
  /** Validated sign-up fields, applied only when creating the user. */
  additionalFields?: AdditionalFieldValues
}

/** Links a provider account to the user a sign-in resolves. */
export interface UserLink {
  /** Links the user; runs before any change to it. */
  claim: (userId: string) => Promise<AuthIdentity | undefined>
  /** Inserts the user and links it. */
  create: (
    values: Parameters<typeof insertRow<"users">>[2]
  ) => Promise<AuthUser>
}

/** Finds or creates; `type` and fields insert-only. */
export async function findOrCreateUser(
  internals: AuthInternals,
  input: FindOrCreateUserInput,
  link?: UserLink
): Promise<{ user: AuthUser; created: boolean }> {
  const { identifier, name, image, additionalFields } = input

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

  try {
    const values = {
      emailAddress: null,
      phoneNumber: null,
      name: null,
      image: null,
      primaryUserId: null,
      ...additionalFields,
      [identifier.kind]: identifier.value,
      ...(name === undefined ? {} : { name }),
      ...(image === undefined ? {} : { image }),
      type: "user" as const
    }

    return {
      user: await (link
        ? link.create(values)
        : insertRow(internals, "users", values)),
      created: true
    }
  } catch (error) {
    const raced = await find()
    if (!raced) throw error
    await link?.claim(raced.id)
    return {
      user: await fillProfile(internals, raced, { name, image }),
      created: false
    }
  }
}

/** Fills a user's empty name and image. */
export async function fillProfile(
  internals: AuthInternals,
  user: AuthUser,
  { name, image }: Pick<FindOrCreateUserInput, "name" | "image">
): Promise<AuthUser> {
  let current: AuthUser | null = user
  // Separate writes: an edit skips one column
  for (const fill of [
    ...(name !== undefined && user.name === null
      ? [{ where: { name: { eq: null } }, values: { name } }]
      : []),
    ...(image !== undefined && user.image === null
      ? [{ where: { image: { eq: null } }, values: { image } }]
      : [])
  ]) {
    const [filled] = await internals.db.update({
      table: "users",
      where: { id: { eq: user.id }, ...fill.where },
      values: { ...fill.values, updatedAt: new Date() }
    })
    current =
      filled ?? (await selectOne(internals, "users", { id: { eq: user.id } }))
    if (!current) throw new AuthApiError("conflict")
  }
  return current
}

/** Deletes a new user nothing uses yet. */
export async function undoUser(internals: AuthInternals, user: AuthUser) {
  const owned = { userId: { eq: user.id } }
  // A racing sign-in may already use it
  const gained = await Promise.all([
    selectOne(internals, "identities", owned),
    selectOne(internals, "sessions", owned),
    selectOne(internals, "passkeys", owned),
    selectOne(internals, "verifications", owned),
    selectOne(internals, "users", { primaryUserId: { eq: user.id } })
  ])
  if (gained.some(Boolean)) return

  await internals.db.delete({
    table: "users",
    where: { id: { eq: user.id }, updatedAt: unchangedSince(user.updatedAt) }
  })
}
