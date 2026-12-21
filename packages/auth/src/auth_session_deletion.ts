import { sessionTokenCookieNames } from "./action_definitions"
import { getAuthSessionTables } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemNotFoundError } from "./errors"
import type { IdentityVerificationSession } from "./identity_verification"
import { identityVerificationSessionVerifyingActionAuthSessionDeletion } from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generateChallenge } from "./webauthn/parse"

export interface AuthSessionDeletionSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  // Null for all other devices, and only then.
  targetAuthSessionId: string | null
  allOtherDevices: boolean
  identityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  authSessionDeletionSession: AuthSessionDeletionSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), authSessionDeletionSession.secretHash)
}

export async function createAuthSessionDeletionSession(
  server: Server,
  authSessionId: string,
  targetAuthSessionId: string | null
): Promise<{
  authSessionDeletionSession: AuthSessionDeletionSession
  authSessionDeletionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const authSessionDeletionSessionSecret = generateSessionSecret()

  const authSessionDeletionSession: AuthSessionDeletionSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(authSessionDeletionSessionSecret),
    targetAuthSessionId,
    allOtherDevices: targetAuthSessionId === null,
    identityVerified: false,
    createdAt: now
  }

  const identityVerificationSessionSecret = generateSessionSecret()

  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionAuthSessionDeletion,
    verifyingActionId: authSessionDeletionSession.id,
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
          "INSERT INTO auth_session_deletion_session (id, auth_session_id, secret_hash, target_auth_session_id, all_other_devices, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        params: [
          authSessionDeletionSession.id,
          authSessionDeletionSession.authSessionId,
          authSessionDeletionSession.secretHash,
          authSessionDeletionSession.targetAuthSessionId,
          authSessionDeletionSession.allOtherDevices ? 1 : 0,
          toUnixSeconds(authSessionDeletionSession.createdAt)
        ]
      },
      ...(server.identityVerification
        ? [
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
          ]
        : [])
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError()
    }

    throw new Error(`failed to create auth session deletion session: ${String(error)}`)
  }

  return {
    authSessionDeletionSession,
    authSessionDeletionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getAuthSessionDeletionSession(
  server: Server,
  authSessionDeletionSessionId: string
): Promise<AuthSessionDeletionSession> {
  const row = await server.database.queryOne(
    "SELECT auth_session_id, secret_hash, target_auth_session_id, all_other_devices, identity_verified, created_at FROM auth_session_deletion_session WHERE id = ?",
    [authSessionDeletionSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const authSessionDeletionSession: AuthSessionDeletionSession = {
    id: authSessionDeletionSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    targetAuthSessionId: row.stringNullable(2),
    allOtherDevices: Boolean(row.number(3)),
    identityVerified: Boolean(row.number(4)),
    createdAt: fromUnixSeconds(row.number(5))
  }

  if (Date.now() - authSessionDeletionSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return authSessionDeletionSession
}

export class InvalidAuthSessionDeletionSessionTokenError extends Error {
  constructor() {
    super("invalid auth session deletion session token")
  }
}

export async function validateAuthSessionDeletionSessionToken(
  server: Server,
  authSessionDeletionSessionToken: string
): Promise<AuthSessionDeletionSession> {
  let authSessionDeletionSessionId: string
  let authSessionDeletionSessionSecret: Uint8Array

  try {
    ;({ sessionId: authSessionDeletionSessionId, sessionSecret: authSessionDeletionSessionSecret } =
      parseSessionToken(authSessionDeletionSessionToken))
  } catch {
    throw new InvalidAuthSessionDeletionSessionTokenError()
  }

  let authSessionDeletionSession: AuthSessionDeletionSession

  try {
    authSessionDeletionSession = await getAuthSessionDeletionSession(
      server,
      authSessionDeletionSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidAuthSessionDeletionSessionTokenError()
    }

    throw new Error(`failed to get auth session deletion session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(authSessionDeletionSession, authSessionDeletionSessionSecret)) {
    throw new InvalidAuthSessionDeletionSessionTokenError()
  }

  return authSessionDeletionSession
}

export const authSessionDeletionSessionTokenCookieName: string =
  sessionTokenCookieNames.authSessionDeletionSessionToken

export async function validateRequestAuthSessionDeletionSessionToken(
  server: Server,
  request: Request
): Promise<{
  authSessionDeletionSession: AuthSessionDeletionSession
  authSessionDeletionSessionToken: string
}> {
  const authSessionDeletionSessionToken = getCookie(
    request,
    authSessionDeletionSessionTokenCookieName
  )

  if (authSessionDeletionSessionToken === null) {
    throw new InvalidAuthSessionDeletionSessionTokenError()
  }

  const authSessionDeletionSession = await validateAuthSessionDeletionSessionToken(
    server,
    authSessionDeletionSessionToken
  )

  return { authSessionDeletionSession, authSessionDeletionSessionToken }
}

export async function setAuthSessionDeletionSessionAsUserIdentityVerified(
  server: Server,
  authSessionDeletionSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement:
        "UPDATE auth_session_deletion_session SET identity_verified = 1 WHERE id = ? AND identity_verified = 0 RETURNING id",
      params: [authSessionDeletionSessionId]
    },
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'auth_session_deletion' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM auth_session_deletion_session WHERE auth_session_deletion_session.id = ? AND auth_session_deletion_session.identity_verified = 1)",
            params: [authSessionDeletionSessionId, authSessionDeletionSessionId]
          }
        ]
      : [])
  ])

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeAuthSessionDeletion(
  server: Server,
  authSessionDeletionSessionId: string,
  userId: string
): Promise<void> {
  const authSessionIdsQuery = `SELECT auth_session.id FROM auth_session_deletion_session
INNER JOIN auth_session ON auth_session.user_id = ?
WHERE auth_session_deletion_session.id = ?
AND auth_session_deletion_session.identity_verified = 1
AND auth_session.id <> auth_session_deletion_session.auth_session_id
AND (auth_session_deletion_session.all_other_devices = 1 OR auth_session.id = auth_session_deletion_session.target_auth_session_id)`

  const results = await server.database.transaction([
    ...(server.identityVerificationTable
      ? [
          {
            statement: `DELETE FROM identity_verification_session WHERE verifying_action = 'auth_session_deletion' AND verifying_action_id IN (SELECT id FROM auth_session_deletion_session WHERE target_auth_session_id IN (${authSessionIdsQuery}))`,
            params: [userId, authSessionDeletionSessionId]
          }
        ]
      : []),
    ...[...getAuthSessionTables(server), "account_deletion_session"].map((table) => ({
      statement: `DELETE FROM ${table} WHERE auth_session_id IN (${authSessionIdsQuery})`,
      params: [userId, authSessionDeletionSessionId]
    })),
    // The queries here read this auth session deletion session, so it is deleted last.
    {
      statement: `DELETE FROM auth_session_deletion_session WHERE target_auth_session_id IN (${authSessionIdsQuery}) AND id <> ?`,
      params: [userId, authSessionDeletionSessionId, authSessionDeletionSessionId]
    },
    {
      statement: `DELETE FROM auth_session WHERE id IN (${authSessionIdsQuery}) RETURNING id`,
      params: [userId, authSessionDeletionSessionId]
    },
    {
      statement:
        "DELETE FROM auth_session_deletion_session WHERE id = ? AND identity_verified = 1 RETURNING all_other_devices",
      params: [authSessionDeletionSessionId]
    }
  ])

  const authSessionRows = results.at(-2)
  const [row] = results.at(-1) ?? []

  // There may be no other devices left, but a single session has to be there.
  if (
    (authSessionRows === undefined || authSessionRows.count() < 1) &&
    (row === undefined || row.number(0) !== 1)
  ) {
    throw new ItemNotFoundError()
  }
}

export async function deleteAuthSessionDeletionSession(
  server: Server,
  authSessionDeletionSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'auth_session_deletion' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM auth_session_deletion_session WHERE id = ?)",
            params: [authSessionDeletionSessionId, authSessionDeletionSessionId]
          }
        ]
      : []),
    {
      statement: "DELETE FROM auth_session_deletion_session WHERE id = ? RETURNING id",
      params: [authSessionDeletionSessionId]
    }
  ])

  const authSessionDeletionSessionRows = results.at(-1)

  if (authSessionDeletionSessionRows === undefined || authSessionDeletionSessionRows.count() < 1) {
    throw new ItemNotFoundError()
  }
}
