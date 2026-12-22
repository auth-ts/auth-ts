import { sessionTokenCookieNames } from "./action_definitions"
import { getAuthSessionTables } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { type DatabaseStatement, isConstraintError } from "./database"
import { ItemNotFoundError } from "./errors"
import type { IdentityVerificationSession } from "./identity_verification"
import { identityVerificationSessionVerifyingActionPasskeyOnlyUpdate } from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generateChallenge } from "./webauthn/parse"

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

  const identityVerificationSessionSecret = generateSessionSecret()

  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionPasskeyOnlyUpdate,
    verifyingActionId: passkeyOnlyUpdateSession.id,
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
          "INSERT INTO passkey_only_update_session (id, auth_session_id, secret_hash, passkey_only, created_at) VALUES (?, ?, ?, ?, ?)",
        params: [
          passkeyOnlyUpdateSession.id,
          passkeyOnlyUpdateSession.authSessionId,
          passkeyOnlyUpdateSession.secretHash,
          passkeyOnlyUpdateSession.passkeyOnly ? 1 : 0,
          toUnixSeconds(passkeyOnlyUpdateSession.createdAt)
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

    throw new Error(`failed to create passkey only update session: ${String(error)}`)
  }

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
    "SELECT auth_session_id, secret_hash, passkey_only, identity_verified, created_at FROM passkey_only_update_session WHERE id = ?",
    [passkeyOnlyUpdateSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession = {
    id: passkeyOnlyUpdateSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    passkeyOnly: Boolean(row.number(2)),
    identityVerified: Boolean(row.number(3)),
    createdAt: fromUnixSeconds(row.number(4))
  }

  if (Date.now() - passkeyOnlyUpdateSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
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

  const results = await server.database.transaction([
    {
      statement: `UPDATE user SET passkey_only = ? WHERE id = ? AND passkey_only <> ?
AND EXISTS (SELECT 1 FROM passkey_only_update_session WHERE id = ? AND identity_verified = 1 AND passkey_only = ?)${
        passkeyOnly
          ? `
AND EXISTS (SELECT 1 FROM passkey WHERE user_id = ?)
AND EXISTS (SELECT 1 FROM recovery_code WHERE user_id = ?)`
          : ""
      }
RETURNING id`,
      params: [
        value,
        userId,
        value,
        passkeyOnlyUpdateSessionId,
        value,
        ...(passkeyOnly ? [userId, userId] : [])
      ]
    },
    ...(passkeyOnly
      ? createPasskeyOnlyCleanupStatements(
          server,
          passkeyOnlyUpdateSessionId,
          authSessionId,
          userId
        )
      : [
          {
            statement:
              "DELETE FROM account_recovery_session WHERE user_id = ? AND EXISTS (SELECT 1 FROM user WHERE id = ? AND passkey_only = 0)",
            params: [userId, userId]
          }
        ]),
    {
      statement: "DELETE FROM passkey_only_update_session WHERE id = ?",
      params: [passkeyOnlyUpdateSessionId]
    }
  ])

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

// Ends everything that another sign-in method may have started, except the current auth session.
function createPasskeyOnlyCleanupStatements(
  server: Server,
  passkeyOnlyUpdateSessionId: string,
  authSessionId: string,
  userId: string
): DatabaseStatement[] {
  const { password, signinCode } = server.authMethods

  const turnedOnCondition = `EXISTS (SELECT 1 FROM user
INNER JOIN passkey_only_update_session ON passkey_only_update_session.id = ?
WHERE user.id = ?
AND user.passkey_only = 1
AND passkey_only_update_session.identity_verified = 1
AND passkey_only_update_session.passkey_only = 1)`

  const authSessionTables = [...getAuthSessionTables(server), "account_deletion_session"].filter(
    (table) => table !== "passkey_only_update_session"
  )

  const userTables = [
    ...(signinCode && server.emailAddress ? ["email_code_signin_session"] : []),
    ...(signinCode && server.phoneNumber ? ["phone_code_signin_session"] : []),
    ...(password ? ["password_reset_session"] : []),
    "account_recovery_session"
  ]

  return [
    ...authSessionTables.map((table) => ({
      statement: `DELETE FROM ${table} WHERE auth_session_id IN (SELECT id FROM auth_session WHERE user_id = ?) AND ${turnedOnCondition}`,
      params: [userId, passkeyOnlyUpdateSessionId, userId]
    })),
    ...userTables.map((table) => ({
      statement: `DELETE FROM ${table} WHERE user_id = ? AND ${turnedOnCondition}`,
      params: [userId, passkeyOnlyUpdateSessionId, userId]
    })),
    {
      statement: `DELETE FROM passkey_only_update_session WHERE auth_session_id IN (SELECT id FROM auth_session WHERE user_id = ?) AND id <> ? AND ${turnedOnCondition}`,
      params: [userId, passkeyOnlyUpdateSessionId, passkeyOnlyUpdateSessionId, userId]
    },
    {
      statement: `DELETE FROM auth_session WHERE user_id = ? AND id <> ? AND ${turnedOnCondition}`,
      params: [userId, authSessionId, passkeyOnlyUpdateSessionId, userId]
    }
  ]
}

export async function deletePasskeyOnlyUpdateSession(
  server: Server,
  passkeyOnlyUpdateSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement:
        "DELETE FROM identity_verification_session WHERE verifying_action = 'passkey_only_update' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM passkey_only_update_session WHERE id = ?)",
      params: [passkeyOnlyUpdateSessionId, passkeyOnlyUpdateSessionId]
    },
    {
      statement: "DELETE FROM passkey_only_update_session WHERE id = ? RETURNING id",
      params: [passkeyOnlyUpdateSessionId]
    }
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}
