import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, generateAuthSession } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { type DatabaseStatement, isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateOAuthSecret } from "./oauth"
import type { OAuthUser } from "./oauth"
import {
  createUserNameAndPictureStatement,
  insertOAuthAccountStatement,
  updateOAuthAccountStatement
} from "./oauth_account"
import type { EncryptedOAuthTokens } from "./oauth_token_encryption"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createPasskeyOnlyLockStatements } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createVerificationExpiration, deleteVerification } from "./verification"

export interface OAuthSigninSession {
  id: string
  secretHash: Uint8Array
  provider: string
  state: string | null
  codeVerifier: string | null
  redirectURL: string
  errorURL: string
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
    createdAt: now
  }

  try {
    await server.database.execute(
      "INSERT INTO verification (id, action, secret_hash, identifier, state, code_verifier, redirect_url, error_url, created_at, expires_at) VALUES (?, 'oauth_signin', ?, ?, ?, ?, ?, ?, ?, ?)",
      [
        oauthSigninSession.id,
        oauthSigninSession.secretHash,
        oauthSigninSession.provider,
        oauthSigninSession.state,
        oauthSigninSession.codeVerifier,
        oauthSigninSession.redirectURL,
        oauthSigninSession.errorURL,
        toUnixSeconds(oauthSigninSession.createdAt),
        toUnixSeconds(createVerificationExpiration(oauthSigninSession.createdAt))
      ]
    )
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  return { oauthSigninSession, oauthSigninSessionSecret: secret, state, codeVerifier }
}

export async function getOAuthSigninSession(
  server: Server,
  oauthSigninSessionId: string
): Promise<OAuthSigninSession> {
  const row = await server.database.queryOne(
    "SELECT secret_hash, identifier, state, code_verifier, redirect_url, error_url, created_at FROM verification WHERE id = ? AND action = 'oauth_signin' AND expires_at > ?",
    [oauthSigninSessionId, toUnixSeconds(new Date())]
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
    createdAt: fromUnixSeconds(row.number(6))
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
    "UPDATE verification SET state = NULL, code_verifier = NULL WHERE id = ? AND action = 'oauth_signin' AND state = ? RETURNING id",
    [oauthSigninSessionId, state]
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
    createUserNameAndPictureStatement(oauthAccountId, oauthUser)
  ]

  // Changes nothing if the sign-in was cancelled.
  return await createOAuthSigninAuthSession(
    server,
    oauthSigninSessionId,
    userId,
    accountStatements.map(({ statement, params }) => ({
      statement: `${statement} AND EXISTS (SELECT 1 FROM verification WHERE verification.id = ? AND verification.action = 'oauth_signin')`,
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
      createUserNameAndPictureStatement(oauthAccountId, oauthUser)
    ]
  )

  return { oauthAccountId, authSession, authSessionSecret }
}

export async function completeOAuthSigninWithSignup(
  server: Server,
  oauthSigninSession: OAuthSigninSession,
  emailAddress: string | null,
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
          "INSERT INTO user (id, email_address, name, picture, created_at, updated_at) SELECT ?, ?, ?, ?, ?, ? FROM verification WHERE id = ? AND action = 'oauth_signin'",
        params: [
          userId,
          emailAddress,
          oauthUser.name || null,
          oauthUser.picture || null,
          toUnixSeconds(now),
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

  const { authSession, authSessionSecret } = generateAuthSession(server, userId, now)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      ...createPasskeyOnlyLockStatements(server, userId),
      // Without the session, the statements below change nothing.
      ...(server.passkeyOnlyTables
        ? [
            {
              statement:
                "DELETE FROM verification WHERE id = ? AND action = 'oauth_signin' AND EXISTS (SELECT 1 FROM user WHERE user.id = ? AND user.passkey_only = 1)",
              params: [oauthSigninSessionId, userId]
            }
          ]
        : []),
      ...accountStatements,
      {
        statement: `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, user_agent${server.clientIPCountryHeader ? ", ip_country" : ""})
SELECT ?, user.id, ?, ?, ?, ?, ?, ?${server.clientIPCountryHeader ? ", ?" : ""} FROM user
INNER JOIN verification ON verification.id = ? AND verification.action = 'oauth_signin'
WHERE user.id = ?
RETURNING id`,
        params: [
          authSession.id,
          authSession.secretHash,
          toUnixSeconds(authSession.createdAt),
          toUnixSeconds(authSession.updatedAt),
          toUnixSeconds(authSession.expiresAt),
          authSession.ipAddress,
          authSession.userAgent,
          ...(server.clientIPCountryHeader ? [authSession.ipCountry] : []),
          oauthSigninSessionId,
          authSession.userId
        ]
      },
      {
        statement: "DELETE FROM verification WHERE id = ? AND action = 'oauth_signin'",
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
  await deleteVerification(server, oauthSigninSessionId, ["oauth_signin"])
}
