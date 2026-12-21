import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionExpiration } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { type DatabaseStatement, isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateOAuthSecret } from "./oauth"
import type { OAuthUser } from "./oauth"
import {
  createUserNameAndImageStatement,
  insertOAuthAccountStatement,
  updateOAuthAccountStatement
} from "./oauth_account"
import type { EncryptedOAuthTokens } from "./oauth_token_encryption"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"

export interface OAuthSigninSession {
  id: string
  secretHash: Uint8Array
  provider: string
  state: string | null
  codeVerifier: string | null
  redirectURL: string
  errorURL: string
  providerUserId: string | null
  label: string | null
  createdAt: Date
}

function compareSecretAgainstHash(
  oauthSigninSession: OAuthSigninSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), oauthSigninSession.secretHash)
}

export async function createOAuthSigninSession(
  server: Server,
  provider: string,
  redirectURL: string,
  errorURL: string
): Promise<{
  oauthSigninSession: OAuthSigninSession
  oauthSigninSessionSecret: Uint8Array
  state: string
  codeVerifier: string
}> {
  const now = getCurrentTimeSecondPrecision()

  const secret = generateSessionSecret()
  const state = generateOAuthSecret()
  const codeVerifier = generateOAuthSecret()

  const oauthSigninSession: OAuthSigninSession = {
    id: generateItemId(),
    secretHash: hashSessionSecret(secret),
    provider,
    state,
    codeVerifier,
    redirectURL,
    errorURL,
    providerUserId: null,
    label: null,
    createdAt: now
  }

  try {
    await server.database.execute(
      "INSERT INTO oauth_signin_session (id, secret_hash, provider, state, code_verifier, redirect_url, error_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [
        oauthSigninSession.id,
        oauthSigninSession.secretHash,
        oauthSigninSession.provider,
        oauthSigninSession.state,
        oauthSigninSession.codeVerifier,
        oauthSigninSession.redirectURL,
        oauthSigninSession.errorURL,
        toUnixSeconds(oauthSigninSession.createdAt)
      ]
    )
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into oauth_signin_session table: ${String(error)}`)
  }

  return { oauthSigninSession, oauthSigninSessionSecret: secret, state, codeVerifier }
}

export async function getOAuthSigninSession(
  server: Server,
  oauthSigninSessionId: string
): Promise<OAuthSigninSession> {
  const row = await server.database.queryOne(
    "SELECT secret_hash, provider, state, code_verifier, redirect_url, error_url, provider_user_id, label, created_at FROM oauth_signin_session WHERE id = ?",
    [oauthSigninSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const oauthSigninSession: OAuthSigninSession = {
    id: oauthSigninSessionId,
    secretHash: row.bytes(0),
    provider: row.string(1),
    state: row.stringNullable(2),
    codeVerifier: row.stringNullable(3),
    redirectURL: row.string(4),
    errorURL: row.string(5),
    providerUserId: row.stringNullable(6),
    label: row.stringNullable(7),
    createdAt: fromUnixSeconds(row.number(8))
  }

  if (Date.now() - oauthSigninSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return oauthSigninSession
}

export function isOAuthSigninSessionStateExpired(oauthSigninSession: OAuthSigninSession): boolean {
  return Date.now() - oauthSigninSession.createdAt.getTime() >= 10 * 60 * 1000
}

export class InvalidOAuthSigninSessionTokenError extends Error {
  constructor() {
    super("invalid oauth signin session token")
  }
}

export async function validateOAuthSigninSessionToken(
  server: Server,
  oauthSigninSessionToken: string
): Promise<OAuthSigninSession> {
  let oauthSigninSessionId: string
  let oauthSigninSessionSecret: Uint8Array

  try {
    ;({ sessionId: oauthSigninSessionId, sessionSecret: oauthSigninSessionSecret } =
      parseSessionToken(oauthSigninSessionToken))
  } catch {
    throw new InvalidOAuthSigninSessionTokenError()
  }

  let oauthSigninSession: OAuthSigninSession

  try {
    oauthSigninSession = await getOAuthSigninSession(server, oauthSigninSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidOAuthSigninSessionTokenError()
    }

    throw new Error(`failed to get oauth signin session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(oauthSigninSession, oauthSigninSessionSecret)) {
    throw new InvalidOAuthSigninSessionTokenError()
  }

  return oauthSigninSession
}

export const oauthSigninSessionTokenCookieName: string =
  sessionTokenCookieNames.oauthSigninSessionToken

export async function validateRequestOAuthSigninSessionToken(
  server: Server,
  request: Request
): Promise<{ oauthSigninSession: OAuthSigninSession; oauthSigninSessionToken: string }> {
  const oauthSigninSessionToken = getCookie(request, oauthSigninSessionTokenCookieName)

  if (oauthSigninSessionToken === null) {
    throw new InvalidOAuthSigninSessionTokenError()
  }

  const oauthSigninSession = await validateOAuthSigninSessionToken(server, oauthSigninSessionToken)
  return { oauthSigninSession, oauthSigninSessionToken }
}

export async function consumeOAuthSigninSessionState(
  server: Server,
  oauthSigninSessionId: string,
  state: string
): Promise<void> {
  const result = await server.database.query(
    "UPDATE oauth_signin_session SET state = NULL, code_verifier = NULL WHERE id = ? AND state = ? RETURNING id",
    [oauthSigninSessionId, state]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function setOAuthSigninSessionOAuthAccount(
  server: Server,
  oauthSigninSessionId: string,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens
): Promise<void> {
  const result = await server.database.query(
    `UPDATE oauth_signin_session SET provider_user_id = ?, label = ?, name = ?, image = ?, access_token = ?, refresh_token = ?, access_token_expires_at = ?
WHERE id = ? AND provider_user_id IS NULL RETURNING id`,
    [
      oauthUser.id,
      oauthUser.label,
      oauthUser.name || null,
      oauthUser.image || null,
      tokens.accessToken,
      tokens.refreshToken,
      tokens.accessTokenExpiresAt,
      oauthSigninSessionId
    ]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeOAuthSignin(
  server: Server,
  oauthSigninSessionId: string,
  oauthAccountId: string,
  userId: string,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens
): Promise<{ authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const accountStatements: DatabaseStatement[] = [
    {
      statement: updateOAuthAccountStatement,
      params: [
        oauthUser.label,
        tokens.accessToken,
        tokens.refreshToken,
        tokens.accessTokenExpiresAt,
        oauthAccountId
      ]
    },
    createUserNameAndImageStatement(oauthAccountId, oauthUser)
  ]

  // Changes nothing if the sign-in was cancelled.
  return await createOAuthSigninAuthSession(
    server,
    oauthSigninSessionId,
    userId,
    accountStatements.map(({ statement, params }) => ({
      statement: `${statement} AND EXISTS (SELECT 1 FROM oauth_signin_session WHERE oauth_signin_session.id = ?)`,
      params: [...params, oauthSigninSessionId]
    }))
  )
}

export async function completeOAuthSigninWithAccountConnection(
  server: Server,
  oauthSigninSession: OAuthSigninSession,
  userId: string,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens
): Promise<{ oauthAccountId: string; authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const oauthAccountId = generateItemId()

  const { authSession, authSessionSecret } = await createOAuthSigninAuthSession(
    server,
    oauthSigninSession.id,
    userId,
    [
      {
        statement: insertOAuthAccountStatement,
        params: [
          oauthAccountId,
          oauthSigninSession.provider,
          oauthUser.id,
          oauthUser.label,
          tokens.accessToken,
          tokens.refreshToken,
          tokens.accessTokenExpiresAt,
          toUnixSeconds(getCurrentTimeSecondPrecision()),
          oauthSigninSession.id,
          userId
        ]
      },
      createUserNameAndImageStatement(oauthAccountId, oauthUser)
    ]
  )

  return { oauthAccountId, authSession, authSessionSecret }
}

export async function completeOAuthSigninWithSignup(
  server: Server,
  oauthSigninSession: OAuthSigninSession,
  emailAddress: string,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens
): Promise<{ oauthAccountId: string; authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const userId = generateItemId()
  const oauthAccountId = generateItemId()

  const { authSession, authSessionSecret } = await createOAuthSigninAuthSession(
    server,
    oauthSigninSession.id,
    userId,
    [
      {
        statement:
          "INSERT INTO user (id, email_address, name, image, created_at) SELECT ?, ?, ?, ?, ? FROM oauth_signin_session WHERE id = ?",
        params: [
          userId,
          emailAddress,
          oauthUser.name || null,
          oauthUser.image || null,
          toUnixSeconds(now),
          oauthSigninSession.id
        ]
      },
      {
        statement: insertOAuthAccountStatement,
        params: [
          oauthAccountId,
          oauthSigninSession.provider,
          oauthUser.id,
          oauthUser.label,
          tokens.accessToken,
          tokens.refreshToken,
          tokens.accessTokenExpiresAt,
          toUnixSeconds(now),
          oauthSigninSession.id,
          userId
        ]
      }
    ]
  )

  return { oauthAccountId, authSession, authSessionSecret }
}

async function createOAuthSigninAuthSession(
  server: Server,
  oauthSigninSessionId: string,
  userId: string,
  accountStatements: DatabaseStatement[]
): Promise<{ authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const authSessionSecret = generateSessionSecret()

  const authSession: AuthSession = {
    id: generateItemId(),
    userId,
    secretHash: hashSessionSecret(authSessionSecret),
    createdAt: now,
    expiresAt: createAuthSessionExpiration(now)
  }

  let results: Rows[]

  try {
    results = await server.database.transaction([
      ...accountStatements,
      {
        statement: `INSERT INTO auth_session (id, user_id, secret_hash, created_at, expires_at)
SELECT ?, user.id, ?, ?, ? FROM user
INNER JOIN oauth_signin_session ON oauth_signin_session.id = ?
WHERE user.id = ?
RETURNING id`,
        params: [
          authSession.id,
          authSession.secretHash,
          toUnixSeconds(authSession.createdAt),
          toUnixSeconds(authSession.expiresAt),
          oauthSigninSessionId,
          authSession.userId
        ]
      },
      {
        statement: "DELETE FROM oauth_signin_session WHERE id = ?",
        params: [oauthSigninSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete oauth signin: ${String(error)}`)
  }

  const authSessionRows = results.at(-2)

  if (authSessionRows === undefined || authSessionRows.count() < 1) {
    throw new ItemNotFoundError()
  }

  return { authSession, authSessionSecret }
}

export async function deleteOAuthSigninSession(
  server: Server,
  oauthSigninSessionId: string
): Promise<void> {
  const result = await server.database.query(
    "DELETE FROM oauth_signin_session WHERE id = ? RETURNING id",
    [oauthSigninSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}
