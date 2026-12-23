import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionAuthSessionDeletion
} from "./identity_verification"
import { generateItemId } from "./random"
import { getRequestRememberedDeviceId } from "./remembered_device"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createAuthSessionVerificationsCondition,
  createUserActionCondition,
  setUserIdentityVerified,
  createUserVerificationInsertStatement,
  createVerificationDeletionStatement,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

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

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionAuthSessionDeletion,
      authSessionDeletionSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStatement({
      id: authSessionDeletionSession.id,
      action:
        targetAuthSessionId === null ? "other_auth_sessions_deletion" : "auth_session_deletion",
      authSessionId,
      secretHash: authSessionDeletionSession.secretHash,
      target: targetAuthSessionId === null ? null : { table: "session", id: targetAuthSessionId },
      createdAt: now
    }),
    ...(server.identityVerification
      ? [createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)]
      : [])
  ])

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
    "SELECT session_id, secret_hash, target_id, action, identity_verified, created_at FROM verification WHERE id = ? AND action IN ('auth_session_deletion', 'other_auth_sessions_deletion') AND expires_at > ?",
    [authSessionDeletionSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const authSessionDeletionSession: AuthSessionDeletionSession = {
    id: authSessionDeletionSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    targetAuthSessionId: row.stringNullable(2),
    allOtherDevices: row.string(3) === "other_auth_sessions_deletion",
    identityVerified: Boolean(row.number(4)),
    createdAt: fromUnixSeconds(row.number(5))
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
  await setUserIdentityVerified(server, authSessionDeletionSessionId, "auth_session_deletion")
}

export async function completeAuthSessionDeletion(
  server: Server,
  authSessionDeletionSessionId: string,
  userId: string
): Promise<void> {
  const authSessionIdsQuery = `SELECT session.id FROM verification AS deletion
INNER JOIN session ON session.user_id = deletion.user_id
WHERE deletion.id = ?
AND deletion.user_id = ?
AND deletion.identity_verified = 1
AND session.id <> deletion.session_id
AND (deletion.action = 'other_auth_sessions_deletion' OR (deletion.action = 'auth_session_deletion' AND session.id = deletion.target_id))`

  const params = [authSessionDeletionSessionId, userId]

  const results = await server.database.transaction([
    // First, like every change that ends what the user has started. In another order, each could wait
    // for what the other has.
    createSigninMethodLockStatement(userId),
    // The queries read this verification, so it is deleted last.
    createVerificationDeletionStatement(
      `verification.id <> ? AND (${createAuthSessionVerificationsCondition(authSessionIdsQuery)})`,
      [authSessionDeletionSessionId, ...params, ...params]
    ),
    // This browser stays remembered, also after signing in without a password.
    {
      statement: `DELETE FROM verification WHERE user_id = ? AND action = 'remembered_device'
AND EXISTS (SELECT 1 FROM verification AS deletion
WHERE deletion.id = ?
AND deletion.user_id = verification.user_id
AND deletion.identity_verified = 1
AND ((deletion.action = 'auth_session_deletion' AND verification.target_id = deletion.target_id)
OR (deletion.action = 'other_auth_sessions_deletion' AND verification.target_id <> deletion.session_id AND verification.id <> ?)))`,
      params: [userId, authSessionDeletionSessionId, getRequestRememberedDeviceId(server, userId)]
    },
    {
      statement: `DELETE FROM session WHERE id IN (${authSessionIdsQuery}) RETURNING id`,
      params
    },
    createVerificationDeletionStatement(
      `verification.id = ? AND ${createUserActionCondition("auth_session_deletion")} AND verification.identity_verified = 1`,
      [authSessionDeletionSessionId],
      "RETURNING action"
    )
  ])

  const [, , , authSessionRows, verificationRows = []] = results

  const allOtherDevices = Array.from(verificationRows).some(
    (row) => row.string(0) === "other_auth_sessions_deletion"
  )

  // There may be no other devices left, but a single session has to be there.
  if ((authSessionRows === undefined || authSessionRows.count() < 1) && !allOtherDevices) {
    throw new ItemNotFoundError()
  }
}

export async function deleteAuthSessionDeletionSession(
  server: Server,
  authSessionDeletionSessionId: string
): Promise<void> {
  await deleteUserVerification(server, authSessionDeletionSessionId, "auth_session_deletion")
}
