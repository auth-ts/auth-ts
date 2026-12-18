import type { AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError, isAuthApiError } from "../http/auth-api-error"
import { errorName } from "../lib/logger"
import { unchangedSince } from "../lib/row-stamp"
import { selectOne } from "../lib/select-one"
import { convertGuest } from "../session/convert-guest"
import { findOrCreateUser } from "../user/find-or-create-user"
import { encryptTokens, identityInsert, linkIdentity } from "./link-identity"
import type { ProviderIdentity } from "./providers/oauth-provider"

/** Options for {@link resolveOAuthUser}. */
export interface ResolveOAuthUserOptions {
  /** Fields for a user this sign-in creates. */
  additionalFields?: Record<string, string | number | boolean>
  /** Guest whose data this sign-in may claim. */
  guest?: AuthUser
}

/** Matches provider id first, then verified email. */
export async function resolveOAuthUser(
  internals: AuthInternals,
  provider: string,
  identity: ProviderIdentity,
  { additionalFields = {}, guest }: ResolveOAuthUserOptions = {}
): Promise<{ user: AuthUser; created: boolean }> {
  const where = {
    provider: { eq: provider },
    providerUserId: { eq: identity.providerUserId }
  }
  const existing = await selectOne(internals, "identities", where)

  if (existing) {
    const linked = await selectOne(internals, "users", {
      id: { eq: existing.userId }
    })
    if (linked) {
      await linkIdentity(internals, linked.id, provider, identity)
      return { user: linked, created: false }
    }
    const [dropped] = await internals.db.delete({
      table: "identities",
      where: { id: { eq: existing.id }, userId: { eq: existing.userId } }
    })
    if (!dropped) throw new AuthApiError("providerConflict")
  }

  if (!identity.emailAddress) {
    internals.log.warn(
      "oauth identity had no verified email and no existing identity",
      { provider }
    )
    throw new AuthApiError("providerEmailUnverified")
  }

  const input = {
    identifier: { kind: "emailAddress", value: identity.emailAddress } as const,
    ...(identity.name ? { name: identity.name } : {}),
    ...(identity.image ? { image: identity.image } : {}),
    additionalFields
  }
  const link = internals.db.transaction
    ? async (userId: string) =>
        identityInsert(
          internals,
          userId,
          provider,
          identity,
          identity.tokens ? await encryptTokens(internals, identity.tokens) : {}
        )
    : undefined
  const resolved = await (guest
    ? convertGuest(internals, guest, input, link)
    : findOrCreateUser(internals, input, link)
  ).catch(async (error: unknown) => {
    if (link && (await selectOne(internals, "identities", where))) {
      throw new AuthApiError("providerConflict")
    }
    throw error
  })
  if (resolved.linked) return resolved

  try {
    await linkIdentity(internals, resolved.user.id, provider, identity)
  } catch (error) {
    if (
      resolved.created &&
      isAuthApiError(error) &&
      error.code === "providerConflict"
    ) {
      await undoAccount(internals, resolved.user, guest).catch(
        (undo: unknown) => {
          internals.log.error("oauth sign-in restore failed", {
            errorName: errorName(undo)
          })
        }
      )
    }
    throw error
  }

  return resolved
}

async function undoAccount(
  internals: AuthInternals,
  user: AuthUser,
  guest: AuthUser | undefined
) {
  const unchanged = {
    id: { eq: user.id },
    updatedAt: unchangedSince(user.updatedAt)
  }
  if (user.id === guest?.id) {
    const { id, createdAt, ...values } = guest
    await internals.db.update({
      table: "users",
      where: { ...unchanged, type: { eq: "user" } },
      values
    })
    return
  }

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

  await internals.db.delete({ table: "users", where: unchanged })
}
