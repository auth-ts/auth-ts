import { type AuthSession, createAuthSessionInsertInput, generateAuthSession } from "./auth_session"
import { DatabaseConstraintError } from "./database_adapter"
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
    await server.database.insert("verification", {
      values: {
        id: passkeySigninAttempt.id,
        action: "passkey_signin",
        passkeyVerificationChallenge: passkeySigninAttempt.challenge,
        createdAt: toUnixSeconds(passkeySigninAttempt.createdAt),
        expiresAt: toUnixSeconds(createVerificationExpiration(passkeySigninAttempt.createdAt))
      }
    })
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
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
  const record = await server.database.findOne("verification", {
    where: {
      id: passkeySigninAttemptId,
      action: "passkey_signin",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["passkeyVerificationChallenge", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const passkeySigninAttempt: PasskeySigninAttempt = {
    id: passkeySigninAttemptId,
    challenge: record.passkeyVerificationChallenge!,
    createdAt: fromUnixSeconds(record.createdAt)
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

  const attempt = { id: passkeySigninAttemptId, action: "passkey_signin" }

  let count

  try {
    ;[count] = await server.database.transaction([
      {
        insert: "session",
        ...createAuthSessionInsertInput(server, authSession, [
          { exists: "verification", where: attempt },
          { exists: "passkey", where: { id: passkeyId, userId } }
        ]),
        result: "count"
      },
      { delete: "verification", where: attempt }
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete passkey signin: ${String(error)}`)
  }

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return { authSession, authSessionSecret }
}
