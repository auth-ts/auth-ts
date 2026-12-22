import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError, LastSigninMethodError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionUsernameUpdate
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCondition, createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createUserUpdatedAtAssignment } from "./user_updated_at"
import {
  createUserIdentityVerifiedStatements,
  createUserVerificationInsertStatement,
  createVerificationDeletionStatement,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface UsernameUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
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
  authSessionId: string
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
    identityVerified: false,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionUsernameUpdate,
      usernameUpdateSession.id,
      now
    )

  await insertUserVerification(server, [
    createUserVerificationInsertStatement({
      id: usernameUpdateSession.id,
      action: "username_update",
      authSessionId,
      secretHash: usernameUpdateSession.secretHash,
      createdAt: now
    }),
    ...(server.identityVerification
      ? [createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)]
      : [])
  ])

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
    "SELECT session_id, secret_hash, identity_verified, created_at FROM verification WHERE id = ? AND action = 'username_update' AND expires_at > ?",
    [usernameUpdateSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const usernameUpdateSession: UsernameUpdateSession = {
    id: usernameUpdateSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    identityVerified: Boolean(row.number(2)),
    createdAt: fromUnixSeconds(row.number(3))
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
  const results = await server.database.transaction(
    createUserIdentityVerifiedStatements(server, usernameUpdateSessionId, "username_update")
  )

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
  const updatedAt = createUserUpdatedAtAssignment(new Date(), {
    condition: "username = ? AND display_username = ?",
    params: [newUsername.toLowerCase(), newUsername]
  })

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE user SET username = ?, display_username = ?, ${updatedAt.assignment}
WHERE id = ?
AND EXISTS (SELECT 1 FROM verification WHERE id = ? AND action = 'username_update' AND identity_verified = 1)
RETURNING id`,
        params: [
          newUsername.toLowerCase(),
          newUsername,
          ...updatedAt.params,
          userId,
          usernameUpdateSessionId
        ]
      },
      createVerificationDeletionStatement(
        "verification.id = ? AND verification.action = 'username_update' AND verification.identity_verified = 1",
        [usernameUpdateSessionId]
      )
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
  const updatedAt = createUserUpdatedAtAssignment(new Date())

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: "SELECT id FROM user WHERE id = ? AND username IS NOT NULL",
      params: [userId]
    },
    {
      statement: `UPDATE user SET username = NULL, display_username = NULL, ${updatedAt.assignment} WHERE id = ? AND username IS NOT NULL
AND EXISTS (SELECT 1 FROM verification WHERE id = ? AND action = 'username_update' AND identity_verified = 1)
AND ${condition}
RETURNING id`,
      params: [...updatedAt.params, userId, usernameUpdateSessionId, ...params]
    },
    createVerificationDeletionStatement(
      "verification.id = ? AND verification.action = 'username_update' AND verification.identity_verified = 1",
      [usernameUpdateSessionId],
      "RETURNING id"
    )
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
  await deleteUserVerification(server, usernameUpdateSessionId, "username_update")
}
