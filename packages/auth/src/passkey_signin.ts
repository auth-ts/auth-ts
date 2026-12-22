import { type AuthSession, generateAuthSession } from "./auth_session"
import type { Rows } from "@pilcrowjs/db-query"
import { isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateItemId } from "./random"
import type { Server, SharedServer } from "./server"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generateChallenge } from "./webauthn/parse"

export interface PasskeySigninAttempt {
  id: string
  challenge: Uint8Array
  createdAt: Date
}

export async function createPasskeySigninAttempt(
  server: SharedServer
): Promise<PasskeySigninAttempt> {
  const now = getCurrentTimeSecondPrecision()

  const passkeySigninAttempt: PasskeySigninAttempt = {
    id: generateItemId(),
    challenge: generateChallenge(),
    createdAt: now
  }

  try {
    await server.database.execute(
      "INSERT INTO passkey_signin_attempt (id, challenge, created_at) VALUES (?, ?, ?)",
      [
        passkeySigninAttempt.id,
        passkeySigninAttempt.challenge,
        toUnixSeconds(passkeySigninAttempt.createdAt)
      ]
    )
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into passkey_signin_attempt table: ${String(error)}`)
  }

  return passkeySigninAttempt
}

export async function getPasskeySigninAttempt(
  server: Server,
  passkeySigninAttemptId: string
): Promise<PasskeySigninAttempt> {
  const row = await server.database.queryOne(
    "SELECT challenge, created_at FROM passkey_signin_attempt WHERE id = ?",
    [passkeySigninAttemptId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const passkeySigninAttempt: PasskeySigninAttempt = {
    id: passkeySigninAttemptId,
    challenge: row.bytes(0),
    createdAt: fromUnixSeconds(row.number(1))
  }

  if (Date.now() - passkeySigninAttempt.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return passkeySigninAttempt
}

export async function deletePasskeySigninAttempt(
  server: Server,
  passkeySigninAttemptId: string
): Promise<void> {
  const result = await server.database.query(
    "DELETE FROM passkey_signin_attempt WHERE id = ? RETURNING id",
    [passkeySigninAttemptId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completePasskeySignin(
  server: Server,
  passkeySigninAttemptId: string,
  userId: string,
  passkeyId: string
): Promise<{ authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const { authSession, authSessionSecret } = generateAuthSession(server, userId, now)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `INSERT INTO auth_session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, ip_country, user_agent)
SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? FROM passkey_signin_attempt WHERE id = ?
AND EXISTS (SELECT 1 FROM passkey WHERE passkey.id = ?)
RETURNING id`,
        params: [
          authSession.id,
          authSession.userId,
          authSession.secretHash,
          toUnixSeconds(authSession.createdAt),
          toUnixSeconds(authSession.updatedAt),
          toUnixSeconds(authSession.expiresAt),
          authSession.ipAddress,
          authSession.ipCountry,
          authSession.userAgent,
          passkeySigninAttemptId,
          passkeyId
        ]
      },
      {
        statement: "DELETE FROM passkey_signin_attempt WHERE id = ?",
        params: [passkeySigninAttemptId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete passkey signin: ${String(error)}`)
  }

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }

  return { authSession, authSessionSecret }
}
