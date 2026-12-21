import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import type { IdentityVerificationSession } from "./identity_verification"
import { identityVerificationSessionVerifyingActionOAuthAccountConnection } from "./identity_verification"
import { generateOAuthSecret, type OAuthUser } from "./oauth"
import { createUserNameAndImageStatement, type OAuthAccount } from "./oauth_account"
import type { EncryptedOAuthTokens } from "./oauth_token_encryption"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generateChallenge } from "./webauthn/parse"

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

  const identityVerificationSessionSecret = generateSessionSecret()

  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionOAuthAccountConnection,
    verifyingActionId: oauthAccountConnectionSession.id,
    passkeyVerificationChallenge: generateChallenge(),
    emailCodeHash: null,
    emailCodeSalt: null,
    phoneCodeHash: null,
    phoneCodeSalt: null,
    phoneCodeCreatedAt: null,
    createdAt: now
  }

  try {
    await server.database.transaction([
      {
        statement:
          "INSERT INTO oauth_account_connection_session (id, auth_session_id, secret_hash, provider, redirect_url, error_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        params: [
          oauthAccountConnectionSession.id,
          oauthAccountConnectionSession.authSessionId,
          oauthAccountConnectionSession.secretHash,
          oauthAccountConnectionSession.provider,
          oauthAccountConnectionSession.redirectURL,
          oauthAccountConnectionSession.errorURL,
          toUnixSeconds(oauthAccountConnectionSession.createdAt)
        ]
      },
      {
        statement:
          "INSERT INTO identity_verification_session (id, auth_session_id, secret_hash, verifying_action, verifying_action_id, passkey_verification_challenge, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        params: [
          identityVerificationSession.id,
          identityVerificationSession.authSessionId,
          identityVerificationSession.secretHash,
          identityVerificationSession.verifyingAction,
          identityVerificationSession.verifyingActionId,
          identityVerificationSession.passkeyVerificationChallenge,
          toUnixSeconds(identityVerificationSession.createdAt)
        ]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError()
    }

    throw new Error(`failed to create oauth account connection session: ${String(error)}`)
  }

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
    "SELECT auth_session_id, secret_hash, provider, identity_verified, state, code_verifier, redirect_url, error_url, created_at FROM oauth_account_connection_session WHERE id = ?",
    [oauthAccountConnectionSessionId]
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

  if (Date.now() - oauthAccountConnectionSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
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
    "UPDATE oauth_account_connection_session SET state = ?, code_verifier = ? WHERE id = ? AND identity_verified = 1 RETURNING id",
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
    "UPDATE oauth_account_connection_session SET state = NULL, code_verifier = NULL WHERE id = ? AND state = ? RETURNING id",
    [oauthAccountConnectionSessionId, state]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeOAuthAccountConnection(
  server: Server,
  oauthAccountConnectionSessionId: string,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens
): Promise<OAuthAccount> {
  const now = getCurrentTimeSecondPrecision()

  const oauthAccountId = generateItemId()

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `INSERT INTO oauth_account (id, user_id, provider, provider_user_id, label, access_token, refresh_token, access_token_expires_at, created_at)
SELECT ?, auth_session.user_id, oauth_account_connection_session.provider, ?, ?, ?, ?, ?, ? FROM oauth_account_connection_session
INNER JOIN auth_session ON oauth_account_connection_session.auth_session_id = auth_session.id
WHERE oauth_account_connection_session.id = ?
AND oauth_account_connection_session.identity_verified = 1
RETURNING user_id, provider`,
        params: [
          oauthAccountId,
          oauthUser.id,
          oauthUser.label,
          tokens.accessToken,
          tokens.refreshToken,
          tokens.accessTokenExpiresAt,
          toUnixSeconds(now),
          oauthAccountConnectionSessionId
        ]
      },
      {
        statement:
          "DELETE FROM oauth_account_connection_session WHERE id = ? AND EXISTS (SELECT 1 FROM oauth_account WHERE id = ?)",
        params: [oauthAccountConnectionSessionId, oauthAccountId]
      },
      createUserNameAndImageStatement(oauthAccountId, oauthUser)
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete oauth account connection: ${String(error)}`)
  }

  const [row] = results[0] ?? []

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
  const results = await server.database.transaction([
    {
      statement:
        "DELETE FROM identity_verification_session WHERE verifying_action = 'oauth_account_connection' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM oauth_account_connection_session WHERE id = ?)",
      params: [oauthAccountConnectionSessionId, oauthAccountConnectionSessionId]
    },
    {
      statement: "DELETE FROM oauth_account_connection_session WHERE id = ? RETURNING id",
      params: [oauthAccountConnectionSessionId]
    }
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}
