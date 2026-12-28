import { sessionTokenCookieNames } from "./action_definitions"
import { type Check, DatabaseConstraintError, parent } from "./database_adapter"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import {
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionOAuthAccountConnection,
  insertUserChange
} from "./identity_verification"
import { generateOAuthSecret, type OAuthUser } from "./oauth"
import {
  createNewOAuthAccountCondition,
  createOAuthAccountInsertStep,
  createUserNameAndPictureSteps,
  type OAuthAccount
} from "./oauth_account"
import type { EncryptedOAuthTokens } from "./oauth_token_encryption"
import { createId } from "./ids"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, validateFlowSessionToken } from "./session_token"
import { createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createVerificationDeletionStep,
  createVerificationExpiration,
  deleteUserVerification
} from "./verification"

export interface OAuthAccountConnectionSession {
  id: string
  sessionId: string
  secretHash: Uint8Array
  provider: string
  identityVerified: boolean
  state: string | null
  codeVerifier: string | null
  redirectURL: string
  errorURL: string
  createdAt: Date
}

export async function createOAuthAccountConnectionSession(
  server: Server,
  sessionId: string,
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

  const secretHash = hashSessionSecret(oauthAccountConnectionSessionSecret)

  const { id, identityVerificationSession, identityVerificationSessionSecret } =
    await insertUserChange(
      server,
      sessionId,
      {
        verifyingAction: identityVerificationSessionVerifyingActionOAuthAccountConnection,
        insertStep: {
          insert: "verification",
          from: { table: "session", where: { id: sessionId } },
          values: {
            action: "oauth_account_connection",
            userId: parent("userId"),
            sessionId,
            secretHash,
            identifier: provider,
            redirectUrl: redirectURL,
            errorUrl: errorURL,
            createdAt: toUnixSeconds(now),
            expiresAt: toUnixSeconds(createVerificationExpiration(now))
          }
        },
        createdAt: now
      },
      true
    )

  return {
    oauthAccountConnectionSession: {
      id,
      sessionId,
      secretHash,
      provider,
      identityVerified: false,
      state: null,
      codeVerifier: null,
      redirectURL,
      errorURL,
      createdAt: now
    },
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
    sessionId: record.sessionId!,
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
  return await validateFlowSessionToken(server, oauthAccountConnectionSessionToken, {
    getSession: getOAuthAccountConnectionSession,
    invalidTokenError: InvalidOAuthAccountConnectionSessionTokenError,
    label: "oauth account connection session"
  })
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

  const oauthAccount = {
    id: createId(server, "oauthAccount"),
    userId,
    provider,
    providerUserId: oauthUser.id,
    label: oauthUser.label,
    createdAt: now
  }

  const session = { id, action: "oauth_account_connection", userId, identifier: provider }

  const verified: Check = { exists: "verification", where: { ...session, identityVerified: true } }
  const inserted = createNewOAuthAccountCondition(oauthAccount)

  let oauthAccountId

  try {
    ;[, oauthAccountId] = await server.database.transaction([
      // A change that ends this connection locks the user first and then waits for the verification.
      // Filling in the name and picture last would wait for that change.
      createSigninMethodLockStep(userId),
      {
        ...createOAuthAccountInsertStep(oauthAccount, tokens, [verified]),
        result: "id"
      },
      ...createUserNameAndPictureSteps(
        inserted,
        userId,
        oauthUser,
        oauthAccount.id === null ? [verified] : []
      ),
      createVerificationDeletionStep({ ...session, identityVerified: true }, [
        { exists: "oauthAccount", where: inserted }
      ])
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete oauth account connection: ${String(error)}`)
  }

  if (oauthAccountId === null) {
    throw new ItemNotFoundError()
  }

  return { ...oauthAccount, id: oauthAccountId }
}

export async function deleteOAuthAccountConnectionSession(
  server: Server,
  oauthAccountConnectionSessionId: string
): Promise<void> {
  await deleteUserVerification(server, oauthAccountConnectionSessionId, "oauth_account_connection")
}
