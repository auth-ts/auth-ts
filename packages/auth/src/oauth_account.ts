import { ItemNotFoundError } from "./errors"
import {
  getConfiguredOAuthProvider,
  getProviderUser,
  OAuthErrorResponseError,
  type OAuthUser,
  refreshOAuthTokens
} from "./oauth"
import {
  decryptOAuthToken,
  type EncryptedOAuthTokens,
  encryptOAuthTokens
} from "./oauth_token_encryption"
import type { Server, SharedServer } from "./server"
import { fromUnixSeconds } from "./time"

export interface OAuthAccount {
  id: string
  userId: string
  provider: string
  providerUserId: string
  label: string
  createdAt: Date
}

export async function getOAuthAccount(
  server: SharedServer,
  oauthAccountId: string
): Promise<OAuthAccount> {
  const row = await server.database.queryOne(
    "SELECT user_id, provider, provider_user_id, label, created_at FROM oauth_account WHERE id = ?",
    [oauthAccountId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  return {
    id: oauthAccountId,
    userId: row.string(0),
    provider: row.string(1),
    providerUserId: row.string(2),
    label: row.string(3),
    createdAt: fromUnixSeconds(row.number(4))
  }
}

export async function getOAuthAccountByProviderUserId(
  server: Server,
  provider: string,
  providerUserId: string
): Promise<OAuthAccount> {
  const row = await server.database.queryOne(
    "SELECT id, user_id, label, created_at FROM oauth_account WHERE provider = ? AND provider_user_id = ?",
    [provider, providerUserId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  return {
    id: row.string(0),
    userId: row.string(1),
    provider,
    providerUserId,
    label: row.string(2),
    createdAt: fromUnixSeconds(row.number(3))
  }
}

export async function getUserOAuthAccounts(
  server: SharedServer,
  userId: string
): Promise<OAuthAccount[]> {
  const rows = await server.database.query(
    "SELECT id, provider, provider_user_id, label, created_at FROM oauth_account WHERE user_id = ?",
    [userId]
  )

  const oauthAccounts: OAuthAccount[] = []

  for (const row of rows) {
    oauthAccounts.push({
      id: row.string(0),
      userId,
      provider: row.string(1),
      providerUserId: row.string(2),
      label: row.string(3),
      createdAt: fromUnixSeconds(row.number(4))
    })
  }

  return oauthAccounts
}

export const insertOAuthAccountStatement = `INSERT INTO oauth_account (id, user_id, provider, provider_user_id, label, access_token, refresh_token, access_token_expires_at, created_at)
SELECT ?, user.id, ?, ?, ?, ?, ?, ?, ? FROM user WHERE user.id = ?`

// Providers can leave the refresh token out when it hasn't changed.
export const updateOAuthAccountStatement =
  "UPDATE oauth_account SET label = ?, access_token = ?, refresh_token = COALESCE(?, refresh_token), access_token_expires_at = ? WHERE id = ?"

export async function updateOAuthAccount(
  server: SharedServer,
  oauthAccountId: string,
  label: string,
  tokens: EncryptedOAuthTokens
): Promise<void> {
  await server.database.execute(updateOAuthAccountStatement, [
    label,
    tokens.accessToken,
    tokens.refreshToken,
    tokens.accessTokenExpiresAt,
    oauthAccountId
  ])
}

export class InvalidOAuthAccessTokenError extends Error {
  constructor(reason: string) {
    super(`invalid oauth access token: ${reason}`)
  }
}

export async function getOAuthAccessToken(
  server: SharedServer,
  oauthAccountId: string
): Promise<string> {
  const row = await server.database.queryOne(
    "SELECT provider, label, access_token, refresh_token, access_token_expires_at FROM oauth_account WHERE id = ?",
    [oauthAccountId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const providerName = row.string(0)
  const provider = getConfiguredOAuthProvider(server, providerName)

  if (provider === null) {
    throw new Error(`the provider '${providerName}' is not configured`)
  }

  const accessTokenExpiresAt = row.get(4) === null ? null : fromUnixSeconds(row.number(4))
  const encryptedRefreshToken = row.stringNullable(3)

  // Leaves a minute to use the token.
  const expired =
    accessTokenExpiresAt !== null && Date.now() >= accessTokenExpiresAt.getTime() - 60 * 1000

  if (expired && encryptedRefreshToken === null) {
    throw new InvalidOAuthAccessTokenError("it expired and there is no refresh token")
  }

  let token: string

  try {
    token = await decryptOAuthToken(provider, expired ? encryptedRefreshToken! : row.string(2))
  } catch {
    throw new InvalidOAuthAccessTokenError("the client secret has changed")
  }

  if (!expired) {
    return token
  }

  let tokens

  try {
    tokens = await refreshOAuthTokens(provider, token)
  } catch (error) {
    if (error instanceof OAuthErrorResponseError) {
      throw new InvalidOAuthAccessTokenError(error.message)
    }

    throw new Error(`failed to refresh oauth access token: ${String(error)}`)
  }

  await updateOAuthAccount(
    server,
    oauthAccountId,
    row.string(1),
    await encryptOAuthTokens(provider, tokens)
  )

  return tokens.accessToken
}

export async function getOAuthUser(
  server: SharedServer,
  oauthAccountId: string
): Promise<OAuthUser> {
  const { provider: providerName } = await getOAuthAccount(server, oauthAccountId)
  const accessToken = await getOAuthAccessToken(server, oauthAccountId)
  const provider = getConfiguredOAuthProvider(server, providerName)!
  const oauthUser = await getProviderUser(provider, accessToken)

  await server.database.execute("UPDATE oauth_account SET label = ? WHERE id = ?", [
    oauthUser.label,
    oauthAccountId
  ])

  return oauthUser
}
