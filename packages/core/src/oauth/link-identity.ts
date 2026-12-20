import type { AuthIdentity } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import { encrypt } from "../lib/encrypt"
import { insertedRow, stampRow } from "../lib/insert-row"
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

/** The write that links a provider identity. */
export async function identityInsert(
  internals: AuthInternals,
  userId: string,
  provider: string,
  { providerUserId, label }: ProviderIdentity,
  stored: Partial<AuthIdentity>
) {
  return {
    insert: {
      table: "identities" as const,
      values: await stampRow(internals, "identities", {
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
    }
  }
}

/** Links a provider identity, or refreshes it. */
export async function linkIdentity(
  internals: AuthInternals,
  userId: string,
  provider: string,
  identity: ProviderIdentity
) {
  const { providerUserId, label, tokens } = identity
  const where = {
    provider: { eq: provider },
    providerUserId: { eq: providerUserId }
  }
  const stored = tokens ? await encryptTokens(internals, tokens) : {}
  let existing = await selectOne(internals, "identities", where)

  if (!existing) {
    try {
      const { insert } = await identityInsert(
        internals,
        userId,
        provider,
        identity,
        stored
      )
      return insertedRow("identities", await internals.db.insert(insert))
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
    if (Object.keys(values).length === 0) return existing

    const updatedAt = stampAfter(existing.updatedAt)
    const [updated] = await internals.db.update({
      table: "identities",
      where: {
        id: { eq: existing.id },
        userId: { eq: userId },
        updatedAt: { lt: updatedAt }
      },
      values: { ...values, updatedAt }
    })
    if (updated) return updated

    existing = await selectOne(internals, "identities", where)
  }
  throw new AuthApiError("provider_conflict")
}
