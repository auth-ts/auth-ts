import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"

import { ItemNotFoundError } from "./errors"

import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionTwoFactorDeletion
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createTwoFactorCleanupStatements } from "./two_factor"

export interface TwoFactorDeletionSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  createdAt: Date
}

export async function createTwoFactorDeletionSession(
  server: Server,
  authSessionId: string
): Promise<{
  twoFactorDeletionSessionId: string
  twoFactorDeletionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()
  const twoFactorDeletionSessionId = generateItemId()
  const twoFactorDeletionSessionSecret = generateSessionSecret()

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      authSessionId,
      identityVerificationSessionVerifyingActionTwoFactorDeletion,
      twoFactorDeletionSessionId,
      now
    )

  try {
    await server.database.transaction([
      {
        statement:
          "INSERT INTO two_factor_deletion_session (id, auth_session_id, secret_hash, created_at) VALUES (?, ?, ?, ?)",
        params: [
          twoFactorDeletionSessionId,
          authSessionId,
          hashSessionSecret(twoFactorDeletionSessionSecret),
          toUnixSeconds(now)
        ]
      },
      createIdentityVerificationSessionInsertStatement(identityVerificationSession)
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError()
    }

    throw new Error(`failed to create two factor deletion session: ${String(error)}`)
  }

  return {
    twoFactorDeletionSessionId,
    twoFactorDeletionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getTwoFactorDeletionSession(
  server: Server,
  twoFactorDeletionSessionId: string
): Promise<TwoFactorDeletionSession> {
  const row = await server.database.queryOne(
    "SELECT auth_session_id, secret_hash, identity_verified, created_at FROM two_factor_deletion_session WHERE id = ?",
    [twoFactorDeletionSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const twoFactorDeletionSession: TwoFactorDeletionSession = {
    id: twoFactorDeletionSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    identityVerified: Boolean(row.number(2)),
    createdAt: fromUnixSeconds(row.number(3))
  }

  if (Date.now() - twoFactorDeletionSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return twoFactorDeletionSession
}

export class InvalidTwoFactorDeletionSessionTokenError extends Error {
  constructor() {
    super("invalid two factor deletion session token")
  }
}

export async function validateTwoFactorDeletionSessionToken(
  server: Server,
  twoFactorDeletionSessionToken: string
): Promise<TwoFactorDeletionSession> {
  let twoFactorDeletionSessionId: string
  let twoFactorDeletionSessionSecret: Uint8Array

  try {
    ;({ sessionId: twoFactorDeletionSessionId, sessionSecret: twoFactorDeletionSessionSecret } =
      parseSessionToken(twoFactorDeletionSessionToken))
  } catch {
    throw new InvalidTwoFactorDeletionSessionTokenError()
  }

  let twoFactorDeletionSession: TwoFactorDeletionSession

  try {
    twoFactorDeletionSession = await getTwoFactorDeletionSession(server, twoFactorDeletionSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidTwoFactorDeletionSessionTokenError()
    }

    throw new Error(`failed to get two factor deletion session: ${String(error)}`)
  }

  if (
    !constantTimeCompare(
      hashSessionSecret(twoFactorDeletionSessionSecret),
      twoFactorDeletionSession.secretHash
    )
  ) {
    throw new InvalidTwoFactorDeletionSessionTokenError()
  }

  return twoFactorDeletionSession
}

export async function validateRequestTwoFactorDeletionSessionToken(
  server: Server,
  request: Request
): Promise<{
  twoFactorDeletionSession: TwoFactorDeletionSession
  twoFactorDeletionSessionToken: string
}> {
  const twoFactorDeletionSessionToken = getCookie(
    request,
    sessionTokenCookieNames.twoFactorDeletionSessionToken
  )

  // The table only exists with the option.
  if (twoFactorDeletionSessionToken === null || !server.twoFactor) {
    throw new InvalidTwoFactorDeletionSessionTokenError()
  }

  const twoFactorDeletionSession = await validateTwoFactorDeletionSessionToken(
    server,
    twoFactorDeletionSessionToken
  )

  return { twoFactorDeletionSession, twoFactorDeletionSessionToken }
}

export async function deleteTwoFactorDeletionSession(
  server: Server,
  twoFactorDeletionSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement:
        "DELETE FROM identity_verification_session WHERE verifying_action = 'two_factor_deletion' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM two_factor_deletion_session WHERE id = ?)",
      params: [twoFactorDeletionSessionId, twoFactorDeletionSessionId]
    },
    {
      statement: "DELETE FROM two_factor_deletion_session WHERE id = ? RETURNING id",
      params: [twoFactorDeletionSessionId]
    }
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeTwoFactorDeletion(
  server: Server,
  twoFactorDeletionSessionId: string,
  userId: string
): Promise<void> {
  const deletedCondition = "EXISTS (SELECT 1 FROM user WHERE id = ? AND two_factor_method IS NULL)"

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: `UPDATE user SET two_factor_method = NULL WHERE id = ? AND two_factor_method IS NOT NULL
AND EXISTS (SELECT 1 FROM two_factor_deletion_session WHERE id = ? AND identity_verified = 1)
RETURNING id`,
      params: [userId, twoFactorDeletionSessionId]
    },
    ...createTwoFactorCleanupStatements(server, userId, deletedCondition, [userId]),
    {
      statement: "DELETE FROM two_factor_deletion_session WHERE id = ? AND identity_verified = 1",
      params: [twoFactorDeletionSessionId]
    }
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}
