import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionInsertInput, generateAuthSession } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { DatabaseConstraintError, parent } from "./database_adapter"
import { generateEmailCode, hashEmailCode } from "./email_code"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import { generateItemId } from "./random"
import type { Server, SharedServer } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createNotPasskeyOnlyCondition, createPasskeyOnlyLockSteps } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createVerificationExpiration,
  deleteVerification,
  insertUserCodeVerification
} from "./verification"

export interface EmailCodeSigninSession {
  id: string
  userId: string
  secretHash: Uint8Array
  emailCodeHash: Uint8Array
  emailCodeSalt: Uint8Array
  createdAt: Date
}

function compareSecretAgainstHash(
  emailCodeSigninSession: EmailCodeSigninSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), emailCodeSigninSession.secretHash)
}

export async function createEmailCodeSigninSessionFromUserEmailAddress(
  server: Server,
  userId: string,
  userEmailAddress: string
): Promise<{
  emailCodeSigninSession: EmailCodeSigninSession
  emailCodeSigninSessionSecret: Uint8Array
  emailCode: string
}> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const emailCode = generateEmailCode()
  const emailCodeSalt = generateHashingSalt()
  const emailCodeHash = await hashEmailCode(server, emailCode, emailCodeSalt)

  await insertUserCodeVerification(
    server,
    userId,
    { emailAddress: userEmailAddress },
    {
      id,
      action: "email_code_signin",
      secretHash,
      codeHash: emailCodeHash,
      codeSalt: emailCodeSalt,
      createdAt: toUnixSeconds(now),
      expiresAt: toUnixSeconds(createVerificationExpiration(now))
    }
  )

  const emailCodeSigninSession: EmailCodeSigninSession = {
    id,
    userId,
    secretHash,
    emailCodeHash,
    emailCodeSalt,
    createdAt: now
  }

  return { emailCodeSigninSession, emailCodeSigninSessionSecret: secret, emailCode }
}

export async function getEmailCodeSigninSession(
  server: Server,
  emailCodeSigninSessionId: string
): Promise<EmailCodeSigninSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: emailCodeSigninSessionId,
      action: "email_code_signin",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["userId", "secretHash", "codeHash", "codeSalt", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const emailCodeSigninSession: EmailCodeSigninSession = {
    id: emailCodeSigninSessionId,
    userId: record.userId!,
    secretHash: record.secretHash!,
    emailCodeHash: record.codeHash!,
    emailCodeSalt: record.codeSalt!,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return emailCodeSigninSession
}

export async function getEmailCodeSigninSessionUserEmailAddress(
  server: SharedServer,
  emailCodeSigninSessionId: string
): Promise<string> {
  const record = await server.database.findOne("verification", {
    where: { id: emailCodeSigninSessionId, action: "email_code_signin" },
    select: ["id"],
    include: {
      user: {
        table: "user",
        where: { id: parent("userId") },
        select: server.emailAddressColumn ? ["emailAddress"] : []
      }
    }
  })

  const emailAddress = record?.user?.emailAddress ?? null

  if (emailAddress === null) {
    throw new ItemNotFoundError()
  }

  return emailAddress
}

export class InvalidEmailCodeSigninSessionTokenError extends Error {
  constructor() {
    super("invalid email code signin session token")
  }
}

export async function validateEmailCodeSigninSessionToken(
  server: Server,
  emailCodeSigninSessionToken: string
): Promise<EmailCodeSigninSession> {
  let emailCodeSigninSessionId: string
  let emailCodeSigninSessionSecret: Uint8Array

  try {
    ;({ sessionId: emailCodeSigninSessionId, sessionSecret: emailCodeSigninSessionSecret } =
      parseSessionToken(emailCodeSigninSessionToken))
  } catch {
    throw new InvalidEmailCodeSigninSessionTokenError()
  }

  let emailCodeSigninSession: EmailCodeSigninSession

  try {
    emailCodeSigninSession = await getEmailCodeSigninSession(server, emailCodeSigninSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidEmailCodeSigninSessionTokenError()
    }

    throw new Error(`failed to get email code signin session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(emailCodeSigninSession, emailCodeSigninSessionSecret)) {
    throw new InvalidEmailCodeSigninSessionTokenError()
  }

  return emailCodeSigninSession
}

export const emailCodeSigninSessionTokenCookieName: string =
  sessionTokenCookieNames.emailCodeSigninSessionToken

export async function validateRequestEmailCodeSigninSessionToken(
  server: Server,
  request: Request
): Promise<{
  emailCodeSigninSession: EmailCodeSigninSession
  emailCodeSigninSessionToken: string
}> {
  const emailCodeSigninSessionToken = getServerCookie(
    server,
    emailCodeSigninSessionTokenCookieName,
    request
  )

  // The columns only exist with the option.
  if (emailCodeSigninSessionToken === null || !server.authMethods.signinCode) {
    throw new InvalidEmailCodeSigninSessionTokenError()
  }

  const emailCodeSigninSession = await validateEmailCodeSigninSessionToken(
    server,
    emailCodeSigninSessionToken
  )

  return { emailCodeSigninSession, emailCodeSigninSessionToken }
}

export async function completeEmailCodeSigninSession(
  server: Server,
  emailCodeSigninSessionId: string,
  userId: string
): Promise<{ authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const { authSession, authSessionSecret } = generateAuthSession(server, userId, now)

  const lockSteps = createPasskeyOnlyLockSteps(server, userId)
  const session = { id: emailCodeSigninSessionId, action: "email_code_signin" }

  let count: number | undefined

  try {
    const results = await server.database.transaction([
      ...lockSteps,
      {
        insert: "session",
        ...createAuthSessionInsertInput(server, authSession, [
          { exists: "verification", where: { ...session, userId } }
        ]),
        from: { table: "user", where: { id: userId, ...createNotPasskeyOnlyCondition(server) } },
        result: "count"
      },
      { delete: "verification", where: session }
    ])

    count = results[lockSteps.length]
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete email code signin session: ${String(error)}`)
  }

  if (count === undefined || count < 1) {
    throw new ItemNotFoundError()
  }

  return { authSession, authSessionSecret }
}

export async function deleteEmailCodeSigninSession(
  server: Server,
  emailCodeSigninSessionId: string
): Promise<void> {
  await deleteVerification(server, emailCodeSigninSessionId, ["email_code_signin"])
}
