import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { ItemNotFoundError, LastSigninMethodError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionPasskeyDeletion
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCondition, createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createUserActionsDeletionStatement,
  createUserVerificationInsertStatement,
  createVerificationDeletionStatement,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface PasskeyDeletionSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  passkeyId: string
  identityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  passkeyDeletionSession: PasskeyDeletionSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), passkeyDeletionSession.secretHash)
}

export async function createPasskeyDeletionSession(
  server: Server,
  authSessionId: string,
  passkeyId: string
): Promise<{
  passkeyDeletionSession: PasskeyDeletionSession
  passkeyDeletionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const passkeyDeletionSessionSecret = generateSessionSecret()

  const passkeyDeletionSession: PasskeyDeletionSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(passkeyDeletionSessionSecret),
    passkeyId,
    identityVerified: false,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionPasskeyDeletion,
      passkeyDeletionSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStatement({
      id: passkeyDeletionSession.id,
      action: "passkey_deletion",
      authSessionId,
      secretHash: passkeyDeletionSession.secretHash,
      target: { table: "passkey", id: passkeyId },
      createdAt: now
    }),
    createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)
  ])

  return {
    passkeyDeletionSession,
    passkeyDeletionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getPasskeyDeletionSession(
  server: Server,
  passkeyDeletionSessionId: string
): Promise<PasskeyDeletionSession> {
  const row = await server.database.queryOne(
    "SELECT session_id, secret_hash, target_id, identity_verified, created_at FROM verification WHERE id = ? AND action = 'passkey_deletion' AND expires_at > ?",
    [passkeyDeletionSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const passkeyDeletionSession: PasskeyDeletionSession = {
    id: passkeyDeletionSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    passkeyId: row.string(2),
    identityVerified: Boolean(row.number(3)),
    createdAt: fromUnixSeconds(row.number(4))
  }

  return passkeyDeletionSession
}

export class InvalidPasskeyDeletionSessionTokenError extends Error {
  constructor() {
    super("invalid passkey deletion session token")
  }
}

export async function validatePasskeyDeletionSessionToken(
  server: Server,
  passkeyDeletionSessionToken: string
): Promise<PasskeyDeletionSession> {
  let passkeyDeletionSessionId: string
  let passkeyDeletionSessionSecret: Uint8Array

  try {
    ;({ sessionId: passkeyDeletionSessionId, sessionSecret: passkeyDeletionSessionSecret } =
      parseSessionToken(passkeyDeletionSessionToken))
  } catch {
    throw new InvalidPasskeyDeletionSessionTokenError()
  }

  let passkeyDeletionSession: PasskeyDeletionSession

  try {
    passkeyDeletionSession = await getPasskeyDeletionSession(server, passkeyDeletionSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPasskeyDeletionSessionTokenError()
    }

    throw new Error(`failed to get passkey deletion session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(passkeyDeletionSession, passkeyDeletionSessionSecret)) {
    throw new InvalidPasskeyDeletionSessionTokenError()
  }

  return passkeyDeletionSession
}

export const passkeyDeletionSessionTokenCookieName: string =
  sessionTokenCookieNames.passkeyDeletionSessionToken

export async function validateRequestPasskeyDeletionSessionToken(
  server: Server,
  request: Request
): Promise<{
  passkeyDeletionSession: PasskeyDeletionSession
  passkeyDeletionSessionToken: string
}> {
  const passkeyDeletionSessionToken = getCookie(request, passkeyDeletionSessionTokenCookieName)

  if (passkeyDeletionSessionToken === null) {
    throw new InvalidPasskeyDeletionSessionTokenError()
  }

  const passkeyDeletionSession = await validatePasskeyDeletionSessionToken(
    server,
    passkeyDeletionSessionToken
  )

  return { passkeyDeletionSession, passkeyDeletionSessionToken }
}

export async function completePasskeyDeletion(
  server: Server,
  passkeyDeletionSessionId: string,
  userId: string,
  passkeyId: string
): Promise<string> {
  const { condition, params } = createOtherSigninMethodCondition(server, userId, { passkeyId })

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    // Before the row is deleted, while this still shows whether it will be.
    createUserActionsDeletionStatement(
      userId,
      passkeyDeletionSessionId,
      `EXISTS (SELECT 1 FROM passkey WHERE id = (SELECT target_id FROM verification WHERE id = ? AND action = 'passkey_deletion')) AND ${condition}`,
      [passkeyDeletionSessionId, ...params]
    ),
    {
      statement: `DELETE FROM passkey WHERE id = (SELECT target_id FROM verification WHERE id = ? AND action = 'passkey_deletion') AND ${condition} RETURNING name`,
      params: [passkeyDeletionSessionId, ...params]
    },
    {
      statement:
        "SELECT id FROM passkey WHERE id = (SELECT target_id FROM verification WHERE id = ? AND action = 'passkey_deletion')",
      params: [passkeyDeletionSessionId]
    },
    createVerificationDeletionStatement(
      "verification.id = ? AND verification.action = 'passkey_deletion'",
      [passkeyDeletionSessionId]
    )
  ])

  const [row] = results[2] ?? []

  if (row === undefined) {
    if (results[3] !== undefined && results[3].count() > 0) {
      throw new LastSigninMethodError()
    }

    throw new ItemNotFoundError()
  }

  return row.string(0)
}

export async function deletePasskeyDeletionSession(
  server: Server,
  passkeyDeletionSessionId: string
): Promise<void> {
  await deleteUserVerification(server, passkeyDeletionSessionId, "passkey_deletion")
}
