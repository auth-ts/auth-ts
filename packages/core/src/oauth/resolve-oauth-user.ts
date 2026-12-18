import type { AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError, isAuthApiError } from "../http/auth-api-error"
import { insertedRow, stampRow } from "../lib/insert-row"
import { errorName } from "../lib/logger"
import { unchangedSince } from "../lib/row-stamp"
import { selectOne } from "../lib/select-one"
import { writeAll } from "../lib/write-all"
import { convertGuest } from "../session/convert-guest"
import type { UserLink } from "../user/find-or-create-user"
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
  const linked =
    existing &&
    (await selectOne(internals, "users", { id: { eq: existing.userId } }))
  // Only an unfinished conversion links a guest
  const stranded = linked?.type === "guest" ? existing : null

  if (existing && !stranded) {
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
  const link: UserLink = {
    claim: async (userId) => {
      if (stranded && userId !== stranded.userId) {
        await internals.db.delete({
          table: "identities",
          where: { id: { eq: stranded.id }, userId: { eq: stranded.userId } }
        })
      }
      return linkIdentity(internals, userId, provider, identity)
    },
    create: async (values) => {
      const row = await stampRow(internals, "users", values)
      if (internals.db.transaction && row.id !== undefined) {
        try {
          const [user] = await writeAll(internals, [
            { insert: { table: "users", values: row } },
            await identityInsert(
              internals,
              row.id,
              provider,
              identity,
              identity.tokens
                ? await encryptTokens(internals, identity.tokens)
                : {}
            )
          ])
          return user
        } catch (error) {
          const found = await selectOne(internals, "identities", where)
          if (found && found.userId !== row.id) {
            throw new AuthApiError("providerConflict")
          }
          throw error
        }
      }

      const user = insertedRow(
        "users",
        await internals.db.insert({ table: "users", values: row })
      )
      try {
        await link.claim(user.id)
      } catch (error) {
        if (isAuthApiError(error) && error.code === "providerConflict") {
          await undoUser(internals, user).catch((undo: unknown) => {
            internals.log.error("oauth sign-in restore failed", {
              errorName: errorName(undo)
            })
          })
        }
        throw error
      }
      return user
    }
  }

  const converting = stranded ? linked : guest
  return converting
    ? convertGuest(internals, converting, input, link)
    : findOrCreateUser(internals, input, link)
}

async function undoUser(internals: AuthInternals, user: AuthUser) {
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
