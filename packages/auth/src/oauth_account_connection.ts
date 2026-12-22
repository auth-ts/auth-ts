import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionOAuthAccountConnection
} from "./identity_verification"
import { generateOAuthSecret, type OAuthUser } from "./oauth"
import { createUserNameAndPictureStatement, type OAuthAccount } from "./oauth_account"
import type { EncryptedOAuthTokens } from "./oauth_token_encryption"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createVerificationDeletionStatement,
  createVerificationExpiration,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface OAuthAccountConnectionSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  provider: string
  identityVerified: boolean
  state: string | null
  codeVerifier: string | null
  redirectURL: string
  errorURL: string
  createdAt: Date
}

function compareSecretAgainstHash(
  oauthAccountConnectionSession: OAuthAccountConnectionSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), oauthAccountConnectionSession.secretHash)
}

export async function createOAuthAccountConnectionSession(
  server: Server,
  authSessionId: string,
  provider: string,
  redirectURL: string,
  errorURL: string
): Promise<{
  oauthAccountConnectionSession: OAuthAccountConnectionSession
  oauthAccountConnectionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const oauthAccountConnectionSessionSecret = generateSessionSecret()

  const oauthAccountConnectionSession: OAuthAccountConnectionSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(oauthAccountConnectionSessionSecret),
    provider,
    identityVerified: false,
    state: null,
    codeVerifier: null,
    redirectURL,
    errorURL,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionOAuthAccountConnection,
      oauthAccountConnectionSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    {
      statement: `INSERT INTO verification (id, action, user_id, session_id, secret_hash, identifier, redirect_url, error_url, created_at, expires_at)
SELECT ?, 'oauth_account_connection', user_id, id, ?, ?, ?, ?, ?, ? FROM session WHERE id = ?
RETURNING id`,
      params: [
        oauthAccountConnectionSession.id,
        oauthAccountConnectionSession.secretHash,
        oauthAccountConnectionSession.provider,
        oauthAccountConnectionSession.redirectURL,
        oauthAccountConnectionSession.errorURL,
        toUnixSeconds(oauthAccountConnectionSession.createdAt),
        toUnixSeconds(createVerificationExpiration(oauthAccountConnectionSession.createdAt)),
        authSessionId
      ]
    },
    createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)
  ])

  return {
    oauthAccountConnectionSession,
    oauthAccountConnectionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getOAuthAccountConnectionSession(
  server: Server,
  oauthAccountConnectionSessionId: string
): Promise<OAuthAccountConnectionSession> {
  const row = await server.database.queryOne(
    "SELECT session_id, secret_hash, identifier, identity_verified, state, code_verifier, redirect_url, error_url, created_at FROM verification WHERE id = ? AND action = 'oauth_account_connection' AND expires_at > ?",
    [oauthAccountConnectionSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const oauthAccountConnectionSession: OAuthAccountConnectionSession = {
    id: oauthAccountConnectionSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    provider: row.string(2),
    identityVerified: Boolean(row.number(3)),
    state: row.stringNullable(4),
    codeVerifier: row.stringNullable(5),
    redirectURL: row.string(6),
    errorURL: row.string(7),
    createdAt: fromUnixSeconds(row.number(8))
  }

  return oauthAccountConnectionSession
}

export class InvalidOAuthAccountConnectionSessionTokenError extends Error {
  constructor() {
    super("invalid oauth account connection session token")
  }
}

export async function validateOAuthAccountConnectionSessionToken(
  server: Server,
  oauthAccountConnectionSessionToken: string
): Promise<OAuthAccountConnectionSession> {
  let oauthAccountConnectionSessionId: string
  let oauthAccountConnectionSessionSecret: Uint8Array

  try {
    ;({
      sessionId: oauthAccountConnectionSessionId,
      sessionSecret: oauthAccountConnectionSessionSecret
    } = parseSessionToken(oauthAccountConnectionSessionToken))
  } catch {
    throw new InvalidOAuthAccountConnectionSessionTokenError()
  }

  let oauthAccountConnectionSession: OAuthAccountConnectionSession

  try {
    oauthAccountConnectionSession = await getOAuthAccountConnectionSession(
      server,
      oauthAccountConnectionSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidOAuthAccountConnectionSessionTokenError()
    }

    throw new Error(`failed to get oauth account connection session: ${String(error)}`)
  }

  if (
    !compareSecretAgainstHash(oauthAccountConnectionSession, oauthAccountConnectionSessionSecret)
  ) {
    throw new InvalidOAuthAccountConnectionSessionTokenError()
  }

  return oauthAccountConnectionSession
}

export const oauthAccountConnectionSessionTokenCookieName: string =
  sessionTokenCookieNames.oauthAccountConnectionSessionToken

export async function validateRequestOAuthAccountConnectionSessionToken(
  server: Server,
  request: Request
): Promise<{
  oauthAccountConnectionSession: OAuthAccountConnectionSession
  oauthAccountConnectionSessionToken: string
}> {
  const oauthAccountConnectionSessionToken = getCookie(
    request,
    oauthAccountConnectionSessionTokenCookieName
  )

  if (oauthAccountConnectionSessionToken === null) {
    throw new InvalidOAuthAccountConnectionSessionTokenError()
  }

  const oauthAccountConnectionSession = await validateOAuthAccountConnectionSessionToken(
    server,
    oauthAccountConnectionSessionToken
  )

  return { oauthAccountConnectionSession, oauthAccountConnectionSessionToken }
}

export async function issueOAuthAccountConnectionSessionState(
  server: Server,
  oauthAccountConnectionSessionId: string
): Promise<{ state: string; codeVerifier: string }> {
  const state = generateOAuthSecret()
  const codeVerifier = generateOAuthSecret()

  const result = await server.database.query(
    "UPDATE verification SET state = ?, code_verifier = ? WHERE id = ? AND action = 'oauth_account_connection' AND identity_verified = 1 RETURNING id",
    [state, codeVerifier, oauthAccountConnectionSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return { state, codeVerifier }
}

export async function consumeOAuthAccountConnectionSessionState(
  server: Server,
  oauthAccountConnectionSessionId: string,
  state: string
): Promise<void> {
  const result = await server.database.query(
    "UPDATE verification SET state = NULL, code_verifier = NULL WHERE id = ? AND action = 'oauth_account_connection' AND state = ? RETURNING id",
    [oauthAccountConnectionSessionId, state]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeOAuthAccountConnection(
  server: Server,
  oauthAccountConnectionSessionId: string,
  userId: string,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens
): Promise<OAuthAccount> {
  const now = getCurrentTimeSecondPrecision()

  const oauthAccountId = generateItemId()

  let results: Rows[]

  try {
    results = await server.database.transaction([
      // A change that ends this connection locks the user first and then waits for the verification.
      // Filling in the name and picture last would wait for that change.
      createSigninMethodLockStatement(userId),
      {
        statement: `INSERT INTO oauth_account (id, user_id, provider, provider_user_id, label, access_token, refresh_token, access_token_expires_at, created_at)
SELECT ?, user_id, identifier, ?, ?, ?, ?, ?, ? FROM verification
WHERE id = ?
AND action = 'oauth_account_connection'
AND user_id = ?
AND identity_verified = 1
RETURNING user_id, provider`,
        params: [
          oauthAccountId,
          oauthUser.id,
          oauthUser.label,
          tokens.accessToken,
          tokens.refreshToken,
          tokens.accessTokenExpiresAt,
          toUnixSeconds(now),
          oauthAccountConnectionSessionId,
          userId
        ]
      },
      createVerificationDeletionStatement(
        "verification.id = ? AND verification.action = 'oauth_account_connection' AND EXISTS (SELECT 1 FROM oauth_account WHERE id = ?)",
        [oauthAccountConnectionSessionId, oauthAccountId]
      ),
      createUserNameAndPictureStatement(oauthAccountId, oauthUser)
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete oauth account connection: ${String(error)}`)
  }

  const [row] = results[1] ?? []

  if (row === undefined) {
    throw new ItemNotFoundError()
  }

  return {
    id: oauthAccountId,
    userId: row.string(0),
    provider: row.string(1),
    providerUserId: oauthUser.id,
    label: oauthUser.label,
    createdAt: now
  }
}

export async function deleteOAuthAccountConnectionSession(
  server: Server,
  oauthAccountConnectionSessionId: string
): Promise<void> {
  await deleteUserVerification(server, oauthAccountConnectionSessionId, "oauth_account_connection")
}
