import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import type { DatabaseStatement } from "./database"
import { ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionPasskeyOnlyUpdate
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createUserUpdatedAtAssignment } from "./user_updated_at"
import {
  createUserActionCondition,
  createUserVerificationInsertStatement,
  createVerificationDeletionStatement,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface PasskeyOnlyUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  // Whether to turn it on.
  passkeyOnly: boolean
  identityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), passkeyOnlyUpdateSession.secretHash)
}

export async function createPasskeyOnlyUpdateSession(
  server: Server,
  authSessionId: string,
  passkeyOnly: boolean
): Promise<{
  passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession
  passkeyOnlyUpdateSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const passkeyOnlyUpdateSessionSecret = generateSessionSecret()

  const passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(passkeyOnlyUpdateSessionSecret),
    passkeyOnly,
    identityVerified: false,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionPasskeyOnlyUpdate,
      passkeyOnlyUpdateSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStatement({
      id: passkeyOnlyUpdateSession.id,
      action: passkeyOnly ? "passkey_only_update" : "passkey_only_removal",
      authSessionId,
      secretHash: passkeyOnlyUpdateSession.secretHash,
      createdAt: now
    }),
    createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)
  ])

  return {
    passkeyOnlyUpdateSession,
    passkeyOnlyUpdateSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getPasskeyOnlyUpdateSession(
  server: Server,
  passkeyOnlyUpdateSessionId: string
): Promise<PasskeyOnlyUpdateSession> {
  const row = await server.database.queryOne(
    "SELECT session_id, secret_hash, action, identity_verified, created_at FROM verification WHERE id = ? AND action IN ('passkey_only_update', 'passkey_only_removal') AND expires_at > ?",
    [passkeyOnlyUpdateSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession = {
    id: passkeyOnlyUpdateSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    passkeyOnly: row.string(2) === "passkey_only_update",
    identityVerified: Boolean(row.number(3)),
    createdAt: fromUnixSeconds(row.number(4))
  }

  return passkeyOnlyUpdateSession
}

export class InvalidPasskeyOnlyUpdateSessionTokenError extends Error {
  constructor() {
    super("invalid passkey only update session token")
  }
}

export async function validatePasskeyOnlyUpdateSessionToken(
  server: Server,
  passkeyOnlyUpdateSessionToken: string
): Promise<PasskeyOnlyUpdateSession> {
  let passkeyOnlyUpdateSessionId: string
  let passkeyOnlyUpdateSessionSecret: Uint8Array

  try {
    ;({ sessionId: passkeyOnlyUpdateSessionId, sessionSecret: passkeyOnlyUpdateSessionSecret } =
      parseSessionToken(passkeyOnlyUpdateSessionToken))
  } catch {
    throw new InvalidPasskeyOnlyUpdateSessionTokenError()
  }

  let passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession

  try {
    passkeyOnlyUpdateSession = await getPasskeyOnlyUpdateSession(server, passkeyOnlyUpdateSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPasskeyOnlyUpdateSessionTokenError()
    }

    throw new Error(`failed to get passkey only update session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(passkeyOnlyUpdateSession, passkeyOnlyUpdateSessionSecret)) {
    throw new InvalidPasskeyOnlyUpdateSessionTokenError()
  }

  return passkeyOnlyUpdateSession
}

export const passkeyOnlyUpdateSessionTokenCookieName: string =
  sessionTokenCookieNames.passkeyOnlyUpdateSessionToken

export async function validateRequestPasskeyOnlyUpdateSessionToken(
  server: Server,
  request: Request
): Promise<{
  passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession
  passkeyOnlyUpdateSessionToken: string
}> {
  const passkeyOnlyUpdateSessionToken = getCookie(request, passkeyOnlyUpdateSessionTokenCookieName)

  if (passkeyOnlyUpdateSessionToken === null) {
    throw new InvalidPasskeyOnlyUpdateSessionTokenError()
  }

  const passkeyOnlyUpdateSession = await validatePasskeyOnlyUpdateSessionToken(
    server,
    passkeyOnlyUpdateSessionToken
  )

  return { passkeyOnlyUpdateSession, passkeyOnlyUpdateSessionToken }
}

export async function completePasskeyOnlyUpdate(
  server: Server,
  passkeyOnlyUpdateSessionId: string,
  authSessionId: string,
  userId: string,
  passkeyOnly: boolean
): Promise<void> {
  const value = passkeyOnly ? 1 : 0
  const updatedAt = createUserUpdatedAtAssignment(new Date())

  const results = await server.database.transaction([
    {
      statement: `UPDATE user SET passkey_only = ?, ${updatedAt.assignment} WHERE id = ? AND passkey_only <> ?
AND EXISTS (SELECT 1 FROM verification WHERE id = ? AND action = ? AND identity_verified = 1)${
        passkeyOnly
          ? `
AND EXISTS (SELECT 1 FROM passkey WHERE user_id = ?)
AND EXISTS (SELECT 1 FROM recovery_code WHERE user_id = ?)`
          : ""
      }
RETURNING id`,
      params: [
        value,
        ...updatedAt.params,
        userId,
        value,
        passkeyOnlyUpdateSessionId,
        passkeyOnly ? "passkey_only_update" : "passkey_only_removal",
        ...(passkeyOnly ? [userId, userId] : [])
      ]
    },
    ...(passkeyOnly
      ? createPasskeyOnlyCleanupStatements(passkeyOnlyUpdateSessionId, authSessionId, userId)
      : [
          {
            statement:
              "DELETE FROM verification WHERE user_id = ? AND action = 'account_recovery' AND EXISTS (SELECT 1 FROM user WHERE id = ? AND passkey_only = 0)",
            params: [userId, userId]
          }
        ]),
    createVerificationDeletionStatement(
      `verification.id = ? AND ${createUserActionCondition("passkey_only_update")}`,
      [passkeyOnlyUpdateSessionId]
    )
  ])

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

// Ends everything that another sign-in method may have started, except the current auth session.
function createPasskeyOnlyCleanupStatements(
  passkeyOnlyUpdateSessionId: string,
  authSessionId: string,
  userId: string
): DatabaseStatement[] {
  const turnedOnCondition = `EXISTS (SELECT 1 FROM user
INNER JOIN verification AS passkey_only_update ON passkey_only_update.id = ?
WHERE user.id = ?
AND user.passkey_only = 1
AND passkey_only_update.action = 'passkey_only_update'
AND passkey_only_update.identity_verified = 1)`

  return ["verification", "session"].map((table) => ({
    statement: `DELETE FROM ${table} WHERE user_id = ? AND id <> ? AND ${turnedOnCondition}`,
    params: [
      userId,
      table === "session" ? authSessionId : passkeyOnlyUpdateSessionId,
      passkeyOnlyUpdateSessionId,
      userId
    ]
  }))
}

export async function deletePasskeyOnlyUpdateSession(
  server: Server,
  passkeyOnlyUpdateSessionId: string
): Promise<void> {
  await deleteUserVerification(server, passkeyOnlyUpdateSessionId, "passkey_only_update")
}
