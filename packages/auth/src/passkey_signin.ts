import { type Session, createSessionInsertInput, generateSession } from "./session"
import { getPasskeySigninAttemptToken, sendCookies, setPasskeySigninAttemptToken } from "./cookies"
import { DatabaseConstraintError } from "./database_adapter"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { insertRecord } from "./ids"
import type { Server } from "./server"
import {
  createSessionToken,
  generateSessionSecret,
  hashSessionSecret,
  validateFlowSessionToken
} from "./session_token"
import { createSigninMethodLockStep } from "./signin_method"
import { createVerificationTimes, deleteVerification } from "./verification"
import { createSignCountCondition } from "./webauthn"
import { generateChallenge } from "./webauthn/parse"

export interface PasskeySigninAttempt {
  /** The `passkeySigninAttemptId` of the actions. */
  id: string
  challenge: Uint8Array
  createdAt: Date
}

export interface PasskeySigninAttemptResult extends PasskeySigninAttempt {
  /** The cookies to add to your response if you haven't set setCookie. Without them, the attempt can't be used. */
  headers: Headers
}

// Only the browser that started it can finish it, so its cookie is set too. Otherwise someone could
// start one, get it signed elsewhere, and use it to sign another browser in to their account.
export async function createPasskeySigninAttempt(server: Server): Promise<PasskeySigninAttempt> {
  const now = new Date()

  const secret = generateSessionSecret()
  const challenge = generateChallenge()
  let id

  try {
    id = await insertRecord(server, "verification", {
      values: {
        action: "passkey_signin",
        secretHash: hashSessionSecret(secret),
        passkeyVerificationChallenge: challenge,
        ...createVerificationTimes(now)
      }
    })
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  setPasskeySigninAttemptToken(server, id!, createSessionToken(id!, secret), now)

  return { id: id!, challenge, createdAt: now }
}

/** For a page of the app. An action sends its cookies by itself. */
export async function createRequestPasskeySigninAttempt(
  server: Server
): Promise<PasskeySigninAttemptResult> {
  const attempt = await createPasskeySigninAttempt(server)
  return { ...attempt, headers: await sendCookies(server, server.sessionCookies) }
}

async function getPasskeySigninAttempt(
  server: Server,
  id: string
): Promise<PasskeySigninAttempt & { secretHash: Uint8Array }> {
  const record = await server.database.findOne("verification", {
    where: {
      id,
      action: "passkey_signin",
      expiresAt: { gt: new Date() }
    },
    select: ["secretHash", "passkeyVerificationChallenge", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  return {
    id,
    secretHash: record.secretHash!,
    challenge: record.passkeyVerificationChallenge!,
    createdAt: record.createdAt
  }
}

// The ID isn't secret. The token in its cookie shows that this browser started it.
export async function validateRequestPasskeySigninAttempt(
  server: Server,
  passkeySigninAttemptId: string
): Promise<PasskeySigninAttempt> {
  const attempt = await validateFlowSessionToken(
    server,
    getPasskeySigninAttemptToken(server, passkeySigninAttemptId) ?? "",
    {
      getSession: getPasskeySigninAttempt,
      invalidTokenError: ItemNotFoundError,
      label: "passkey signin attempt"
    }
  )

  // Someone can edit their cookies, but a token is only for the attempt in the name of its cookie.
  if (attempt.id !== passkeySigninAttemptId) {
    throw new ItemNotFoundError()
  }

  return attempt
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
  passkeyId: string,
  signCount: number
): Promise<{ session: Session; sessionSecret: Uint8Array }> {
  const now = new Date()

  const { session, sessionSecret } = generateSession(server, userId, now)

  const attempt = { id: passkeySigninAttemptId, action: "passkey_signin" }
  const passkey = { id: passkeyId, userId, signCount: createSignCountCondition(signCount) }

  let id

  try {
    ;[, id] = await server.database.transaction([
      // Two requests can have the same counter, and only the first one can use it.
      createSigninMethodLockStep(userId),
      {
        insert: "session",
        ...createSessionInsertInput(server, session, [
          { exists: "verification", where: attempt },
          { exists: "passkey", where: passkey }
        ]),
        result: "id"
      },
      // The session was only added if the saved one is 0 too, so there is nothing to change.
      ...(signCount === 0
        ? []
        : [
            {
              update: "passkey",
              where: passkey,
              when: [{ exists: "verification", where: attempt }],
              set: { signCount }
            } as const
          ]),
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
