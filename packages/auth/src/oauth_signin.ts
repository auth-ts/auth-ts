import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionInsertInput, generateAuthSession } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { type Check, DatabaseConstraintError, type WriteStep } from "./database_adapter"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateOAuthSecret } from "./oauth"
import type { OAuthUser } from "./oauth"
import {
  createOAuthAccountInsertStep,
  createOAuthAccountUpdateSteps,
  createUserNameAndPictureSteps,
  type ReencryptedRefreshToken
} from "./oauth_account"
import type { EncryptedOAuthTokens } from "./oauth_token_encryption"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createVerificationExpiration, deleteVerification } from "./verification"

export interface OAuthSigninSession {
  id: string
  secretHash: Uint8Array
  provider: string
  state: string | null
  codeVerifier: string | null
  redirectURL: string
  errorURL: string
  createdAt: Date
}

function compareSecretAgainstHash(
  oauthSigninSession: OAuthSigninSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), oauthSigninSession.secretHash)
}

export async function createOAuthSigninSession(
  server: Server,
  provider: string,
  redirectURL: string,
  errorURL: string
): Promise<{
  oauthSigninSession: OAuthSigninSession
  oauthSigninSessionSecret: Uint8Array
  state: string
  codeVerifier: string
}> {
  const now = getCurrentTimeSecondPrecision()

  const secret = generateSessionSecret()
  const state = generateOAuthSecret()
  const codeVerifier = generateOAuthSecret()

  const oauthSigninSession: OAuthSigninSession = {
    id: generateItemId(),
    secretHash: hashSessionSecret(secret),
    provider,
    state,
    codeVerifier,
    redirectURL,
    errorURL,
    createdAt: now
  }

  try {
    await server.database.insert("verification", {
      values: {
        id: oauthSigninSession.id,
        action: "oauth_signin",
        secretHash: oauthSigninSession.secretHash,
        identifier: oauthSigninSession.provider,
        state: oauthSigninSession.state,
        codeVerifier: oauthSigninSession.codeVerifier,
        redirectUrl: oauthSigninSession.redirectURL,
        errorUrl: oauthSigninSession.errorURL,
        createdAt: toUnixSeconds(oauthSigninSession.createdAt),
        expiresAt: toUnixSeconds(createVerificationExpiration(oauthSigninSession.createdAt))
      }
    })
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  return { oauthSigninSession, oauthSigninSessionSecret: secret, state, codeVerifier }
}

export async function getOAuthSigninSession(
  server: Server,
  oauthSigninSessionId: string
): Promise<OAuthSigninSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: oauthSigninSessionId,
      action: "oauth_signin",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: [
      "secretHash",
      "identifier",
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

  const oauthSigninSession: OAuthSigninSession = {
    id: oauthSigninSessionId,
    secretHash: record.secretHash!,
    provider: record.identifier!,
    state: record.state,
    codeVerifier: record.codeVerifier,
    redirectURL: record.redirectUrl!,
    errorURL: record.errorUrl!,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return oauthSigninSession
}

export function isOAuthSigninSessionStateExpired(oauthSigninSession: OAuthSigninSession): boolean {
  return Date.now() - oauthSigninSession.createdAt.getTime() >= 10 * 60 * 1000
}

export class InvalidOAuthSigninSessionTokenError extends Error {
  constructor() {
    super("invalid oauth signin session token")
  }
}

export async function validateOAuthSigninSessionToken(
  server: Server,
  oauthSigninSessionToken: string
): Promise<OAuthSigninSession> {
  let oauthSigninSessionId: string
  let oauthSigninSessionSecret: Uint8Array

  try {
    ;({ sessionId: oauthSigninSessionId, sessionSecret: oauthSigninSessionSecret } =
      parseSessionToken(oauthSigninSessionToken))
  } catch {
    throw new InvalidOAuthSigninSessionTokenError()
  }

  let oauthSigninSession: OAuthSigninSession

  try {
    oauthSigninSession = await getOAuthSigninSession(server, oauthSigninSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidOAuthSigninSessionTokenError()
    }

    throw new Error(`failed to get oauth signin session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(oauthSigninSession, oauthSigninSessionSecret)) {
    throw new InvalidOAuthSigninSessionTokenError()
  }

  return oauthSigninSession
}

export const oauthSigninSessionTokenCookieName: string =
  sessionTokenCookieNames.oauthSigninSessionToken

export async function validateRequestOAuthSigninSessionToken(
  server: Server,
  request: Request
): Promise<{ oauthSigninSession: OAuthSigninSession; oauthSigninSessionToken: string }> {
  const oauthSigninSessionToken = getServerCookie(
    server,
    oauthSigninSessionTokenCookieName,
    request
  )

  // The columns only exist with the option.
  if (oauthSigninSessionToken === null || !server.authMethods.oauth) {
    throw new InvalidOAuthSigninSessionTokenError()
  }

  const oauthSigninSession = await validateOAuthSigninSessionToken(server, oauthSigninSessionToken)
  return { oauthSigninSession, oauthSigninSessionToken }
}

export async function consumeOAuthSigninSessionState(
  server: Server,
  oauthSigninSessionId: string,
  state: string
): Promise<void> {
  const count = await server.database.update("verification", {
    where: { id: oauthSigninSessionId, action: "oauth_signin", state },
    set: { state: null, codeVerifier: null }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

function createOAuthSigninSessionCheck(oauthSigninSessionId: string): Check {
  return {
    exists: "verification",
    where: { id: oauthSigninSessionId, action: "oauth_signin" }
  }
}

export async function completeOAuthSignin(
  server: Server,
  oauthSigninSessionId: string,
  oauthAccountId: string,
  userId: string,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens,
  retainedRefreshToken: ReencryptedRefreshToken | null = null
): Promise<{ authSession: AuthSession; authSessionSecret: Uint8Array }> {
  // Changes nothing if the sign-in was cancelled.
  return await createOAuthSigninAuthSession(
    server,
    oauthSigninSessionId,
    userId,
    createOAuthAccountUpdateSteps(
      { id: oauthAccountId, userId },
      oauthUser,
      tokens,
      [createOAuthSigninSessionCheck(oauthSigninSessionId)],
      retainedRefreshToken
    )
  )
}

export async function completeOAuthSigninWithAccountConnection(
  server: Server,
  oauthSigninSession: OAuthSigninSession,
  userId: string,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens
): Promise<{ oauthAccountId: string; authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const oauthAccountId = generateItemId()

  const { authSession, authSessionSecret } = await createOAuthSigninAuthSession(
    server,
    oauthSigninSession.id,
    userId,
    [
      createOAuthAccountInsertStep(
        {
          id: oauthAccountId,
          userId,
          provider: oauthSigninSession.provider,
          providerUserId: oauthUser.id,
          label: oauthUser.label,
          createdAt: getCurrentTimeSecondPrecision()
        },
        tokens,
        [createOAuthSigninSessionCheck(oauthSigninSession.id)]
      ),
      ...createUserNameAndPictureSteps(oauthAccountId, userId, oauthUser)
    ]
  )

  return { oauthAccountId, authSession, authSessionSecret }
}

export async function completeOAuthSigninWithSignup(
  server: Server,
  oauthSigninSession: OAuthSigninSession,
  emailAddress: string | null,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens
): Promise<{ oauthAccountId: string; authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const userId = generateItemId()
  const oauthAccountId = generateItemId()

  const { authSession, authSessionSecret } = await createOAuthSigninAuthSession(
    server,
    oauthSigninSession.id,
    userId,
    [
      {
        insert: "user",
        from: {
          table: "verification",
          where: { id: oauthSigninSession.id, action: "oauth_signin" }
        },
        values: {
          id: userId,
          emailAddress,
          name: oauthUser.name || null,
          picture: oauthUser.picture || null,
          createdAt: toUnixSeconds(now),
          updatedAt: toUnixSeconds(now)
        }
      },
      createOAuthAccountInsertStep(
        {
          id: oauthAccountId,
          userId,
          provider: oauthSigninSession.provider,
          providerUserId: oauthUser.id,
          label: oauthUser.label,
          createdAt: now
        },
        tokens,
        [createOAuthSigninSessionCheck(oauthSigninSession.id)]
      )
    ]
  )

  return { oauthAccountId, authSession, authSessionSecret }
}

async function createOAuthSigninAuthSession(
  server: Server,
  oauthSigninSessionId: string,
  userId: string,
  accountSteps: WriteStep[]
): Promise<{ authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const { authSession, authSessionSecret } = generateAuthSession(server, userId, now)

  const session = { id: oauthSigninSessionId, action: "oauth_signin" }

  let count: number | undefined

  try {
    const results = await server.database.transaction([
      createSigninMethodLockStep(userId),
      // Without the session, the steps below change nothing.
      ...(server.passkeyOnlyTables
        ? [
            {
              delete: "verification",
              where: session,
              when: [{ exists: "user", where: { id: userId, passkeyOnly: true } }]
            } as const
          ]
        : []),
      ...accountSteps,
      {
        insert: "session",
        ...createAuthSessionInsertInput(server, authSession, [
          createOAuthSigninSessionCheck(oauthSigninSessionId)
        ]),
        result: "count"
      },
      { delete: "verification", where: session }
    ])

    count = results.at(-2)
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete oauth signin: ${String(error)}`)
  }

  if (count === undefined || count < 1) {
    throw new ItemNotFoundError()
  }

  return { authSession, authSessionSecret }
}

export async function deleteOAuthSigninSession(
  server: Server,
  oauthSigninSessionId: string
): Promise<void> {
  await deleteVerification(server, oauthSigninSessionId, ["oauth_signin"])
}
