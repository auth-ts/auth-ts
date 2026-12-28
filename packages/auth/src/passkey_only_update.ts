import { sessionTokenCookieNames } from "./action_definitions"
import type { Check, WriteStep } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import {
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionPasskeyOnlyUpdate,
  insertUserChange
} from "./identity_verification"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, validateFlowSessionToken } from "./session_token"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createUserVerificationInsertStep,
  createVerificationDeletionStep,
  deleteUserVerification,
  getUserActions
} from "./verification"

export interface PasskeyOnlyUpdateSession {
  id: string
  sessionId: string
  secretHash: Uint8Array
  // Whether to turn it on.
  passkeyOnly: boolean
  identityVerified: boolean
  createdAt: Date
}

export async function createPasskeyOnlyUpdateSession(
  server: Server,
  sessionId: string,
  passkeyOnly: boolean
): Promise<{
  passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession
  passkeyOnlyUpdateSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()
  const passkeyOnlyUpdateSessionSecret = generateSessionSecret()
  const secretHash = hashSessionSecret(passkeyOnlyUpdateSessionSecret)

  const { id, identityVerificationSession, identityVerificationSessionSecret } =
    await insertUserChange(
      server,
      sessionId,
      {
        verifyingAction: identityVerificationSessionVerifyingActionPasskeyOnlyUpdate,
        insertStep: createUserVerificationInsertStep({
          action: passkeyOnly ? "passkey_only_update" : "passkey_only_removal",
          sessionId,
          secretHash,
          createdAt: now
        }),
        createdAt: now
      },
      true
    )

  return {
    passkeyOnlyUpdateSession: {
      id,
      sessionId,
      secretHash,
      passkeyOnly,
      identityVerified: false,
      createdAt: now
    },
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
    sessionId: record.sessionId!,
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
  return await validateFlowSessionToken(server, passkeyOnlyUpdateSessionToken, {
    getSession: getPasskeyOnlyUpdateSession,
    invalidTokenError: InvalidPasskeyOnlyUpdateSessionTokenError,
    label: "passkey only update session"
  })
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
  sessionId: string,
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
      ? createPasskeyOnlyCleanupSteps(passkeyOnlyUpdateSessionId, sessionId, userId, [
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

// Ends everything that another sign-in method may have started, except the current session.
function createPasskeyOnlyCleanupSteps(
  passkeyOnlyUpdateSessionId: string,
  sessionId: string,
  userId: string,
  when: Check[]
): WriteStep[] {
  return [
    { delete: "verification", where: { userId, id: { not: passkeyOnlyUpdateSessionId } }, when },
    { delete: "session", where: { userId, id: { not: sessionId } }, when }
  ]
}

export async function deletePasskeyOnlyUpdateSession(
  server: Server,
  passkeyOnlyUpdateSessionId: string
): Promise<void> {
  await deleteUserVerification(server, passkeyOnlyUpdateSessionId, "passkey_only_update")
}
