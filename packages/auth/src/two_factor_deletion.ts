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
import {
  createTwoFactorChangeDeletionStatement,
  createTwoFactorCleanupStatements
} from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"
import {
  createUserVerificationInsertStatement,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface TwoFactorDeletionSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  // What it removes. The other methods stay.
  twoFactorMethod: TwoFactorMethod
  // Removing it turns off two-step verification.
  lastTwoFactorMethod: boolean
  createdAt: Date
}

export async function createTwoFactorDeletionSession(
  server: Server,
  authSessionId: string,
  userId: string,
  twoFactorMethod: TwoFactorMethod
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

  // The method can be removed after it was read. Confirming a removal without a method would still end
  // every other pending change.
  await insertUserVerification(
    server,
    [
      createUserVerificationInsertStatement({
        id: twoFactorDeletionSessionId,
        action: "two_factor_deletion",
        authSessionId,
        secretHash: hashSessionSecret(twoFactorDeletionSessionSecret),
        identifier: twoFactorMethod,
        condition: {
          condition:
            "EXISTS (SELECT 1 FROM two_factor WHERE two_factor.user_id = session.user_id AND two_factor.method = ?)",
          params: [twoFactorMethod]
        },
        createdAt: now
      }),
      createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)
    ],
    createSigninMethodLockStatement(userId)
  )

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
    `SELECT session_id, secret_hash, identity_verified, identifier,
CASE WHEN EXISTS (SELECT 1 FROM two_factor WHERE two_factor.user_id = verification.user_id AND two_factor.method <> verification.identifier) THEN 0 ELSE 1 END AS last_two_factor_method,
created_at FROM verification WHERE id = ? AND action = 'two_factor_deletion' AND expires_at > ?`,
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
    twoFactorMethod: row.string(3) as TwoFactorMethod,
    lastTwoFactorMethod: Boolean(row.number(4)),
    createdAt: fromUnixSeconds(row.number(5))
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

// Returns whether another method is left, so two-step verification stays on.
export async function completeTwoFactorDeletion(
  server: Server,
  twoFactorDeletionSessionId: string,
  userId: string,
  twoFactorMethod: TwoFactorMethod
): Promise<{ twoFactorEnabled: boolean }> {
  const verifiedCondition =
    "EXISTS (SELECT 1 FROM verification WHERE id = ? AND action = 'two_factor_deletion' AND identifier = ? AND identity_verified = 1)"

  const verifiedParams = [twoFactorDeletionSessionId, twoFactorMethod]

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: `DELETE FROM two_factor WHERE user_id = ? AND method = ? AND ${verifiedCondition} RETURNING id`,
      params: [userId, twoFactorMethod, ...verifiedParams]
    },
    {
      statement: `UPDATE user SET two_factor_enabled = 0, updated_at = ? WHERE id = ? AND two_factor_enabled = 1
AND NOT EXISTS (SELECT 1 FROM two_factor WHERE user_id = ?) AND ${verifiedCondition}
RETURNING id`,
      params: [toUnixSeconds(new Date()), userId, userId, ...verifiedParams]
    },
    ...createTwoFactorCleanupStatements(
      server,
      userId,
      `EXISTS (SELECT 1 FROM user WHERE id = ? AND two_factor_enabled = 0) AND ${verifiedCondition}`,
      [userId, ...verifiedParams]
    ),
    createTwoFactorChangeDeletionStatement(userId, verifiedCondition, verifiedParams)
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }

  return { twoFactorEnabled: results[2] === undefined || results[2].count() < 1 }
}
