import { sessionTokenCookieNames } from "./action_definitions"
import type { Check } from "./database_adapter"
import { ItemNotFoundError, LastSigninMethodError } from "./errors"
import {
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionOAuthAccountDisconnection,
  insertUserChange
} from "./identity_verification"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, validateFlowSessionToken } from "./session_token"
import { createOtherSigninMethodCheck, createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createUserActionsDeletionStep,
  createUserVerificationInsertStep,
  createVerificationDeletionStep,
  deleteUserVerification
} from "./verification"

export interface OAuthAccountDisconnectionSession {
  id: string
  sessionId: string
  secretHash: Uint8Array
  oauthAccountId: string
  identityVerified: boolean
  createdAt: Date
}

export async function createOAuthAccountDisconnectionSession(
  server: Server,
  sessionId: string,
  oauthAccountId: string
): Promise<{
  oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession
  oauthAccountDisconnectionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()
  const oauthAccountDisconnectionSessionSecret = generateSessionSecret()
  const secretHash = hashSessionSecret(oauthAccountDisconnectionSessionSecret)

  const { id, identityVerificationSession, identityVerificationSessionSecret } =
    await insertUserChange(
      server,
      sessionId,
      {
        verifyingAction: identityVerificationSessionVerifyingActionOAuthAccountDisconnection,
        insertStep: createUserVerificationInsertStep({
          action: "oauth_account_disconnection",
          sessionId,
          secretHash,
          target: { table: "oauthAccount", id: oauthAccountId },
          createdAt: now
        }),
        createdAt: now
      },
      true
    )

  return {
    oauthAccountDisconnectionSession: {
      id,
      sessionId,
      secretHash,
      oauthAccountId,
      identityVerified: false,
      createdAt: now
    },
    oauthAccountDisconnectionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getOAuthAccountDisconnectionSession(
  server: Server,
  oauthAccountDisconnectionSessionId: string
): Promise<OAuthAccountDisconnectionSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: oauthAccountDisconnectionSessionId,
      action: "oauth_account_disconnection",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["sessionId", "secretHash", "targetId", "identityVerified", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession = {
    id: oauthAccountDisconnectionSessionId,
    sessionId: record.sessionId!,
    secretHash: record.secretHash!,
    oauthAccountId: record.targetId!,
    identityVerified: record.identityVerified,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return oauthAccountDisconnectionSession
}

export class InvalidOAuthAccountDisconnectionSessionTokenError extends Error {
  constructor() {
    super("invalid oauth account disconnection session token")
  }
}

export async function validateOAuthAccountDisconnectionSessionToken(
  server: Server,
  oauthAccountDisconnectionSessionToken: string
): Promise<OAuthAccountDisconnectionSession> {
  return await validateFlowSessionToken(server, oauthAccountDisconnectionSessionToken, {
    getSession: getOAuthAccountDisconnectionSession,
    invalidTokenError: InvalidOAuthAccountDisconnectionSessionTokenError,
    label: "oauth account disconnection session"
  })
}

export const oauthAccountDisconnectionSessionTokenCookieName: string =
  sessionTokenCookieNames.oauthAccountDisconnectionSessionToken

export async function validateRequestOAuthAccountDisconnectionSessionToken(
  server: Server,
  request: Request
): Promise<{
  oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession
  oauthAccountDisconnectionSessionToken: string
}> {
  const oauthAccountDisconnectionSessionToken = getServerCookie(
    server,
    oauthAccountDisconnectionSessionTokenCookieName,
    request
  )

  if (oauthAccountDisconnectionSessionToken === null) {
    throw new InvalidOAuthAccountDisconnectionSessionTokenError()
  }

  const oauthAccountDisconnectionSession = await validateOAuthAccountDisconnectionSessionToken(
    server,
    oauthAccountDisconnectionSessionToken
  )

  return { oauthAccountDisconnectionSession, oauthAccountDisconnectionSessionToken }
}

export async function completeOAuthAccountDisconnection(
  server: Server,
  oauthAccountDisconnectionSessionId: string,
  userId: string,
  oauthAccountId: string
): Promise<{ provider: string; label: string }> {
  const session = {
    id: oauthAccountDisconnectionSessionId,
    action: "oauth_account_disconnection",
    userId,
    targetId: oauthAccountId
  }

  const sessionExists: Check = { exists: "verification", where: session }
  const otherSigninMethod = createOtherSigninMethodCheck(server, userId, { oauthAccountId })

  const [, , oauthAccount, count] = await server.database.transaction([
    createSigninMethodLockStep(userId),
    // Before the record is deleted, while this still shows whether it will be.
    createUserActionsDeletionStep(userId, oauthAccountDisconnectionSessionId, [
      { exists: "oauthAccount", where: { id: oauthAccountId, userId } },
      sessionExists,
      otherSigninMethod
    ]),
    {
      findOne: "oauthAccount",
      where: { id: oauthAccountId, userId },
      when: [sessionExists],
      select: ["provider", "label"]
    },
    {
      delete: "oauthAccount",
      where: { id: oauthAccountId, userId },
      when: [sessionExists, otherSigninMethod],
      result: "count"
    },
    createVerificationDeletionStep(session)
  ])

  if (oauthAccount === null) {
    throw new ItemNotFoundError()
  }

  if (count < 1) {
    throw new LastSigninMethodError()
  }

  return oauthAccount
}

export async function deleteOAuthAccountDisconnectionSession(
  server: Server,
  oauthAccountDisconnectionSessionId: string
): Promise<void> {
  await deleteUserVerification(
    server,
    oauthAccountDisconnectionSessionId,
    "oauth_account_disconnection"
  )
}
