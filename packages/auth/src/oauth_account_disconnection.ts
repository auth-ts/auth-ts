import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { ItemNotFoundError, LastSigninMethodError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionOAuthAccountDisconnection
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCondition, createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createUserActionsDeletionStatement,
  createUserVerificationInsertStatement,
  createVerificationDeletionStatement,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface OAuthAccountDisconnectionSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  oauthAccountId: string
  identityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), oauthAccountDisconnectionSession.secretHash)
}

export async function createOAuthAccountDisconnectionSession(
  server: Server,
  authSessionId: string,
  oauthAccountId: string
): Promise<{
  oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession
  oauthAccountDisconnectionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const oauthAccountDisconnectionSessionSecret = generateSessionSecret()

  const oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(oauthAccountDisconnectionSessionSecret),
    oauthAccountId,
    identityVerified: false,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionOAuthAccountDisconnection,
      oauthAccountDisconnectionSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStatement({
      id: oauthAccountDisconnectionSession.id,
      action: "oauth_account_disconnection",
      authSessionId,
      secretHash: oauthAccountDisconnectionSession.secretHash,
      target: { table: "oauth_account", id: oauthAccountId },
      createdAt: now
    }),
    createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)
  ])

  return {
    oauthAccountDisconnectionSession,
    oauthAccountDisconnectionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getOAuthAccountDisconnectionSession(
  server: Server,
  oauthAccountDisconnectionSessionId: string
): Promise<OAuthAccountDisconnectionSession> {
  const row = await server.database.queryOne(
    "SELECT session_id, secret_hash, target_id, identity_verified, created_at FROM verification WHERE id = ? AND action = 'oauth_account_disconnection' AND expires_at > ?",
    [oauthAccountDisconnectionSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession = {
    id: oauthAccountDisconnectionSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    oauthAccountId: row.string(2),
    identityVerified: Boolean(row.number(3)),
    createdAt: fromUnixSeconds(row.number(4))
  }

  return oauthAccountDisconnectionSession
}

export class InvalidOAuthAccountDisconnectionSessionTokenError extends Error {
  constructor() {
    super("invalid oauth account disconnection session token")
  }
}

export async function validateOAuthAccountDisconnectionSessionToken(
  server: Server,
  oauthAccountDisconnectionSessionToken: string
): Promise<OAuthAccountDisconnectionSession> {
  let oauthAccountDisconnectionSessionId: string
  let oauthAccountDisconnectionSessionSecret: Uint8Array

  try {
    ;({
      sessionId: oauthAccountDisconnectionSessionId,
      sessionSecret: oauthAccountDisconnectionSessionSecret
    } = parseSessionToken(oauthAccountDisconnectionSessionToken))
  } catch {
    throw new InvalidOAuthAccountDisconnectionSessionTokenError()
  }

  let oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession

  try {
    oauthAccountDisconnectionSession = await getOAuthAccountDisconnectionSession(
      server,
      oauthAccountDisconnectionSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidOAuthAccountDisconnectionSessionTokenError()
    }

    throw new Error(`failed to get oauth account disconnection session: ${String(error)}`)
  }

  if (
    !compareSecretAgainstHash(
      oauthAccountDisconnectionSession,
      oauthAccountDisconnectionSessionSecret
    )
  ) {
    throw new InvalidOAuthAccountDisconnectionSessionTokenError()
  }

  return oauthAccountDisconnectionSession
}

export const oauthAccountDisconnectionSessionTokenCookieName: string =
  sessionTokenCookieNames.oauthAccountDisconnectionSessionToken

export async function validateRequestOAuthAccountDisconnectionSessionToken(
  server: Server,
  request: Request
): Promise<{
  oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession
  oauthAccountDisconnectionSessionToken: string
}> {
  const oauthAccountDisconnectionSessionToken = getCookie(
    request,
    oauthAccountDisconnectionSessionTokenCookieName
  )

  if (oauthAccountDisconnectionSessionToken === null) {
    throw new InvalidOAuthAccountDisconnectionSessionTokenError()
  }

  const oauthAccountDisconnectionSession = await validateOAuthAccountDisconnectionSessionToken(
    server,
    oauthAccountDisconnectionSessionToken
  )

  return { oauthAccountDisconnectionSession, oauthAccountDisconnectionSessionToken }
}

export async function completeOAuthAccountDisconnection(
  server: Server,
  oauthAccountDisconnectionSessionId: string,
  userId: string,
  oauthAccountId: string
): Promise<{ provider: string; label: string }> {
  const { condition, params } = createOtherSigninMethodCondition(server, userId, { oauthAccountId })

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    // Before the row is deleted, while this still shows whether it will be.
    createUserActionsDeletionStatement(
      userId,
      oauthAccountDisconnectionSessionId,
      `EXISTS (SELECT 1 FROM oauth_account WHERE id = (SELECT target_id FROM verification WHERE id = ? AND action = 'oauth_account_disconnection')) AND ${condition}`,
      [oauthAccountDisconnectionSessionId, ...params]
    ),
    {
      statement: `DELETE FROM oauth_account WHERE id = (SELECT target_id FROM verification WHERE id = ? AND action = 'oauth_account_disconnection') AND ${condition} RETURNING provider, label`,
      params: [oauthAccountDisconnectionSessionId, ...params]
    },
    {
      statement:
        "SELECT id FROM oauth_account WHERE id = (SELECT target_id FROM verification WHERE id = ? AND action = 'oauth_account_disconnection')",
      params: [oauthAccountDisconnectionSessionId]
    },
    createVerificationDeletionStatement(
      "verification.id = ? AND verification.action = 'oauth_account_disconnection'",
      [oauthAccountDisconnectionSessionId]
    )
  ])

  const [row] = results[2] ?? []

  if (row === undefined) {
    if (results[3] !== undefined && results[3].count() > 0) {
      throw new LastSigninMethodError()
    }

    throw new ItemNotFoundError()
  }

  return { provider: row.string(0), label: row.string(1) }
}

export async function deleteOAuthAccountDisconnectionSession(
  server: Server,
  oauthAccountDisconnectionSessionId: string
): Promise<void> {
  await deleteUserVerification(
    server,
    oauthAccountDisconnectionSessionId,
    "oauth_account_disconnection"
  )
}
