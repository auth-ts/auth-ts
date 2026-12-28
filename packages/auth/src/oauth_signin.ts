import { sessionTokenCookieNames } from "./action_definitions"
import { type Session, createSessionInsertInput, generateSession } from "./session"
import {
  DatabaseConstraintError,
  type Check,
  type DatabaseRecords,
  inserted,
  type InsertStep,
  type SilentWriteStep,
  type Where
} from "./database_adapter"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateOAuthSecret } from "./oauth"
import type { OAuthUser } from "./oauth"
import {
  createNewOAuthAccountCondition,
  createOAuthAccountInsertStep,
  createOAuthAccountUpdateSteps,
  createUserNameAndPictureSteps,
  type NewOAuthAccount,
  type ReencryptedRefreshToken
} from "./oauth_account"
import type { EncryptedOAuthTokens } from "./oauth_token_encryption"
import { createId, createIdResult, insertRecord } from "./ids"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, validateFlowSessionToken } from "./session_token"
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

  const oauthSigninSession = {
    secretHash: hashSessionSecret(secret),
    provider,
    state,
    codeVerifier,
    redirectURL,
    errorURL,
    createdAt: now
  }

  let id

  try {
    id = await insertRecord(server, "verification", {
      values: {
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

  return {
    oauthSigninSession: { ...oauthSigninSession, id: id! },
    oauthSigninSessionSecret: secret,
    state,
    codeVerifier
  }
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
  return await validateFlowSessionToken(server, oauthSigninSessionToken, {
    getSession: getOAuthSigninSession,
    invalidTokenError: InvalidOAuthSigninSessionTokenError,
    label: "oauth signin session"
  })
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
): Promise<{ session: Session; sessionSecret: Uint8Array }> {
  // Changes nothing if the sign-in was cancelled.
  const { session, sessionSecret } = await createSessionFromOAuthSignin(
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

  return { session, sessionSecret }
}

export async function completeOAuthSigninWithAccountConnection(
  server: Server,
  oauthSigninSession: OAuthSigninSession,
  userId: string,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens
): Promise<{ oauthAccountId: string; session: Session; sessionSecret: Uint8Array }> {
  const oauthAccount = createNewOAuthAccount(
    server,
    oauthSigninSession,
    userId,
    oauthUser,
    getCurrentTimeSecondPrecision()
  )

  const when = [createOAuthSigninSessionCheck(oauthSigninSession.id)]

  const { session, sessionSecret, accountResults } = await createSessionFromOAuthSignin(
    server,
    oauthSigninSession.id,
    userId,
    [
      {
        ...createOAuthAccountInsertStep(oauthAccount, tokens, when),
        ...createIdResult(oauthAccount.id)
      },
      ...createUserNameAndPictureSteps(
        createNewOAuthAccountCondition(oauthAccount),
        userId,
        oauthUser,
        oauthAccount.id === null ? when : []
      )
    ]
  )

  return { oauthAccountId: oauthAccount.id ?? accountResults[0]!, session, sessionSecret }
}

export async function completeOAuthSigninWithSignup(
  server: Server,
  oauthSigninSession: OAuthSigninSession,
  emailAddress: string | null,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens
): Promise<{ oauthAccountId: string; session: Session; sessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const userId = createId(server, "user")
  const oauthAccount = createNewOAuthAccount(server, oauthSigninSession, userId, oauthUser, now)

  const user = {
    emailAddress,
    name: oauthUser.name || null,
    picture: oauthUser.picture || null,
    createdAt: toUnixSeconds(now),
    updatedAt: toUnixSeconds(now)
  }

  if (userId === null) {
    return await createDatabaseIdUserFromOAuthSignin(
      server,
      oauthSigninSession,
      user,
      oauthAccount,
      tokens,
      now
    )
  }

  const { session, sessionSecret, accountResults } = await createSessionFromOAuthSignin(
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
        values: { id: userId, ...user }
      },
      {
        ...createOAuthAccountInsertStep(oauthAccount, tokens, [
          createOAuthSigninSessionCheck(oauthSigninSession.id)
        ]),
        ...createIdResult(oauthAccount.id)
      }
    ]
  )

  return { oauthAccountId: oauthAccount.id ?? accountResults[1]!, session, sessionSecret }
}

function createNewOAuthAccount(
  server: Server,
  { provider }: OAuthSigninSession,
  userId: string | null,
  { id: providerUserId, label }: OAuthUser,
  createdAt: Date
): NewOAuthAccount {
  return {
    id: createId(server, "oauthAccount"),
    userId,
    provider,
    providerUserId,
    label,
    createdAt
  }
}

// The database makes the ID of the user, so it isn't known until the transaction is done. The email
// address finds the user, and so does the provider's account after that. Both could also be there
// already, so every step needs the same sign-in as the one that inserts the user. Inserting a second
// one is an error, which undoes everything.
async function createDatabaseIdUserFromOAuthSignin(
  server: Server,
  oauthSigninSession: OAuthSigninSession,
  user: Pick<DatabaseRecords["user"], "emailAddress" | "createdAt" | "updatedAt">,
  oauthAccount: NewOAuthAccount,
  tokens: EncryptedOAuthTokens,
  now: Date
): Promise<{ oauthAccountId: string; session: Session; sessionSecret: Uint8Array }> {
  const { session, sessionSecret } = generateSession(server, null, now)

  const signinSession: Where<"verification", never> = {
    id: oauthSigninSession.id,
    action: "oauth_signin",
    secretHash: oauthSigninSession.secretHash,
    identifier: oauthSigninSession.provider,
    expiresAt: { gt: toUnixSeconds(now) }
  }

  const from = { table: "verification", where: signinSession } as const
  const when: Check[] = [{ exists: "verification", where: signinSession }]
  const { emailAddress } = user
  const { provider, providerUserId } = oauthAccount

  const accountStep = createOAuthAccountInsertStep(oauthAccount, tokens, when, { emailAddress })
  const sessionInput = createSessionInsertInput(server, session, when, { emailAddress })

  let ids

  try {
    ids = await server.database.transaction([
      { insert: "user", from, values: user, result: "id" },
      // Without an email address, nothing finds a new user. Each step then reads what the one before
      // it inserted, so nothing can be between them.
      ...(emailAddress === null
        ? ([
            {
              insert: "oauthAccount",
              from,
              values: { ...accountStep.values, userId: inserted("user", "id") },
              result: "id"
            },
            {
              insert: "session",
              from,
              values: {
                ...sessionInput.values,
                userId: inserted("oauthAccount", "userId", { provider, providerUserId })
              },
              result: "id"
            },
            {
              delete: "verification",
              where: signinSession,
              when: [
                {
                  exists: "oauthAccount",
                  where: {
                    provider,
                    providerUserId,
                    userId: inserted("session", "userId", { secretHash: session.secretHash })
                  }
                }
              ]
            }
          ] as const)
        : ([
            { ...accountStep, result: "id" },
            { insert: "session", ...sessionInput, result: "id" },
            { delete: "verification", where: signinSession }
          ] as const))
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete oauth signup: ${String(error)}`)
  }

  const [userId, oauthAccountId, sessionId] = ids

  if (userId === null || oauthAccountId === null || sessionId === null) {
    throw new ItemNotFoundError()
  }

  return { oauthAccountId, session: { ...session, id: sessionId, userId }, sessionSecret }
}

async function createSessionFromOAuthSignin(
  server: Server,
  oauthSigninSessionId: string,
  userId: string,
  accountSteps: (SilentWriteStep | InsertStep<"user"> | InsertStep<"oauthAccount">)[]
): Promise<{
  session: Session
  sessionSecret: Uint8Array
  // Only has the IDs that the database made.
  accountResults: (string | undefined)[]
}> {
  const now = getCurrentTimeSecondPrecision()

  const { session, sessionSecret } = generateSession(server, userId, now)

  const signinSession = { id: oauthSigninSessionId, action: "oauth_signin" }

  let results

  try {
    results = await server.database.transaction([
      createSigninMethodLockStep(userId),
      // Without the session, the steps below change nothing.
      ...(server.passkeyOnlyTables
        ? [
            {
              delete: "verification",
              where: signinSession,
              when: [{ exists: "user", where: { id: userId, passkeyOnly: true } }]
            } as const
          ]
        : []),
      ...accountSteps,
      {
        insert: "session",
        ...createSessionInsertInput(server, session, [
          createOAuthSigninSessionCheck(oauthSigninSessionId)
        ]),
        result: "id"
      },
      { delete: "verification", where: signinSession }
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete oauth signin: ${String(error)}`)
  }

  const id = results.at(-2) as string | null

  if (id === null) {
    throw new ItemNotFoundError()
  }

  return {
    session: { ...session, id, userId },
    sessionSecret,
    accountResults: results.slice(-2 - accountSteps.length, -2) as (string | undefined)[]
  }
}

export async function deleteOAuthSigninSession(
  server: Server,
  oauthSigninSessionId: string
): Promise<void> {
  await deleteVerification(server, oauthSigninSessionId, ["oauth_signin"])
}
