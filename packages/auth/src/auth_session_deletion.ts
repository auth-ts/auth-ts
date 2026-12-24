import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import type { Check } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionAuthSessionDeletion
} from "./identity_verification"
import { generateItemId } from "./random"
import { getRequestRememberedDeviceId } from "./remembered_device"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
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

export interface AuthSessionDeletionSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  // Null for all other devices, and only then.
  targetAuthSessionId: string | null
  allOtherDevices: boolean
  identityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  authSessionDeletionSession: AuthSessionDeletionSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), authSessionDeletionSession.secretHash)
}

export async function createAuthSessionDeletionSession(
  server: Server,
  authSessionId: string,
  targetAuthSessionId: string | null
): Promise<{
  authSessionDeletionSession: AuthSessionDeletionSession
  authSessionDeletionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const authSessionDeletionSessionSecret = generateSessionSecret()

  const authSessionDeletionSession: AuthSessionDeletionSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(authSessionDeletionSessionSecret),
    targetAuthSessionId,
    allOtherDevices: targetAuthSessionId === null,
    identityVerified: false,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionAuthSessionDeletion,
      authSessionDeletionSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStep({
      id: authSessionDeletionSession.id,
      action:
        targetAuthSessionId === null ? "other_auth_sessions_deletion" : "auth_session_deletion",
      authSessionId,
      secretHash: authSessionDeletionSession.secretHash,
      target: targetAuthSessionId === null ? null : { table: "session", id: targetAuthSessionId },
      createdAt: now
    }),
    ...(server.identityVerification
      ? [createIdentityVerificationSessionInsertStep(server, identityVerificationSession)]
      : [])
  ])

  return {
    authSessionDeletionSession,
    authSessionDeletionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getAuthSessionDeletionSession(
  server: Server,
  authSessionDeletionSessionId: string
): Promise<AuthSessionDeletionSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: authSessionDeletionSessionId,
      action: { in: getUserActions("auth_session_deletion") },
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["sessionId", "secretHash", "targetId", "action", "identityVerified", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const authSessionDeletionSession: AuthSessionDeletionSession = {
    id: authSessionDeletionSessionId,
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    targetAuthSessionId: record.targetId,
    allOtherDevices: record.action === "other_auth_sessions_deletion",
    identityVerified: record.identityVerified,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return authSessionDeletionSession
}

export class InvalidAuthSessionDeletionSessionTokenError extends Error {
  constructor() {
    super("invalid auth session deletion session token")
  }
}

export async function validateAuthSessionDeletionSessionToken(
  server: Server,
  authSessionDeletionSessionToken: string
): Promise<AuthSessionDeletionSession> {
  let authSessionDeletionSessionId: string
  let authSessionDeletionSessionSecret: Uint8Array

  try {
    ;({ sessionId: authSessionDeletionSessionId, sessionSecret: authSessionDeletionSessionSecret } =
      parseSessionToken(authSessionDeletionSessionToken))
  } catch {
    throw new InvalidAuthSessionDeletionSessionTokenError()
  }

  let authSessionDeletionSession: AuthSessionDeletionSession

  try {
    authSessionDeletionSession = await getAuthSessionDeletionSession(
      server,
      authSessionDeletionSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidAuthSessionDeletionSessionTokenError()
    }

    throw new Error(`failed to get auth session deletion session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(authSessionDeletionSession, authSessionDeletionSessionSecret)) {
    throw new InvalidAuthSessionDeletionSessionTokenError()
  }

  return authSessionDeletionSession
}

export const authSessionDeletionSessionTokenCookieName: string =
  sessionTokenCookieNames.authSessionDeletionSessionToken

export async function validateRequestAuthSessionDeletionSessionToken(
  server: Server,
  request: Request
): Promise<{
  authSessionDeletionSession: AuthSessionDeletionSession
  authSessionDeletionSessionToken: string
}> {
  const authSessionDeletionSessionToken = getServerCookie(
    server,
    authSessionDeletionSessionTokenCookieName,
    request
  )

  if (authSessionDeletionSessionToken === null) {
    throw new InvalidAuthSessionDeletionSessionTokenError()
  }

  const authSessionDeletionSession = await validateAuthSessionDeletionSessionToken(
    server,
    authSessionDeletionSessionToken
  )

  return { authSessionDeletionSession, authSessionDeletionSessionToken }
}

export async function setAuthSessionDeletionSessionAsUserIdentityVerified(
  server: Server,
  authSessionDeletionSessionId: string
): Promise<void> {
  await setUserIdentityVerified(server, authSessionDeletionSessionId, "auth_session_deletion")
}

export async function completeAuthSessionDeletion(
  server: Server,
  { id, authSessionId, targetAuthSessionId }: AuthSessionDeletionSession,
  userId: string
): Promise<void> {
  // Never the session that asks for it.
  const ended = targetAuthSessionId ?? { not: authSessionId }

  const verified = {
    id,
    userId,
    identityVerified: true,
    ...(targetAuthSessionId === null
      ? { action: "other_auth_sessions_deletion", sessionId: authSessionId }
      : {
          action: "auth_session_deletion",
          sessionId: { not: targetAuthSessionId },
          targetId: targetAuthSessionId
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
        or: [{ sessionId: ended }, { action: "auth_session_deletion", targetId: ended }]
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
        ...(targetAuthSessionId === null && {
          id: { not: getRequestRememberedDeviceId(server, userId) }
        })
      },
      when
    },
    { delete: "session", where: { id: ended, userId }, when, result: "count" },
    { ...createVerificationDeletionStep(verified), result: "count" }
  ])

  const [, , , authSessionCount, verificationCount] = results

  // There may be no other devices left, but a single session has to be there.
  if (authSessionCount < 1 && (targetAuthSessionId !== null || verificationCount < 1)) {
    throw new ItemNotFoundError()
  }
}

export async function deleteAuthSessionDeletionSession(
  server: Server,
  authSessionDeletionSessionId: string
): Promise<void> {
  await deleteUserVerification(server, authSessionDeletionSessionId, "auth_session_deletion")
}
