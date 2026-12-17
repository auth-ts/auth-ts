import type { AuthIdentity } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import { encrypt } from "../lib/encrypt"
import { insertRow } from "../lib/insert-row"
import { stampAfter } from "../lib/row-stamp"
import { selectOne } from "../lib/select-one"
import type {
  ProviderIdentity,
  ProviderTokens
} from "./providers/oauth-provider"

/** A grant as `identities` stores it. */
export async function encryptTokens(
  internals: AuthInternals,
  tokens: ProviderTokens
): Promise<Partial<AuthIdentity>> {
  const key = await internals.encryptionKey()

  return {
    ...(tokens.scope ? { scope: tokens.scope } : {}),
    ...(tokens.accessToken
      ? {
          accessToken: await encrypt(key, tokens.accessToken),
          accessTokenExpiresAt: tokens.accessTokenExpiresAt ?? null
        }
      : {}),
    ...(tokens.refreshToken
      ? {
          refreshToken: await encrypt(key, tokens.refreshToken),
          refreshTokenExpiresAt: tokens.refreshTokenExpiresAt ?? null
        }
      : {})
  }
}

/**
 * Records a provider identity against a user, or refreshes the one on file.
 *
 * Keyed on the provider's stable account id rather than on the label: people
 * change their email at the provider, and matching on it quietly creates a
 * second account for the same person.
 *
 * The label is written only when the provider actually sent one. A provider
 * with no verified email would otherwise produce an update with nothing to set
 * — an error in most query builders, and the one flow where it happens is a
 * routine sign-in.
 *
 * The race between the read and the insert is settled by the uniqueness the
 * contract requires on `(provider, providerUserId)`: two callbacks for one
 * provider account both find nothing, both insert, and the constraint refuses
 * the loser rather than letting one identity link twice.
 */
export async function linkIdentity(
  internals: AuthInternals,
  userId: string,
  provider: string,
  { providerUserId, label, tokens }: ProviderIdentity
) {
  const where = {
    provider: { eq: provider },
    providerUserId: { eq: providerUserId }
  }
  const stored = tokens ? await encryptTokens(internals, tokens) : {}
  let existing = await selectOne(internals, "identities", where)

  if (!existing) {
    try {
      await insertRow(internals, "identities", {
        userId,
        provider,
        providerUserId,
        label: label || null,
        scope: null,
        accessToken: null,
        accessTokenExpiresAt: null,
        refreshToken: null,
        refreshTokenExpiresAt: null,
        passwordHash: null,
        passwordSalt: null,
        ...stored
      })
      return
    } catch (error) {
      existing = await selectOne(internals, "identities", where)
      if (!existing) throw error
    }
  }
  // A broken range comparison MUST NOT spin
  for (
    let attempt = 0;
    existing?.userId === userId && attempt < 3;
    attempt += 1
  ) {
    const values = {
      ...(label && label !== existing.label ? { label } : {}),
      ...stored
    }
    if (Object.keys(values).length === 0) return

    const updatedAt = stampAfter(existing.updatedAt)
    const updated = await internals.db.update({
      table: "identities",
      where: {
        id: { eq: existing.id },
        userId: { eq: userId },
        updatedAt: { lt: updatedAt }
      },
      values: { ...values, updatedAt }
    })
    if (updated.length > 0) return

    existing = await selectOne(internals, "identities", where)
  }
  throw new AuthApiError("providerConflict")
}
