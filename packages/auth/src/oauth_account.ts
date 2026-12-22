import type { DatabaseStatement } from "./database"
import { ItemNotFoundError } from "./errors"
import {
  getConfiguredOAuthProvider,
  getProviderUser,
  OAuthErrorResponseError,
  type OAuthProvider,
  type OAuthTokens,
  type OAuthUser,
  refreshOAuthTokens
} from "./oauth"
import {
  decryptOAuthToken,
  type EncryptedOAuthTokens,
  encryptOAuthTokens
} from "./oauth_token_encryption"
import type { Server, SharedServer } from "./server"
import { createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, toUnixSeconds } from "./time"
import { createUserUpdatedAtAssignment } from "./user_updated_at"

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
SELECT ?, user.id, ?, ?, ?, ?, ?, ?, ? FROM user
INNER JOIN verification ON verification.id = ? AND verification.action = 'oauth_signin'
WHERE user.id = ?`

// Providers can leave the refresh token out when it hasn't changed.
export const updateOAuthAccountStatement =
  "UPDATE oauth_account SET label = ?, access_token = ?, refresh_token = COALESCE(?, refresh_token), access_token_expires_at = ? WHERE id = ?"

export async function updateOAuthAccount(
  server: SharedServer,
  oauthAccount: OAuthAccount,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens
): Promise<void> {
  await server.database.transaction([
    // First, because disconnecting the account locks the user before it deletes the account.
    createSigninMethodLockStatement(oauthAccount.userId),
    {
      statement: updateOAuthAccountStatement,
      params: [
        oauthUser.label,
        tokens.accessToken,
        tokens.refreshToken,
        tokens.accessTokenExpiresAt,
        oauthAccount.id
      ]
    },
    createUserNameAndPictureStatement(oauthAccount.id, oauthUser)
  ])
}

export function createUserNameAndPictureStatement(
  oauthAccountId: string,
  { name, picture }: OAuthUser
): DatabaseStatement {
  const updatedAt = createUserUpdatedAtAssignment(new Date())

  return {
    // Leaves the row alone when there is nothing to fill in. Postgres only knows the type of a
    // parameter next to a column, so each one is in a COALESCE.
    statement: `UPDATE user SET name = COALESCE(name, ?), picture = COALESCE(picture, ?), ${updatedAt.assignment}
WHERE id IN (SELECT user_id FROM oauth_account WHERE id = ?)
AND ((name IS NULL AND COALESCE(name, ?) IS NOT NULL) OR (picture IS NULL AND COALESCE(picture, ?) IS NOT NULL))`,
    params: [
      name || null,
      picture || null,
      ...updatedAt.params,
      oauthAccountId,
      name || null,
      picture || null
    ]
  }
}

export class InvalidOAuthAccessTokenError extends Error {
  constructor(reason: string) {
    super(`invalid oauth access token: ${reason}`)
  }
}

const refreshLockSeconds = 30

export async function getOAuthAccessToken(
  server: SharedServer,
  oauthAccountId: string
): Promise<string> {
  let firstAccessToken: string | null = null
  let delay = 100
  let waited = 0

  while (waited <= (refreshLockSeconds + 2) * 1000) {
    const row = await server.database.queryOne(
      "SELECT provider, access_token, refresh_token, access_token_expires_at FROM oauth_account WHERE id = ?",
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

    const encryptedAccessToken = row.string(1)
    const encryptedRefreshToken = row.stringNullable(2)
    const accessTokenExpiresAt = row.get(3) === null ? null : fromUnixSeconds(row.number(3))

    firstAccessToken ??= encryptedAccessToken
    const replaced = encryptedAccessToken !== firstAccessToken

    // Refreshes a minute early, to leave time to use the token, unless another request just stored it.
    const refreshWindow = encryptedRefreshToken === null || replaced ? 0 : 60 * 1000

    const expired =
      accessTokenExpiresAt !== null && Date.now() >= accessTokenExpiresAt.getTime() - refreshWindow

    if (!expired) {
      return await decryptStoredOAuthToken(provider, encryptedAccessToken)
    }

    if (encryptedRefreshToken === null) {
      throw new InvalidOAuthAccessTokenError("it expired and there is no refresh token")
    }

    const refreshToken = await decryptStoredOAuthToken(provider, encryptedRefreshToken)
    const now = toUnixSeconds(new Date())
    const lockExpiresAt = now + refreshLockSeconds

    const lock = await server.database.query(
      "UPDATE oauth_account SET refresh_lock_expires_at = ? WHERE id = ? AND access_token = ? AND (refresh_lock_expires_at IS NULL OR refresh_lock_expires_at <= ?) RETURNING id",
      [lockExpiresAt, oauthAccountId, encryptedAccessToken, now]
    )

    if (lock.count() > 0) {
      try {
        const accessToken = await refreshLockedOAuthAccount(
          server,
          oauthAccountId,
          provider,
          encryptedAccessToken,
          refreshToken
        )

        if (accessToken !== null) {
          return accessToken
        }
      } finally {
        await server.database.execute(
          "UPDATE oauth_account SET refresh_lock_expires_at = NULL WHERE id = ? AND refresh_lock_expires_at = ?",
          [oauthAccountId, lockExpiresAt]
        )
      }

      continue
    }

    await new Promise((resolve) => setTimeout(resolve, delay))
    waited += delay
    delay = Math.min(delay * 2, 2000)
  }

  throw new Error("timed out waiting for another request to refresh the oauth access token")
}

async function decryptStoredOAuthToken(
  provider: OAuthProvider,
  encryptedToken: string
): Promise<string> {
  try {
    return await decryptOAuthToken(provider, encryptedToken)
  } catch {
    throw new InvalidOAuthAccessTokenError("the client secret has changed")
  }
}

// Returns null if a sign-in replaced the refresh token before the provider refused it.
async function refreshLockedOAuthAccount(
  server: SharedServer,
  oauthAccountId: string,
  provider: OAuthProvider,
  encryptedAccessToken: string,
  refreshToken: string
): Promise<string | null> {
  let tokens: OAuthTokens

  try {
    tokens = await refreshOAuthTokens(provider, refreshToken)
  } catch (error) {
    // GitHub's code for an invalid refresh token is bad_refresh_token.
    if (
      error instanceof OAuthErrorResponseError &&
      ["invalid_grant", "bad_refresh_token"].includes(error.errorCode)
    ) {
      const result = await server.database.query(
        "UPDATE oauth_account SET refresh_token = NULL WHERE id = ? AND access_token = ? RETURNING id",
        [oauthAccountId, encryptedAccessToken]
      )

      if (result.count() < 1) {
        return null
      }

      throw new InvalidOAuthAccessTokenError(error.message)
    }

    throw new Error(`failed to refresh oauth access token: ${String(error)}`)
  }

  const encryptedTokens = await encryptOAuthTokens(provider, tokens)

  // Keeps the tokens of a sign-in that finished first.
  await server.database.execute(
    "UPDATE oauth_account SET access_token = ?, refresh_token = COALESCE(?, refresh_token), access_token_expires_at = ? WHERE id = ? AND access_token = ?",
    [
      encryptedTokens.accessToken,
      encryptedTokens.refreshToken,
      encryptedTokens.accessTokenExpiresAt,
      oauthAccountId,
      encryptedAccessToken
    ]
  )

  return tokens.accessToken
}

export async function getOAuthUser(
  server: SharedServer,
  oauthAccountId: string
): Promise<OAuthUser> {
  const { userId, provider: providerName, label } = await getOAuthAccount(server, oauthAccountId)
  const accessToken = await getOAuthAccessToken(server, oauthAccountId)
  const provider = getConfiguredOAuthProvider(server, providerName)!
  const oauthUser = await getProviderUser(provider, accessToken)

  await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      // Keeps the label of a sign-in that finished first.
      statement: "UPDATE oauth_account SET label = ? WHERE id = ? AND label = ?",
      params: [oauthUser.label, oauthAccountId, label]
    },
    createUserNameAndPictureStatement(oauthAccountId, oauthUser)
  ])

  return oauthUser
}
