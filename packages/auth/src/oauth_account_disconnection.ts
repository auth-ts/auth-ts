import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemNotFoundError, LastSigninMethodError } from "./errors"
import type { IdentityVerificationSession } from "./identity_verification"
import { identityVerificationSessionVerifyingActionOAuthAccountDisconnection } from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCondition, createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generateChallenge } from "./webauthn/parse"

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

  const identityVerificationSessionSecret = generateSessionSecret()

  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionOAuthAccountDisconnection,
    verifyingActionId: oauthAccountDisconnectionSession.id,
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
          "INSERT INTO oauth_account_disconnection_session (id, auth_session_id, secret_hash, oauth_account_id, created_at) VALUES (?, ?, ?, ?, ?)",
        params: [
          oauthAccountDisconnectionSession.id,
          oauthAccountDisconnectionSession.authSessionId,
          oauthAccountDisconnectionSession.secretHash,
          oauthAccountDisconnectionSession.oauthAccountId,
          toUnixSeconds(oauthAccountDisconnectionSession.createdAt)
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

    throw new Error(`failed to create oauth account disconnection session: ${String(error)}`)
  }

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
    "SELECT auth_session_id, secret_hash, oauth_account_id, identity_verified, created_at FROM oauth_account_disconnection_session WHERE id = ?",
    [oauthAccountDisconnectionSessionId]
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

  if (Date.now() - oauthAccountDisconnectionSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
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
    {
      statement: `DELETE FROM oauth_account WHERE id = (SELECT oauth_account_id FROM oauth_account_disconnection_session WHERE id = ?) AND ${condition} RETURNING provider, label`,
      params: [oauthAccountDisconnectionSessionId, ...params]
    },
    {
      statement:
        "SELECT id FROM oauth_account WHERE id = (SELECT oauth_account_id FROM oauth_account_disconnection_session WHERE id = ?)",
      params: [oauthAccountDisconnectionSessionId]
    },
    {
      statement: "DELETE FROM oauth_account_disconnection_session WHERE id = ?",
      params: [oauthAccountDisconnectionSessionId]
    }
  ])

  const [row] = results[1] ?? []

  if (row === undefined) {
    if (results[2] !== undefined && results[2].count() > 0) {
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
  const results = await server.database.transaction([
    {
      statement:
        "DELETE FROM identity_verification_session WHERE verifying_action = 'oauth_account_disconnection' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM oauth_account_disconnection_session WHERE id = ?)",
      params: [oauthAccountDisconnectionSessionId, oauthAccountDisconnectionSessionId]
    },
    {
      statement: "DELETE FROM oauth_account_disconnection_session WHERE id = ? RETURNING id",
      params: [oauthAccountDisconnectionSessionId]
    }
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}
