import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import type { Check } from "./database_adapter"
import { ItemNotFoundError, LastSigninMethodError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionOAuthAccountDisconnection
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

export interface OAuthAccountDisconnectionSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  oauthAccountId: string
  identityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), oauthAccountDisconnectionSession.secretHash)
}

export async function createOAuthAccountDisconnectionSession(
  server: Server,
  authSessionId: string,
  oauthAccountId: string
): Promise<{
  oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession
  oauthAccountDisconnectionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const oauthAccountDisconnectionSessionSecret = generateSessionSecret()

  const oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(oauthAccountDisconnectionSessionSecret),
    oauthAccountId,
    identityVerified: false,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionOAuthAccountDisconnection,
      oauthAccountDisconnectionSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStep({
      id: oauthAccountDisconnectionSession.id,
      action: "oauth_account_disconnection",
      authSessionId,
      secretHash: oauthAccountDisconnectionSession.secretHash,
      target: { table: "oauthAccount", id: oauthAccountId },
      createdAt: now
    }),
    createIdentityVerificationSessionInsertStep(server, identityVerificationSession)
  ])

  return {
    oauthAccountDisconnectionSession,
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
    authSessionId: record.sessionId!,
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
  let oauthAccountDisconnectionSessionId: string
  let oauthAccountDisconnectionSessionSecret: Uint8Array

  try {
    ;({
      sessionId: oauthAccountDisconnectionSessionId,
      sessionSecret: oauthAccountDisconnectionSessionSecret
    } = parseSessionToken(oauthAccountDisconnectionSessionToken))
  } catch {
    throw new InvalidOAuthAccountDisconnectionSessionTokenError()
  }

  let oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession

  try {
    oauthAccountDisconnectionSession = await getOAuthAccountDisconnectionSession(
      server,
      oauthAccountDisconnectionSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidOAuthAccountDisconnectionSessionTokenError()
    }

    throw new Error(`failed to get oauth account disconnection session: ${String(error)}`)
  }

  if (
    !compareSecretAgainstHash(
      oauthAccountDisconnectionSession,
      oauthAccountDisconnectionSessionSecret
    )
  ) {
    throw new InvalidOAuthAccountDisconnectionSessionTokenError()
  }

  return oauthAccountDisconnectionSession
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
