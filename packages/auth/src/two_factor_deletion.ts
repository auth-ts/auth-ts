import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"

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
import {
  createUserVerificationInsertStatement,
  createVerificationDeletionStatement,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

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
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionTwoFactorDeletion,
      twoFactorDeletionSessionId,
      now
    )

  await insertUserVerification(server, [
    createUserVerificationInsertStatement({
      id: twoFactorDeletionSessionId,
      action: "two_factor_deletion",
      authSessionId,
      secretHash: hashSessionSecret(twoFactorDeletionSessionSecret),
      createdAt: now
    }),
    createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)
  ])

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
    "SELECT session_id, secret_hash, identity_verified, created_at FROM verification WHERE id = ? AND action = 'two_factor_deletion' AND expires_at > ?",
    [twoFactorDeletionSessionId, toUnixSeconds(new Date())]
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
  await deleteUserVerification(server, twoFactorDeletionSessionId, "two_factor_deletion")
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
      statement: `UPDATE user SET two_factor_method = NULL, updated_at = ? WHERE id = ? AND two_factor_method IS NOT NULL
AND EXISTS (SELECT 1 FROM verification WHERE id = ? AND action = 'two_factor_deletion' AND identity_verified = 1)
RETURNING id`,
      params: [toUnixSeconds(new Date()), userId, twoFactorDeletionSessionId]
    },
    ...createTwoFactorCleanupStatements(server, userId, deletedCondition, [userId]),
    createVerificationDeletionStatement(
      "verification.id = ? AND verification.action = 'two_factor_deletion' AND verification.identity_verified = 1",
      [twoFactorDeletionSessionId]
    )
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}
