import { type Session, createSessionInsertInput, generateSession } from "./session"
import { constantTimeCompare } from "./crypto"
import { DatabaseConstraintError } from "./database_adapter"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { insertRecord } from "./ids"
import type { Server, SharedServer } from "./server"
import { createSessionToken, parseSessionToken } from "./session_token"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createVerificationExpiration, deleteVerification } from "./verification"
import { generateChallenge } from "./webauthn/parse"

export interface PasskeySigninAttempt {
  /** The `passkeySigninAttemptId` of the actions. It also has a secret, unlike other IDs. */
  id: string
  challenge: Uint8Array
  createdAt: Date
}

export async function createPasskeySigninAttempt(
  server: SharedServer
): Promise<PasskeySigninAttempt> {
  const now = getCurrentTimeSecondPrecision()

  const challenge = generateChallenge()
  let id

  try {
    id = await insertRecord(server, "verification", {
      values: {
        action: "passkey_signin",
        passkeyVerificationChallenge: challenge,
        createdAt: toUnixSeconds(now),
        expiresAt: toUnixSeconds(createVerificationExpiration(now))
      }
    })
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  return { id: id!, challenge, createdAt: now }
}

// Someone could guess the ID of another visitor's attempt, such as the next integer, so the browser gets
// one that also has the challenge.
export function createPasskeySigninAttemptToken({ id, challenge }: PasskeySigninAttempt): string {
  return createSessionToken(id, challenge)
}

export async function getPasskeySigninAttempt(
  server: Server,
  token: string
): Promise<PasskeySigninAttempt> {
  let id
  let secret

  try {
    ;({ sessionId: id, sessionSecret: secret } = parseSessionToken(token))
  } catch {
    throw new ItemNotFoundError()
  }

  const record = await server.database.findOne("verification", {
    where: {
      id,
      action: "passkey_signin",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["passkeyVerificationChallenge", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const challenge = record.passkeyVerificationChallenge!

  if (!constantTimeCompare(challenge, secret)) {
    throw new ItemNotFoundError()
  }

  return { id, challenge, createdAt: fromUnixSeconds(record.createdAt) }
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
): Promise<{ session: Session; sessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const { session, sessionSecret } = generateSession(server, userId, now)

  const attempt = { id: passkeySigninAttemptId, action: "passkey_signin" }

  let id

  try {
    ;[id] = await server.database.transaction([
      {
        insert: "session",
        ...createSessionInsertInput(server, session, [
          { exists: "verification", where: attempt },
          { exists: "passkey", where: { id: passkeyId, userId } }
        ]),
        result: "id"
      },
      { delete: "verification", where: attempt }
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete passkey signin: ${String(error)}`)
  }

  if (id === null) {
    throw new ItemNotFoundError()
  }

  return { session: { ...session, id, userId }, sessionSecret }
}
