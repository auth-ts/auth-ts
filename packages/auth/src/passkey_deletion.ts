import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemNotFoundError, LastSigninMethodError } from "./errors"
import type { IdentityVerificationSession } from "./identity_verification"
import { identityVerificationSessionVerifyingActionPasskeyDeletion } from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCondition, createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generateChallenge } from "./webauthn/parse"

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

  const identityVerificationSessionSecret = generateSessionSecret()

  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionPasskeyDeletion,
    verifyingActionId: passkeyDeletionSession.id,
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
          "INSERT INTO passkey_deletion_session (id, auth_session_id, secret_hash, passkey_id, created_at) VALUES (?, ?, ?, ?, ?)",
        params: [
          passkeyDeletionSession.id,
          passkeyDeletionSession.authSessionId,
          passkeyDeletionSession.secretHash,
          passkeyDeletionSession.passkeyId,
          toUnixSeconds(passkeyDeletionSession.createdAt)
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

    throw new Error(`failed to create passkey deletion session: ${String(error)}`)
  }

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
    "SELECT auth_session_id, secret_hash, passkey_id, identity_verified, created_at FROM passkey_deletion_session WHERE id = ?",
    [passkeyDeletionSessionId]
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

  if (Date.now() - passkeyDeletionSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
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
    {
      statement: `DELETE FROM passkey WHERE id = (SELECT passkey_id FROM passkey_deletion_session WHERE id = ?) AND ${condition} RETURNING name`,
      params: [passkeyDeletionSessionId, ...params]
    },
    {
      statement:
        "SELECT id FROM passkey WHERE id = (SELECT passkey_id FROM passkey_deletion_session WHERE id = ?)",
      params: [passkeyDeletionSessionId]
    },
    {
      statement: "DELETE FROM passkey_deletion_session WHERE id = ?",
      params: [passkeyDeletionSessionId]
    }
  ])

  const [row] = results[1] ?? []

  if (row === undefined) {
    if (results[2] !== undefined && results[2].count() > 0) {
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
  const results = await server.database.transaction([
    {
      statement:
        "DELETE FROM identity_verification_session WHERE verifying_action = 'passkey_deletion' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM passkey_deletion_session WHERE id = ?)",
      params: [passkeyDeletionSessionId, passkeyDeletionSessionId]
    },
    {
      statement: "DELETE FROM passkey_deletion_session WHERE id = ? RETURNING id",
      params: [passkeyDeletionSessionId]
    }
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}
