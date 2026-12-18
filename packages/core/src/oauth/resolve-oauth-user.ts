import type { AuthUser } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import { selectOne } from "../lib/select-one"
import { convertGuest } from "../session/convert-guest"
import { findOrCreateUser } from "../user/find-or-create-user"
import { linkIdentity } from "./link-identity"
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
  const existing = await selectOne(internals, "identities", {
    provider: { eq: provider },
    providerUserId: { eq: identity.providerUserId }
  })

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

  const resolved = guest
    ? await convertGuest(internals, guest, {
        identifier: { kind: "emailAddress", value: identity.emailAddress },
        ...(identity.name ? { name: identity.name } : {}),
        ...(identity.image ? { image: identity.image } : {}),
        additionalFields
      })
    : await findOrCreateUser(internals, {
        identifier: { kind: "emailAddress", value: identity.emailAddress },
        ...(identity.name ? { name: identity.name } : {}),
        ...(identity.image ? { image: identity.image } : {}),
        additionalFields
      })

  await linkIdentity(internals, resolved.user.id, provider, identity)

  return resolved
}
