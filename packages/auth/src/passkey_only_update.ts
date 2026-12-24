import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import type { Check, WriteStep } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionPasskeyOnlyUpdate
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createUserVerificationInsertStep,
  createVerificationDeletionStep,
  deleteUserVerification,
  getUserActions,
  insertUserVerification
} from "./verification"

export interface PasskeyOnlyUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  // Whether to turn it on.
  passkeyOnly: boolean
  identityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), passkeyOnlyUpdateSession.secretHash)
}

export async function createPasskeyOnlyUpdateSession(
  server: Server,
  authSessionId: string,
  passkeyOnly: boolean
): Promise<{
  passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession
  passkeyOnlyUpdateSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const passkeyOnlyUpdateSessionSecret = generateSessionSecret()

  const passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(passkeyOnlyUpdateSessionSecret),
    passkeyOnly,
    identityVerified: false,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionPasskeyOnlyUpdate,
      passkeyOnlyUpdateSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStep({
      id: passkeyOnlyUpdateSession.id,
      action: passkeyOnly ? "passkey_only_update" : "passkey_only_removal",
      authSessionId,
      secretHash: passkeyOnlyUpdateSession.secretHash,
      createdAt: now
    }),
    createIdentityVerificationSessionInsertStep(server, identityVerificationSession)
  ])

  return {
    passkeyOnlyUpdateSession,
    passkeyOnlyUpdateSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getPasskeyOnlyUpdateSession(
  server: Server,
  passkeyOnlyUpdateSessionId: string
): Promise<PasskeyOnlyUpdateSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: passkeyOnlyUpdateSessionId,
      action: { in: getUserActions("passkey_only_update") },
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["sessionId", "secretHash", "action", "identityVerified", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession = {
    id: passkeyOnlyUpdateSessionId,
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    passkeyOnly: record.action === "passkey_only_update",
    identityVerified: record.identityVerified,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return passkeyOnlyUpdateSession
}

export class InvalidPasskeyOnlyUpdateSessionTokenError extends Error {
  constructor() {
    super("invalid passkey only update session token")
  }
}

export async function validatePasskeyOnlyUpdateSessionToken(
  server: Server,
  passkeyOnlyUpdateSessionToken: string
): Promise<PasskeyOnlyUpdateSession> {
  let passkeyOnlyUpdateSessionId: string
  let passkeyOnlyUpdateSessionSecret: Uint8Array

  try {
    ;({ sessionId: passkeyOnlyUpdateSessionId, sessionSecret: passkeyOnlyUpdateSessionSecret } =
      parseSessionToken(passkeyOnlyUpdateSessionToken))
  } catch {
    throw new InvalidPasskeyOnlyUpdateSessionTokenError()
  }

  let passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession

  try {
    passkeyOnlyUpdateSession = await getPasskeyOnlyUpdateSession(server, passkeyOnlyUpdateSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPasskeyOnlyUpdateSessionTokenError()
    }

    throw new Error(`failed to get passkey only update session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(passkeyOnlyUpdateSession, passkeyOnlyUpdateSessionSecret)) {
    throw new InvalidPasskeyOnlyUpdateSessionTokenError()
  }

  return passkeyOnlyUpdateSession
}

export const passkeyOnlyUpdateSessionTokenCookieName: string =
  sessionTokenCookieNames.passkeyOnlyUpdateSessionToken

export async function validateRequestPasskeyOnlyUpdateSessionToken(
  server: Server,
  request: Request
): Promise<{
  passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession
  passkeyOnlyUpdateSessionToken: string
}> {
  const passkeyOnlyUpdateSessionToken = getServerCookie(
    server,
    passkeyOnlyUpdateSessionTokenCookieName,
    request
  )

  if (passkeyOnlyUpdateSessionToken === null) {
    throw new InvalidPasskeyOnlyUpdateSessionTokenError()
  }

  const passkeyOnlyUpdateSession = await validatePasskeyOnlyUpdateSessionToken(
    server,
    passkeyOnlyUpdateSessionToken
  )

  return { passkeyOnlyUpdateSession, passkeyOnlyUpdateSessionToken }
}

export async function completePasskeyOnlyUpdate(
  server: Server,
  passkeyOnlyUpdateSessionId: string,
  authSessionId: string,
  userId: string,
  passkeyOnly: boolean
): Promise<void> {
  const verified: Check = {
    exists: "verification",
    where: {
      id: passkeyOnlyUpdateSessionId,
      action: passkeyOnly ? "passkey_only_update" : "passkey_only_removal",
      userId,
      identityVerified: true
    }
  }

  const [count] = await server.database.transaction([
    {
      update: "user",
      where: { id: userId, passkeyOnly: !passkeyOnly },
      when: [
        verified,
        ...(passkeyOnly
          ? ([
              { exists: "passkey", where: { userId } },
              { exists: "recoveryCode", where: { userId } }
            ] as const)
          : [])
      ],
      set: { passkeyOnly, updatedAt: { max: toUnixSeconds(new Date()) } },
      result: "count"
    },
    ...(passkeyOnly
      ? createPasskeyOnlyCleanupSteps(passkeyOnlyUpdateSessionId, authSessionId, userId, [
          verified,
          { exists: "user", where: { id: userId, passkeyOnly: true } }
        ])
      : [
          {
            delete: "verification",
            where: { userId, action: "account_recovery" },
            when: [{ exists: "user", where: { id: userId, passkeyOnly: false } }]
          } as const
        ]),
    createVerificationDeletionStep({
      id: passkeyOnlyUpdateSessionId,
      action: { in: getUserActions("passkey_only_update") }
    })
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

// Ends everything that another sign-in method may have started, except the current auth session.
function createPasskeyOnlyCleanupSteps(
  passkeyOnlyUpdateSessionId: string,
  authSessionId: string,
  userId: string,
  when: Check[]
): WriteStep[] {
  return [
    { delete: "verification", where: { userId, id: { not: passkeyOnlyUpdateSessionId } }, when },
    { delete: "session", where: { userId, id: { not: authSessionId } }, when }
  ]
}

export async function deletePasskeyOnlyUpdateSession(
  server: Server,
  passkeyOnlyUpdateSessionId: string
): Promise<void> {
  await deleteUserVerification(server, passkeyOnlyUpdateSessionId, "passkey_only_update")
}
