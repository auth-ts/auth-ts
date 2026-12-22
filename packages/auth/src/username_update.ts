import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError, LastSigninMethodError } from "./errors"
import type { IdentityVerificationSession } from "./identity_verification"
import { identityVerificationSessionVerifyingActionUsernameUpdate } from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCondition, createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generateChallenge } from "./webauthn/parse"

export interface UsernameUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  // Whether it was started to remove it instead.
  removal: boolean
  identityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  usernameUpdateSession: UsernameUpdateSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), usernameUpdateSession.secretHash)
}

export async function createUsernameUpdateSession(
  server: Server,
  authSessionId: string,
  removal: boolean
): Promise<{
  usernameUpdateSession: UsernameUpdateSession
  usernameUpdateSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const usernameUpdateSessionSecret = generateSessionSecret()

  const usernameUpdateSession: UsernameUpdateSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(usernameUpdateSessionSecret),
    removal,
    identityVerified: false,
    createdAt: now
  }

  const identityVerificationSessionSecret = generateSessionSecret()

  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionUsernameUpdate,
    verifyingActionId: usernameUpdateSession.id,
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
          "INSERT INTO username_update_session (id, auth_session_id, secret_hash, removal, created_at) VALUES (?, ?, ?, ?, ?)",
        params: [
          usernameUpdateSession.id,
          usernameUpdateSession.authSessionId,
          usernameUpdateSession.secretHash,
          usernameUpdateSession.removal ? 1 : 0,
          toUnixSeconds(usernameUpdateSession.createdAt)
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

    throw new Error(`failed to create username update session: ${String(error)}`)
  }

  return {
    usernameUpdateSession,
    usernameUpdateSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getUsernameUpdateSession(
  server: Server,
  usernameUpdateSessionId: string
): Promise<UsernameUpdateSession> {
  const row = await server.database.queryOne(
    "SELECT auth_session_id, secret_hash, removal, identity_verified, created_at FROM username_update_session WHERE id = ?",
    [usernameUpdateSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const usernameUpdateSession: UsernameUpdateSession = {
    id: usernameUpdateSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    removal: Boolean(row.number(2)),
    identityVerified: Boolean(row.number(3)),
    createdAt: fromUnixSeconds(row.number(4))
  }

  if (Date.now() - usernameUpdateSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return usernameUpdateSession
}

export class InvalidUsernameUpdateSessionTokenError extends Error {
  constructor() {
    super("invalid username update session token")
  }
}

export async function validateUsernameUpdateSessionToken(
  server: Server,
  usernameUpdateSessionToken: string
): Promise<UsernameUpdateSession> {
  let usernameUpdateSessionId: string
  let usernameUpdateSessionSecret: Uint8Array

  try {
    ;({ sessionId: usernameUpdateSessionId, sessionSecret: usernameUpdateSessionSecret } =
      parseSessionToken(usernameUpdateSessionToken))
  } catch {
    throw new InvalidUsernameUpdateSessionTokenError()
  }

  let usernameUpdateSession: UsernameUpdateSession

  try {
    usernameUpdateSession = await getUsernameUpdateSession(server, usernameUpdateSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidUsernameUpdateSessionTokenError()
    }

    throw new Error(`failed to get username update session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(usernameUpdateSession, usernameUpdateSessionSecret)) {
    throw new InvalidUsernameUpdateSessionTokenError()
  }

  return usernameUpdateSession
}

export const usernameUpdateSessionTokenCookieName: string =
  sessionTokenCookieNames.usernameUpdateSessionToken

export async function validateRequestUsernameUpdateSessionToken(
  server: Server,
  request: Request
): Promise<{
  usernameUpdateSession: UsernameUpdateSession
  usernameUpdateSessionToken: string
}> {
  const usernameUpdateSessionToken = getCookie(request, usernameUpdateSessionTokenCookieName)

  if (usernameUpdateSessionToken === null) {
    throw new InvalidUsernameUpdateSessionTokenError()
  }

  const usernameUpdateSession = await validateUsernameUpdateSessionToken(
    server,
    usernameUpdateSessionToken
  )

  return { usernameUpdateSession, usernameUpdateSessionToken }
}

export async function setUsernameUpdateSessionAsUserIdentityVerified(
  server: Server,
  usernameUpdateSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement:
        "UPDATE username_update_session SET identity_verified = 1 WHERE id = ? AND identity_verified = 0 RETURNING id",
      params: [usernameUpdateSessionId]
    },
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'username_update' AND verifying_action_id = ?",
            params: [usernameUpdateSessionId]
          }
        ]
      : [])
  ])

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeUsernameUpdate(
  server: Server,
  usernameUpdateSessionId: string,
  userId: string,
  newUsername: string
): Promise<void> {
  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE user SET username = ?, display_username = ? WHERE id = ?
AND EXISTS (SELECT 1 FROM username_update_session WHERE id = ? AND identity_verified = 1 AND removal = 0)
RETURNING id`,
        params: [newUsername.toLowerCase(), newUsername, userId, usernameUpdateSessionId]
      },
      {
        statement:
          "DELETE FROM username_update_session WHERE id = ? AND identity_verified = 1 AND removal = 0",
        params: [usernameUpdateSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete username update: ${String(error)}`)
  }

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeUsernameRemoval(
  server: Server,
  usernameUpdateSessionId: string,
  userId: string
): Promise<void> {
  const { condition, params } = createOtherSigninMethodCondition(server, userId, { username: true })

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: "SELECT id FROM user WHERE id = ? AND username IS NOT NULL",
      params: [userId]
    },
    {
      statement: `UPDATE user SET username = NULL, display_username = NULL WHERE id = ? AND username IS NOT NULL
AND EXISTS (SELECT 1 FROM username_update_session WHERE id = ? AND identity_verified = 1 AND removal = 1)
AND ${condition}
RETURNING id`,
      params: [userId, usernameUpdateSessionId, ...params]
    },
    {
      statement:
        "DELETE FROM username_update_session WHERE id = ? AND identity_verified = 1 AND removal = 1 RETURNING id",
      params: [usernameUpdateSessionId]
    }
  ])

  const [row] = results[1] ?? []
  const [updatedRow] = results[2] ?? []
  const [sessionRow] = results[3] ?? []

  if (row === undefined || sessionRow === undefined) {
    throw new ItemNotFoundError()
  }

  if (updatedRow === undefined) {
    throw new LastSigninMethodError()
  }
}

export async function deleteUsernameUpdateSession(
  server: Server,
  usernameUpdateSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement: "DELETE FROM username_update_session WHERE id = ? RETURNING id",
      params: [usernameUpdateSessionId]
    },
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'username_update' AND verifying_action_id = ?",
            params: [usernameUpdateSessionId]
          }
        ]
      : [])
  ])

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}
