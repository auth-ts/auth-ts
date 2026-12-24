import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { DatabaseConstraintError, parent } from "./database_adapter"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionOAuthAccountConnection
} from "./identity_verification"
import { generateOAuthSecret, type OAuthUser } from "./oauth"
import {
  createOAuthAccountInsertStep,
  createUserNameAndPictureSteps,
  type OAuthAccount
} from "./oauth_account"
import type { EncryptedOAuthTokens } from "./oauth_token_encryption"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createVerificationDeletionStep,
  createVerificationExpiration,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface OAuthAccountConnectionSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  provider: string
  identityVerified: boolean
  state: string | null
  codeVerifier: string | null
  redirectURL: string
  errorURL: string
  createdAt: Date
}

function compareSecretAgainstHash(
  oauthAccountConnectionSession: OAuthAccountConnectionSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), oauthAccountConnectionSession.secretHash)
}

export async function createOAuthAccountConnectionSession(
  server: Server,
  authSessionId: string,
  provider: string,
  redirectURL: string,
  errorURL: string
): Promise<{
  oauthAccountConnectionSession: OAuthAccountConnectionSession
  oauthAccountConnectionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const oauthAccountConnectionSessionSecret = generateSessionSecret()

  const oauthAccountConnectionSession: OAuthAccountConnectionSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(oauthAccountConnectionSessionSecret),
    provider,
    identityVerified: false,
    state: null,
    codeVerifier: null,
    redirectURL,
    errorURL,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionOAuthAccountConnection,
      oauthAccountConnectionSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    {
      insert: "verification",
      from: { table: "session", where: { id: authSessionId } },
      values: {
        id: oauthAccountConnectionSession.id,
        action: "oauth_account_connection",
        userId: parent("userId"),
        sessionId: authSessionId,
        secretHash: oauthAccountConnectionSession.secretHash,
        identifier: oauthAccountConnectionSession.provider,
        redirectUrl: oauthAccountConnectionSession.redirectURL,
        errorUrl: oauthAccountConnectionSession.errorURL,
        createdAt: toUnixSeconds(oauthAccountConnectionSession.createdAt),
        expiresAt: toUnixSeconds(
          createVerificationExpiration(oauthAccountConnectionSession.createdAt)
        )
      }
    },
    createIdentityVerificationSessionInsertStep(server, identityVerificationSession)
  ])

  return {
    oauthAccountConnectionSession,
    oauthAccountConnectionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getOAuthAccountConnectionSession(
  server: Server,
  oauthAccountConnectionSessionId: string
): Promise<OAuthAccountConnectionSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: oauthAccountConnectionSessionId,
      action: "oauth_account_connection",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: [
      "sessionId",
      "secretHash",
      "identifier",
      "identityVerified",
      "state",
      "codeVerifier",
      "redirectUrl",
      "errorUrl",
      "createdAt"
    ]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const oauthAccountConnectionSession: OAuthAccountConnectionSession = {
    id: oauthAccountConnectionSessionId,
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    provider: record.identifier!,
    identityVerified: record.identityVerified,
    state: record.state,
    codeVerifier: record.codeVerifier,
    redirectURL: record.redirectUrl!,
    errorURL: record.errorUrl!,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return oauthAccountConnectionSession
}

export class InvalidOAuthAccountConnectionSessionTokenError extends Error {
  constructor() {
    super("invalid oauth account connection session token")
  }
}

export async function validateOAuthAccountConnectionSessionToken(
  server: Server,
  oauthAccountConnectionSessionToken: string
): Promise<OAuthAccountConnectionSession> {
  let oauthAccountConnectionSessionId: string
  let oauthAccountConnectionSessionSecret: Uint8Array

  try {
    ;({
      sessionId: oauthAccountConnectionSessionId,
      sessionSecret: oauthAccountConnectionSessionSecret
    } = parseSessionToken(oauthAccountConnectionSessionToken))
  } catch {
    throw new InvalidOAuthAccountConnectionSessionTokenError()
  }

  let oauthAccountConnectionSession: OAuthAccountConnectionSession

  try {
    oauthAccountConnectionSession = await getOAuthAccountConnectionSession(
      server,
      oauthAccountConnectionSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidOAuthAccountConnectionSessionTokenError()
    }

    throw new Error(`failed to get oauth account connection session: ${String(error)}`)
  }

  if (
    !compareSecretAgainstHash(oauthAccountConnectionSession, oauthAccountConnectionSessionSecret)
  ) {
    throw new InvalidOAuthAccountConnectionSessionTokenError()
  }

  return oauthAccountConnectionSession
}

export const oauthAccountConnectionSessionTokenCookieName: string =
  sessionTokenCookieNames.oauthAccountConnectionSessionToken

export async function validateRequestOAuthAccountConnectionSessionToken(
  server: Server,
  request: Request
): Promise<{
  oauthAccountConnectionSession: OAuthAccountConnectionSession
  oauthAccountConnectionSessionToken: string
}> {
  const oauthAccountConnectionSessionToken = getServerCookie(
    server,
    oauthAccountConnectionSessionTokenCookieName,
    request
  )

  // The columns only exist with the option.
  if (oauthAccountConnectionSessionToken === null || !server.authMethods.oauth) {
    throw new InvalidOAuthAccountConnectionSessionTokenError()
  }

  const oauthAccountConnectionSession = await validateOAuthAccountConnectionSessionToken(
    server,
    oauthAccountConnectionSessionToken
  )

  return { oauthAccountConnectionSession, oauthAccountConnectionSessionToken }
}

export async function issueOAuthAccountConnectionSessionState(
  server: Server,
  oauthAccountConnectionSessionId: string
): Promise<{ state: string; codeVerifier: string }> {
  const state = generateOAuthSecret()
  const codeVerifier = generateOAuthSecret()

  const count = await server.database.update("verification", {
    where: {
      id: oauthAccountConnectionSessionId,
      action: "oauth_account_connection",
      identityVerified: true
    },
    set: { state, codeVerifier }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return { state, codeVerifier }
}

export async function consumeOAuthAccountConnectionSessionState(
  server: Server,
  oauthAccountConnectionSessionId: string,
  state: string
): Promise<void> {
  const count = await server.database.update("verification", {
    where: { id: oauthAccountConnectionSessionId, action: "oauth_account_connection", state },
    set: { state: null, codeVerifier: null }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeOAuthAccountConnection(
  server: Server,
  { id, provider }: OAuthAccountConnectionSession,
  userId: string,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens
): Promise<OAuthAccount> {
  const now = getCurrentTimeSecondPrecision()

  const oauthAccount: OAuthAccount = {
    id: generateItemId(),
    userId,
    provider,
    providerUserId: oauthUser.id,
    label: oauthUser.label,
    createdAt: now
  }

  const session = { id, action: "oauth_account_connection", userId, identifier: provider }

  let count

  try {
    ;[, count] = await server.database.transaction([
      // A change that ends this connection locks the user first and then waits for the verification.
      // Filling in the name and picture last would wait for that change.
      createSigninMethodLockStep(userId),
      {
        ...createOAuthAccountInsertStep(oauthAccount, tokens, [
          { exists: "verification", where: { ...session, identityVerified: true } }
        ]),
        result: "count"
      },
      createVerificationDeletionStep(session, [
        { exists: "oauthAccount", where: { id: oauthAccount.id } }
      ]),
      ...createUserNameAndPictureSteps(oauthAccount.id, userId, oauthUser)
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete oauth account connection: ${String(error)}`)
  }

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return oauthAccount
}

export async function deleteOAuthAccountConnectionSession(
  server: Server,
  oauthAccountConnectionSessionId: string
): Promise<void> {
  await deleteUserVerification(server, oauthAccountConnectionSessionId, "oauth_account_connection")
}
