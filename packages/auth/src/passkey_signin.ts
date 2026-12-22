import { type AuthSession, generateAuthSession } from "./auth_session"
import type { Rows } from "@pilcrowjs/db-query"
import { isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateItemId } from "./random"
import type { Server, SharedServer } from "./server"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createVerificationExpiration, deleteVerification } from "./verification"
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
      "INSERT INTO verification (id, action, passkey_verification_challenge, created_at, expires_at) VALUES (?, 'passkey_signin', ?, ?, ?)",
      [
        passkeySigninAttempt.id,
        passkeySigninAttempt.challenge,
        toUnixSeconds(passkeySigninAttempt.createdAt),
        toUnixSeconds(createVerificationExpiration(passkeySigninAttempt.createdAt))
      ]
    )
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  return passkeySigninAttempt
}

export async function getPasskeySigninAttempt(
  server: Server,
  passkeySigninAttemptId: string
): Promise<PasskeySigninAttempt> {
  const row = await server.database.queryOne(
    "SELECT passkey_verification_challenge, created_at FROM verification WHERE id = ? AND action = 'passkey_signin' AND expires_at > ?",
    [passkeySigninAttemptId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const passkeySigninAttempt: PasskeySigninAttempt = {
    id: passkeySigninAttemptId,
    challenge: row.bytes(0),
    createdAt: fromUnixSeconds(row.number(1))
  }

  return passkeySigninAttempt
}

export async function deletePasskeySigninAttempt(
  server: Server,
  passkeySigninAttemptId: string
): Promise<void> {
  await deleteVerification(server, passkeySigninAttemptId, ["passkey_signin"])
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
        statement: `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, user_agent${server.clientIPCountryHeader ? ", ip_country" : ""})
SELECT ?, ?, ?, ?, ?, ?, ?, ?${server.clientIPCountryHeader ? ", ?" : ""} FROM verification WHERE id = ? AND action = 'passkey_signin'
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
          authSession.userAgent,
          ...(server.clientIPCountryHeader ? [authSession.ipCountry] : []),
          passkeySigninAttemptId,
          passkeyId
        ]
      },
      {
        statement: "DELETE FROM verification WHERE id = ? AND action = 'passkey_signin'",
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
