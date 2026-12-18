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
    const missing = {
      ...(name !== undefined && existing.name === null ? { name } : {}),
      ...(image !== undefined && existing.image === null ? { image } : {})
    }
    const columns = Object.keys(missing)
    if (columns.length === 0) return { user: existing, created: false }

    const [filled] = await internals.db.update({
      table: "users",
      where: {
        id: { eq: existing.id },
        ...Object.fromEntries(columns.map((column) => [column, { eq: null }]))
      },
      values: { ...missing, updatedAt: new Date() }
    })
    const user =
      filled ??
      (await selectOne(internals, "users", { id: { eq: existing.id } }))
    if (!user) throw new AuthApiError("conflict")
    return { user, created: false }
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
    return { user: raced, created: false }
  }
}
