import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { type Check, parent } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionTwoFactorDeletion
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createTwoFactorChangeDeletionSteps,
  createTwoFactorRecoveryCodesDeletionSteps
} from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"
import {
  createUserVerificationInsertStep,
  createVerificationDeletionStep,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface TwoFactorDeletionSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  // What it removes. The other methods stay.
  twoFactorMethod: TwoFactorMethod
  // Removing it turns off two-step verification.
  lastTwoFactorMethod: boolean
  createdAt: Date
}

export async function createTwoFactorDeletionSession(
  server: Server,
  authSessionId: string,
  twoFactorMethod: TwoFactorMethod
): Promise<{
  twoFactorDeletionSessionId: string
  twoFactorDeletionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()
  const twoFactorDeletionSessionId = generateItemId()
  const twoFactorDeletionSessionSecret = generateSessionSecret()

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionTwoFactorDeletion,
      twoFactorDeletionSessionId,
      now
    )

  // The method can be removed after it was read. Confirming a removal without a method would still end
  // every other pending change.
  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStep({
      id: twoFactorDeletionSessionId,
      action: "two_factor_deletion",
      authSessionId,
      secretHash: hashSessionSecret(twoFactorDeletionSessionSecret),
      identifier: twoFactorMethod,
      check: {
        exists: "twoFactor",
        where: { userId: parent("userId"), method: twoFactorMethod }
      },
      createdAt: now
    }),
    createIdentityVerificationSessionInsertStep(server, identityVerificationSession)
  ])

  return {
    twoFactorDeletionSessionId,
    twoFactorDeletionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getTwoFactorDeletionSession(
  server: Server,
  twoFactorDeletionSessionId: string
): Promise<TwoFactorDeletionSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: twoFactorDeletionSessionId,
      action: "two_factor_deletion",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["sessionId", "secretHash", "identityVerified", "identifier", "createdAt"],
    include: {
      otherTwoFactor: {
        table: "twoFactor",
        where: { userId: parent("userId"), method: { not: parent("identifier") } },
        select: ["id"]
      }
    }
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const twoFactorDeletionSession: TwoFactorDeletionSession = {
    id: twoFactorDeletionSessionId,
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    identityVerified: record.identityVerified,
    twoFactorMethod: record.identifier as TwoFactorMethod,
    lastTwoFactorMethod: record.otherTwoFactor === null,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return twoFactorDeletionSession
}

export class InvalidTwoFactorDeletionSessionTokenError extends Error {
  constructor() {
    super("invalid two factor deletion session token")
  }
}

export async function validateTwoFactorDeletionSessionToken(
  server: Server,
  twoFactorDeletionSessionToken: string
): Promise<TwoFactorDeletionSession> {
  let twoFactorDeletionSessionId: string
  let twoFactorDeletionSessionSecret: Uint8Array

  try {
    ;({ sessionId: twoFactorDeletionSessionId, sessionSecret: twoFactorDeletionSessionSecret } =
      parseSessionToken(twoFactorDeletionSessionToken))
  } catch {
    throw new InvalidTwoFactorDeletionSessionTokenError()
  }

  let twoFactorDeletionSession: TwoFactorDeletionSession

  try {
    twoFactorDeletionSession = await getTwoFactorDeletionSession(server, twoFactorDeletionSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidTwoFactorDeletionSessionTokenError()
    }

    throw new Error(`failed to get two factor deletion session: ${String(error)}`)
  }

  if (
    !constantTimeCompare(
      hashSessionSecret(twoFactorDeletionSessionSecret),
      twoFactorDeletionSession.secretHash
    )
  ) {
    throw new InvalidTwoFactorDeletionSessionTokenError()
  }

  return twoFactorDeletionSession
}

export async function validateRequestTwoFactorDeletionSessionToken(
  server: Server,
  request: Request
): Promise<{
  twoFactorDeletionSession: TwoFactorDeletionSession
  twoFactorDeletionSessionToken: string
}> {
  const twoFactorDeletionSessionToken = getServerCookie(
    server,
    sessionTokenCookieNames.twoFactorDeletionSessionToken,
    request
  )

  // The table only exists with the option.
  if (twoFactorDeletionSessionToken === null || !server.twoFactor) {
    throw new InvalidTwoFactorDeletionSessionTokenError()
  }

  const twoFactorDeletionSession = await validateTwoFactorDeletionSessionToken(
    server,
    twoFactorDeletionSessionToken
  )

  return { twoFactorDeletionSession, twoFactorDeletionSessionToken }
}

export async function deleteTwoFactorDeletionSession(
  server: Server,
  twoFactorDeletionSessionId: string
): Promise<void> {
  await deleteUserVerification(server, twoFactorDeletionSessionId, "two_factor_deletion")
}

// Returns whether another method is left, so two-step verification stays on.
export async function completeTwoFactorDeletion(
  server: Server,
  twoFactorDeletionSessionId: string,
  userId: string,
  twoFactorMethod: TwoFactorMethod
): Promise<{ twoFactorEnabled: boolean }> {
  const verified = {
    id: twoFactorDeletionSessionId,
    action: "two_factor_deletion",
    userId,
    identifier: twoFactorMethod,
    identityVerified: true
  }

  // Everything else goes first, while this still shows whether the method will be removed. If it's
  // already gone, what was started since has to stay.
  const when: Check[] = [
    { exists: "twoFactor", where: { userId, method: twoFactorMethod } },
    { exists: "verification", where: verified }
  ]

  const whenLast: Check[] = [
    { missing: "twoFactor", where: { userId, method: { not: twoFactorMethod } } },
    ...when
  ]

  const results = await server.database.transaction([
    createSigninMethodLockStep(userId),
    {
      update: "user",
      where: { id: userId, twoFactorEnabled: true },
      when: whenLast,
      set: { twoFactorEnabled: false, updatedAt: { max: toUnixSeconds(new Date()) } },
      result: "count"
    },
    ...createTwoFactorRecoveryCodesDeletionSteps(server, userId, whenLast),
    ...createTwoFactorChangeDeletionSteps(userId, twoFactorDeletionSessionId, when),
    { delete: "twoFactor", where: { userId, method: twoFactorMethod }, when, result: "count" },
    createVerificationDeletionStep(verified)
  ])

  const [, disabledCount] = results
  const [deletedCount = 0] = results.slice(-2)

  if (deletedCount < 1) {
    throw new ItemNotFoundError()
  }

  return { twoFactorEnabled: disabledCount < 1 }
}
