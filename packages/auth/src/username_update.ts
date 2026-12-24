import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { DatabaseConstraintError, parent, type Source, type Where } from "./database_adapter"
import { ItemConflictError, ItemNotFoundError, LastSigninMethodError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionUsernameUpdate
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCheck, createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  setUserIdentityVerified,
  createUserVerificationInsertStep,
  createVerificationDeletionStep,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface UsernameUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  usernameUpdateSession: UsernameUpdateSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), usernameUpdateSession.secretHash)
}

export async function createUsernameUpdateSession(
  server: Server,
  authSessionId: string,
  currentUsername: string
): Promise<{
  usernameUpdateSession: UsernameUpdateSession
  usernameUpdateSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const usernameUpdateSessionSecret = generateSessionSecret()

  const usernameUpdateSession: UsernameUpdateSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(usernameUpdateSessionSecret),
    identityVerified: false,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionUsernameUpdate,
      usernameUpdateSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStep({
      id: usernameUpdateSession.id,
      action: "username_update",
      authSessionId,
      secretHash: usernameUpdateSession.secretHash,
      // The one a removal is for.
      identifier: currentUsername,
      createdAt: now
    }),
    ...(server.identityVerification
      ? [createIdentityVerificationSessionInsertStep(server, identityVerificationSession)]
      : [])
  ])

  return {
    usernameUpdateSession,
    usernameUpdateSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getUsernameUpdateSession(
  server: Server,
  usernameUpdateSessionId: string
): Promise<UsernameUpdateSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: usernameUpdateSessionId,
      action: "username_update",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["sessionId", "secretHash", "identityVerified", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const usernameUpdateSession: UsernameUpdateSession = {
    id: usernameUpdateSessionId,
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    identityVerified: record.identityVerified,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return usernameUpdateSession
}

export class InvalidUsernameUpdateSessionTokenError extends Error {
  constructor() {
    super("invalid username update session token")
  }
}

export async function validateUsernameUpdateSessionToken(
  server: Server,
  usernameUpdateSessionToken: string
): Promise<UsernameUpdateSession> {
  let usernameUpdateSessionId: string
  let usernameUpdateSessionSecret: Uint8Array

  try {
    ;({ sessionId: usernameUpdateSessionId, sessionSecret: usernameUpdateSessionSecret } =
      parseSessionToken(usernameUpdateSessionToken))
  } catch {
    throw new InvalidUsernameUpdateSessionTokenError()
  }

  let usernameUpdateSession: UsernameUpdateSession

  try {
    usernameUpdateSession = await getUsernameUpdateSession(server, usernameUpdateSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidUsernameUpdateSessionTokenError()
    }

    throw new Error(`failed to get username update session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(usernameUpdateSession, usernameUpdateSessionSecret)) {
    throw new InvalidUsernameUpdateSessionTokenError()
  }

  return usernameUpdateSession
}

export const usernameUpdateSessionTokenCookieName: string =
  sessionTokenCookieNames.usernameUpdateSessionToken

export async function validateRequestUsernameUpdateSessionToken(
  server: Server,
  request: Request
): Promise<{
  usernameUpdateSession: UsernameUpdateSession
  usernameUpdateSessionToken: string
}> {
  const usernameUpdateSessionToken = getServerCookie(
    server,
    usernameUpdateSessionTokenCookieName,
    request
  )

  if (usernameUpdateSessionToken === null) {
    throw new InvalidUsernameUpdateSessionTokenError()
  }

  const usernameUpdateSession = await validateUsernameUpdateSessionToken(
    server,
    usernameUpdateSessionToken
  )

  return { usernameUpdateSession, usernameUpdateSessionToken }
}

export async function setUsernameUpdateSessionAsUserIdentityVerified(
  server: Server,
  usernameUpdateSessionId: string
): Promise<void> {
  await setUserIdentityVerified(server, usernameUpdateSessionId, "username_update")
}

export async function completeUsernameUpdate(
  server: Server,
  usernameUpdateSessionId: string,
  userId: string,
  newUsername: string
): Promise<void> {
  const username = newUsername.toLowerCase()
  const verified = createVerifiedCondition(usernameUpdateSessionId, userId)

  let count

  try {
    ;[, count] = await server.database.transaction([
      {
        update: "user",
        where: {
          id: userId,
          // Choosing the same username again isn't a change.
          or: [
            { username: null },
            { username: { not: username } },
            { displayUsername: null },
            { displayUsername: { not: newUsername } }
          ]
        },
        when: [{ exists: "verification", where: verified }],
        set: {
          username,
          displayUsername: newUsername,
          updatedAt: { max: toUnixSeconds(new Date()) }
        }
      },
      { ...createVerificationDeletionStep(verified), result: "count" }
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete username update: ${String(error)}`)
  }

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeUsernameRemoval(
  server: Server,
  usernameUpdateSessionId: string,
  userId: string
): Promise<void> {
  const verified = createVerifiedCondition(usernameUpdateSessionId, userId)
  const from: Source = { table: "verification", where: verified }

  // Another device can have saved a new one since the removal started.
  const unchanged: Where<"user"> = {
    id: userId,
    username: { not: null },
    or: [
      { displayUsername: parent("identifier") },
      { displayUsername: null, username: parent("identifier") }
    ]
  }

  const [, usernameCount, removedCount, verificationCount] = await server.database.transaction([
    createSigninMethodLockStep(userId),
    { update: "user", from, where: unchanged, set: {}, result: "count" },
    {
      update: "user",
      from,
      where: unchanged,
      when: [createOtherSigninMethodCheck(server, userId, { username: true })],
      set: {
        username: null,
        displayUsername: null,
        updatedAt: { max: toUnixSeconds(new Date()) }
      },
      result: "count"
    },
    { ...createVerificationDeletionStep(verified), result: "count" }
  ])

  if (usernameCount < 1 || verificationCount < 1) {
    throw new ItemNotFoundError()
  }

  if (removedCount < 1) {
    throw new LastSigninMethodError()
  }
}

function createVerifiedCondition(
  usernameUpdateSessionId: string,
  userId: string
): Where<"verification", never> & { id: string } {
  return { id: usernameUpdateSessionId, action: "username_update", userId, identityVerified: true }
}

export async function deleteUsernameUpdateSession(
  server: Server,
  usernameUpdateSessionId: string
): Promise<void> {
  await deleteUserVerification(server, usernameUpdateSessionId, "username_update")
}
