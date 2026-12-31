import {
  type Check,
  type DatabaseRecords,
  parent,
  type SilentWriteStep,
  type Where
} from "./database_adapter"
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
  encryptOAuthTokens,
  getOAuthEncryptionKeys,
  type OAuthTokenType
} from "./oauth_token_encryption"
import { createIdValues, type NewRecordStep } from "./ids"
import type { Server, SharedServer } from "./server"
import { createSigninMethodLockStep } from "./signin_method"
import { addSeconds } from "./time"

export interface OAuthAccount {
  id: string
  userId: string
  provider: string
  providerUserId: string
  label: string
  createdAt: Date
}

const oauthAccountFields = [
  "id",
  "userId",
  "provider",
  "providerUserId",
  "label",
  "createdAt"
] as const

function createOAuthAccount(
  record: Pick<DatabaseRecords["oauthAccount"], (typeof oauthAccountFields)[number]>
): OAuthAccount {
  const { id, userId, provider, providerUserId, label, createdAt } = record
  return { id, userId, provider, providerUserId, label, createdAt }
}

export async function getOAuthAccount(
  server: SharedServer,
  oauthAccountId: string
): Promise<OAuthAccount> {
  if (!server.authMethods.oauth) {
    throw new ItemNotFoundError()
  }

  const record = await server.database.findOne("oauthAccount", {
    where: { id: oauthAccountId },
    select: oauthAccountFields
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  return createOAuthAccount(record)
}

export async function getOAuthAccountByProviderUserId(
  server: Server,
  provider: string,
  providerUserId: string
): Promise<OAuthAccount> {
  const record = await server.database.findOne("oauthAccount", {
    where: { provider, providerUserId },
    select: oauthAccountFields
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  return createOAuthAccount(record)
}

export async function getUserOAuthAccounts(
  server: SharedServer,
  userId: string
): Promise<OAuthAccount[]> {
  if (!server.authMethods.oauth) {
    return []
  }

  const records = await server.database.findMany("oauthAccount", {
    where: { userId },
    select: oauthAccountFields
  })

  return records.map(createOAuthAccount)
}

function createOAuthTokenValues({
  accessToken,
  refreshToken,
  accessTokenExpiresAt
}: EncryptedOAuthTokens): Pick<
  DatabaseRecords["oauthAccount"],
  "accessToken" | "accessTokenExpiresAt"
> & { refreshToken?: string } {
  return {
    accessToken,
    accessTokenExpiresAt,
    // Providers can leave the refresh token out when it hasn't changed.
    ...(refreshToken !== null && { refreshToken })
  }
}

// The IDs are null until the database has made them.
export interface NewOAuthAccount extends Omit<OAuthAccount, "id" | "userId"> {
  id: string | null
  userId: string | null
}

// Finds an account that was inserted earlier in the same transaction. Without an ID, this also finds
// one that was there before, so everything that uses it needs the checks of that insert too.
export function createNewOAuthAccountCondition({
  id,
  userId,
  provider,
  providerUserId
}: NewOAuthAccount): Where<"oauthAccount", never> {
  return {
    ...(id === null ? { provider, providerUserId } : { id }),
    ...(userId !== null && { userId })
  }
}

export function createOAuthAccountInsertStep(
  oauthAccount: NewOAuthAccount,
  tokens: EncryptedOAuthTokens,
  when: Check[],
  // Has to match only the user who gets the account.
  user: Where<"user", never> = { id: oauthAccount.userId! }
): NewRecordStep<"oauthAccount"> {
  const { id, userId, provider, providerUserId, label, createdAt } = oauthAccount

  return {
    insert: "oauthAccount",
    from: { table: "user", where: user },
    values: {
      ...createIdValues(id),
      userId: userId ?? parent("id"),
      provider,
      providerUserId,
      label,
      ...createOAuthTokenValues(tokens),
      createdAt,
      updatedAt: createdAt
    },
    when
  }
}

export interface ReencryptedRefreshToken {
  previous: string
  current: string
}

export function createOAuthAccountUpdateSteps(
  { id, userId }: Pick<OAuthAccount, "id" | "userId">,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens,
  when: Check[] = [],
  retainedRefreshToken: ReencryptedRefreshToken | null = null
): SilentWriteStep[] {
  return [
    {
      update: "oauthAccount",
      where: { id, userId },
      when,
      set: {
        label: oauthUser.label,
        ...createOAuthTokenValues(tokens),
        updatedAt: { max: new Date() }
      }
    },
    ...(tokens.refreshToken === null && retainedRefreshToken !== null
      ? [
          {
            update: "oauthAccount",
            where: { id, userId, refreshToken: retainedRefreshToken.previous },
            when,
            // The step before this one already set updatedAt.
            set: { refreshToken: retainedRefreshToken.current }
          } as const
        ]
      : []),
    ...createUserNameAndPictureSteps({ id, userId }, userId, oauthUser, when)
  ]
}

export async function updateOAuthAccount(
  server: SharedServer,
  oauthAccount: OAuthAccount,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens,
  retainedRefreshToken: ReencryptedRefreshToken | null = null
): Promise<void> {
  await server.database.transaction([
    // First, because disconnecting the account locks the user before it deletes the account.
    createSigninMethodLockStep(oauthAccount.userId),
    ...createOAuthAccountUpdateSteps(oauthAccount, oauthUser, tokens, [], retainedRefreshToken)
  ])
}

// Only fills in what the user doesn't have yet.
export function createUserNameAndPictureSteps(
  oauthAccount: Where<"oauthAccount">,
  userId: string,
  { name, picture }: OAuthUser,
  when: Check[] = []
): SilentWriteStep[] {
  const updatedAt = { max: new Date() }

  const checks: Check[] = [{ exists: "oauthAccount", where: oauthAccount }, ...when]

  return [
    ...(name
      ? [
          {
            update: "user",
            where: { id: userId, name: null },
            when: checks,
            set: { name, updatedAt }
          } as const
        ]
      : []),
    ...(picture
      ? [
          {
            update: "user",
            where: { id: userId, picture: null },
            when: checks,
            set: { picture, updatedAt }
          } as const
        ]
      : [])
  ]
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
  if (!server.authMethods.oauth) {
    throw new ItemNotFoundError()
  }

  let firstAccessToken: string | null = null
  let delay = 100
  let waited = 0

  while (waited <= (refreshLockSeconds + 2) * 1000) {
    const record = await server.database.findOne("oauthAccount", {
      where: { id: oauthAccountId },
      select: ["provider", "providerUserId", "accessToken", "refreshToken", "accessTokenExpiresAt"]
    })

    if (record === null) {
      throw new ItemNotFoundError()
    }

    const provider = getConfiguredOAuthProvider(server, record.provider)

    if (provider === null) {
      throw new Error(`the provider '${record.provider}' is not configured`)
    }

    const {
      accessToken: encryptedAccessToken,
      refreshToken: encryptedRefreshToken,
      accessTokenExpiresAt
    } = record

    firstAccessToken ??= encryptedAccessToken
    const replaced = encryptedAccessToken !== firstAccessToken

    // Refreshes a minute early, to leave time to use the token, unless another request just stored it.
    const refreshWindow = encryptedRefreshToken === null || replaced ? 0 : 60 * 1000

    const expired =
      accessTokenExpiresAt !== null && Date.now() >= accessTokenExpiresAt.getTime() - refreshWindow

    if (!expired) {
      return await decryptStoredOAuthToken(
        record.provider,
        provider,
        encryptedAccessToken,
        record.providerUserId,
        "access"
      )
    }

    if (encryptedRefreshToken === null) {
      throw new InvalidOAuthAccessTokenError("it expired and there is no refresh token")
    }

    const refreshToken = await decryptStoredOAuthToken(
      record.provider,
      provider,
      encryptedRefreshToken,
      record.providerUserId,
      "refresh"
    )

    const now = new Date()
    const lockExpiresAt = addSeconds(now, refreshLockSeconds)

    const lockCount = await server.database.update("oauthAccount", {
      where: {
        id: oauthAccountId,
        accessToken: encryptedAccessToken,
        or: [{ refreshLockExpiresAt: null }, { refreshLockExpiresAt: { lte: now } }]
      },
      set: { refreshLockExpiresAt: lockExpiresAt }
    })

    if (lockCount > 0) {
      try {
        const accessToken = await refreshLockedOAuthAccount(
          server,
          oauthAccountId,
          record.provider,
          provider,
          record.providerUserId,
          encryptedAccessToken,
          refreshToken
        )

        if (accessToken !== null) {
          return accessToken
        }
      } finally {
        await server.database.update("oauthAccount", {
          where: { id: oauthAccountId, refreshLockExpiresAt: lockExpiresAt },
          set: { refreshLockExpiresAt: null }
        })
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
  providerName: string,
  provider: OAuthProvider,
  encryptedToken: string,
  providerUserId: string,
  tokenType: OAuthTokenType
): Promise<string> {
  // Another sign-in can't fix a missing key, so its error isn't an invalid token.
  const encryptionKeys = getOAuthEncryptionKeys(providerName, provider)

  try {
    return await decryptOAuthToken(
      encryptionKeys,
      encryptedToken,
      providerName,
      providerUserId,
      tokenType
    )
  } catch {
    throw new InvalidOAuthAccessTokenError(
      provider.tokenEncryptionKey !== undefined
        ? "the token encryption key has changed"
        : "the client secret has changed"
    )
  }
}

// Returns null if a sign-in replaced the refresh token before the provider refused it.
async function refreshLockedOAuthAccount(
  server: SharedServer,
  oauthAccountId: string,
  providerName: string,
  provider: OAuthProvider,
  providerUserId: string,
  encryptedAccessToken: string,
  refreshToken: string
): Promise<string | null> {
  let tokens: OAuthTokens

  try {
    tokens = await refreshOAuthTokens(providerName, provider, refreshToken)
  } catch (error) {
    // GitHub's code for an invalid refresh token is bad_refresh_token.
    if (
      error instanceof OAuthErrorResponseError &&
      ["invalid_grant", "bad_refresh_token"].includes(error.errorCode)
    ) {
      const count = await server.database.update("oauthAccount", {
        where: { id: oauthAccountId, accessToken: encryptedAccessToken },
        set: { refreshToken: null, updatedAt: { max: new Date() } }
      })

      if (count < 1) {
        return null
      }

      throw new InvalidOAuthAccessTokenError(error.message)
    }

    throw new Error(`failed to refresh oauth access token: ${String(error)}`)
  }

  // Re-encrypt a retained refresh token under the current primary key so key rotation completes on refresh.
  const encryptedTokens = await encryptOAuthTokens(
    providerName,
    provider,
    { ...tokens, refreshToken: tokens.refreshToken ?? refreshToken },
    providerUserId
  )

  // Keeps the tokens of a sign-in that finished first.
  await server.database.update("oauthAccount", {
    where: { id: oauthAccountId, accessToken: encryptedAccessToken },
    set: { ...createOAuthTokenValues(encryptedTokens), updatedAt: { max: new Date() } }
  })

  if (tokens.accessTokenExpiresAt !== null && tokens.accessTokenExpiresAt.getTime() <= Date.now()) {
    throw new Error("failed to refresh oauth access token: the provider returned an expired one")
  }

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
    createSigninMethodLockStep(userId),
    // Keeps the label of a sign-in that finished first.
    ...(oauthUser.label === label
      ? []
      : [
          {
            update: "oauthAccount",
            where: { id: oauthAccountId, label },
            set: { label: oauthUser.label, updatedAt: { max: new Date() } }
          } as const
        ]),
    ...createUserNameAndPictureSteps({ id: oauthAccountId, userId }, userId, oauthUser)
  ])

  return oauthUser
}
