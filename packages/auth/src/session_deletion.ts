import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import type { Check } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionSessionDeletion
} from "./identity_verification"
import { generateItemId } from "./random"
import { getRequestRememberedDeviceId } from "./remembered_device"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session_token"
import { createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createUserVerificationInsertStep,
  createVerificationDeletionStep,
  deleteUserVerification,
  getUserActions,
  insertUserVerification,
  setUserIdentityVerified
} from "./verification"

export interface SessionDeletionSession {
  id: string
  sessionId: string
  secretHash: Uint8Array
  // Null for all other devices, and only then.
  targetSessionId: string | null
  allOtherDevices: boolean
  identityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  sessionDeletionSession: SessionDeletionSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), sessionDeletionSession.secretHash)
}

export async function createSessionDeletionSession(
  server: Server,
  sessionId: string,
  targetSessionId: string | null
): Promise<{
  sessionDeletionSession: SessionDeletionSession
  sessionDeletionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const sessionDeletionSessionSecret = generateSessionSecret()

  const sessionDeletionSession: SessionDeletionSession = {
    id: generateItemId(),
    sessionId,
    secretHash: hashSessionSecret(sessionDeletionSessionSecret),
    targetSessionId,
    allOtherDevices: targetSessionId === null,
    identityVerified: false,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      sessionId,
      identityVerificationSessionVerifyingActionSessionDeletion,
      sessionDeletionSession.id,
      now
    )

  await insertUserVerification(server, sessionId, [
    createUserVerificationInsertStep({
      id: sessionDeletionSession.id,
      action: targetSessionId === null ? "other_sessions_deletion" : "session_deletion",
      sessionId,
      secretHash: sessionDeletionSession.secretHash,
      target: targetSessionId === null ? null : { table: "session", id: targetSessionId },
      createdAt: now
    }),
    ...(server.identityVerification
      ? [createIdentityVerificationSessionInsertStep(server, identityVerificationSession)]
      : [])
  ])

  return {
    sessionDeletionSession,
    sessionDeletionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getSessionDeletionSession(
  server: Server,
  sessionDeletionSessionId: string
): Promise<SessionDeletionSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: sessionDeletionSessionId,
      action: { in: getUserActions("session_deletion") },
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["sessionId", "secretHash", "targetId", "action", "identityVerified", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const sessionDeletionSession: SessionDeletionSession = {
    id: sessionDeletionSessionId,
    sessionId: record.sessionId!,
    secretHash: record.secretHash!,
    targetSessionId: record.targetId,
    allOtherDevices: record.action === "other_sessions_deletion",
    identityVerified: record.identityVerified,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return sessionDeletionSession
}

export class InvalidSessionDeletionSessionTokenError extends Error {
  constructor() {
    super("invalid session deletion session token")
  }
}

export async function validateSessionDeletionSessionToken(
  server: Server,
  sessionDeletionSessionToken: string
): Promise<SessionDeletionSession> {
  let sessionDeletionSessionId: string
  let sessionDeletionSessionSecret: Uint8Array

  try {
    ;({ sessionId: sessionDeletionSessionId, sessionSecret: sessionDeletionSessionSecret } =
      parseSessionToken(sessionDeletionSessionToken))
  } catch {
    throw new InvalidSessionDeletionSessionTokenError()
  }

  let sessionDeletionSession: SessionDeletionSession

  try {
    sessionDeletionSession = await getSessionDeletionSession(server, sessionDeletionSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidSessionDeletionSessionTokenError()
    }

    throw new Error(`failed to get session deletion session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(sessionDeletionSession, sessionDeletionSessionSecret)) {
    throw new InvalidSessionDeletionSessionTokenError()
  }

  return sessionDeletionSession
}

export const sessionDeletionSessionTokenCookieName: string =
  sessionTokenCookieNames.sessionDeletionSessionToken

export async function validateRequestSessionDeletionSessionToken(
  server: Server,
  request: Request
): Promise<{
  sessionDeletionSession: SessionDeletionSession
  sessionDeletionSessionToken: string
}> {
  const sessionDeletionSessionToken = getServerCookie(
    server,
    sessionDeletionSessionTokenCookieName,
    request
  )

  if (sessionDeletionSessionToken === null) {
    throw new InvalidSessionDeletionSessionTokenError()
  }

  const sessionDeletionSession = await validateSessionDeletionSessionToken(
    server,
    sessionDeletionSessionToken
  )

  return { sessionDeletionSession, sessionDeletionSessionToken }
}

export async function setSessionDeletionSessionAsUserIdentityVerified(
  server: Server,
  sessionDeletionSessionId: string
): Promise<void> {
  await setUserIdentityVerified(server, sessionDeletionSessionId, "session_deletion")
}

export async function completeSessionDeletion(
  server: Server,
  { id, sessionId, targetSessionId }: SessionDeletionSession,
  userId: string
): Promise<void> {
  // Never the session that asks for it.
  const ended = targetSessionId ?? { not: sessionId }

  const verified = {
    id,
    userId,
    identityVerified: true,
    ...(targetSessionId === null
      ? { action: "other_sessions_deletion", sessionId: sessionId }
      : {
          action: "session_deletion",
          sessionId: { not: targetSessionId },
          targetId: targetSessionId
        })
  }

  const when: Check[] = [{ exists: "verification", where: verified }]

  const results = await server.database.transaction([
    // First, like every change that ends what the user has started. In another order, each could wait
    // for what the other has.
    createSigninMethodLockStep(userId),
    // The other steps read this verification, so it is deleted last.
    createVerificationDeletionStep(
      {
        userId,
        id: { not: id },
        or: [{ sessionId: ended }, { action: "session_deletion", targetId: ended }]
      },
      when
    ),
    // This browser stays remembered, also after signing in without a password.
    {
      delete: "verification",
      where: {
        userId,
        action: "remembered_device",
        targetId: ended,
        ...(targetSessionId === null && {
          id: { not: getRequestRememberedDeviceId(server, userId) }
        })
      },
      when
    },
    { delete: "session", where: { id: ended, userId }, when, result: "count" },
    { ...createVerificationDeletionStep(verified), result: "count" }
  ])

  const [, , , sessionCount, verificationCount] = results

  // There may be no other devices left, but a single session has to be there.
  if (sessionCount < 1 && (targetSessionId !== null || verificationCount < 1)) {
    throw new ItemNotFoundError()
  }
}

export async function deleteSessionDeletionSession(
  server: Server,
  sessionDeletionSessionId: string
): Promise<void> {
  await deleteUserVerification(server, sessionDeletionSessionId, "session_deletion")
}
