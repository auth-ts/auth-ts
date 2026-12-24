import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import type { Check } from "./database_adapter"
import { ItemNotFoundError, LastSigninMethodError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionPasskeyDeletion
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCheck, createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createUserActionsDeletionStep,
  createUserVerificationInsertStep,
  createVerificationDeletionStep,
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
    createUserVerificationInsertStep({
      id: passkeyDeletionSession.id,
      action: "passkey_deletion",
      authSessionId,
      secretHash: passkeyDeletionSession.secretHash,
      target: { table: "passkey", id: passkeyId },
      createdAt: now
    }),
    createIdentityVerificationSessionInsertStep(server, identityVerificationSession)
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
  const record = await server.database.findOne("verification", {
    where: {
      id: passkeyDeletionSessionId,
      action: "passkey_deletion",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["sessionId", "secretHash", "targetId", "identityVerified", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const passkeyDeletionSession: PasskeyDeletionSession = {
    id: passkeyDeletionSessionId,
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    passkeyId: record.targetId!,
    identityVerified: record.identityVerified,
    createdAt: fromUnixSeconds(record.createdAt)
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
  const passkeyDeletionSessionToken = getServerCookie(
    server,
    passkeyDeletionSessionTokenCookieName,
    request
  )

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
  const session = {
    id: passkeyDeletionSessionId,
    action: "passkey_deletion",
    userId,
    targetId: passkeyId
  }

  const sessionExists: Check = { exists: "verification", where: session }
  const otherSigninMethod = createOtherSigninMethodCheck(server, userId, { passkeyId })

  const [, , passkey, count] = await server.database.transaction([
    createSigninMethodLockStep(userId),
    // Before the record is deleted, while this still shows whether it will be.
    createUserActionsDeletionStep(userId, passkeyDeletionSessionId, [
      { exists: "passkey", where: { id: passkeyId, userId } },
      sessionExists,
      otherSigninMethod
    ]),
    {
      findOne: "passkey",
      where: { id: passkeyId, userId },
      when: [sessionExists],
      select: ["name"]
    },
    {
      delete: "passkey",
      where: { id: passkeyId, userId },
      when: [sessionExists, otherSigninMethod],
      result: "count"
    },
    createVerificationDeletionStep(session)
  ])

  if (passkey === null) {
    throw new ItemNotFoundError()
  }

  if (count < 1) {
    throw new LastSigninMethodError()
  }

  return passkey.name
}

export async function deletePasskeyDeletionSession(
  server: Server,
  passkeyDeletionSessionId: string
): Promise<void> {
  await deleteUserVerification(server, passkeyDeletionSessionId, "passkey_deletion")
}
