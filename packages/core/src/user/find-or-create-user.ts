import type { AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import type { AdditionalFieldValues } from "../http/validate-additional-fields"
import { insertRow } from "../lib/insert-row"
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

/** Finds or creates; `type` and fields insert-only. */
export async function findOrCreateUser(
  internals: AuthInternals,
  input: FindOrCreateUserInput
): Promise<{ user: AuthUser; created: boolean }> {
  const { identifier, name, image, additionalFields } = input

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

  try {
    const user = await insertRow(internals, "users", {
      emailAddress: null,
      phoneNumber: null,
      name: null,
      image: null,
      primaryUserId: null,
      ...additionalFields,
      [identifier.kind]: identifier.value,
      ...(name === undefined ? {} : { name }),
      ...(image === undefined ? {} : { image }),
      type: "user"
    })

    return { user, created: true }
  } catch (error) {
    const raced = await find()
    if (!raced) throw error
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
  const missing = {
    ...(name !== undefined && user.name === null ? { name } : {}),
    ...(image !== undefined && user.image === null ? { image } : {})
  }
  let current: AuthUser | null = user
  // One write each: an edit skips only its column
  for (const [column, value] of Object.entries(missing)) {
    const [filled] = await internals.db.update({
      table: "users",
      where: { id: { eq: user.id }, [column]: { eq: null } },
      values: { [column]: value, updatedAt: new Date() }
    })
    current =
      filled ?? (await selectOne(internals, "users", { id: { eq: user.id } }))
    if (!current) throw new AuthApiError("conflict")
  }
  return current
}
