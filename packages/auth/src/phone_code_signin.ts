import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionInsertInput, generateAuthSession } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { DatabaseConstraintError, parent } from "./database_adapter"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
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

export interface PhoneCodeSigninSession {
  id: string
  userId: string
  secretHash: Uint8Array
  phoneCodeHash: Uint8Array
  phoneCodeSalt: Uint8Array
  createdAt: Date
}

function compareSecretAgainstHash(
  phoneCodeSigninSession: PhoneCodeSigninSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), phoneCodeSigninSession.secretHash)
}

export async function createPhoneCodeSigninSessionFromUserPhoneNumber(
  server: Server,
  userId: string,
  userPhoneNumber: string
): Promise<{
  phoneCodeSigninSession: PhoneCodeSigninSession
  phoneCodeSigninSessionSecret: Uint8Array
  phoneCode: string
}> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const phoneCode = generatePhoneCode()
  const phoneCodeSalt = generateHashingSalt()
  const phoneCodeHash = await hashPhoneCode(server, phoneCode, phoneCodeSalt)

  await insertUserCodeVerification(
    server,
    userId,
    { phoneNumber: userPhoneNumber },
    {
      id,
      action: "phone_code_signin",
      secretHash,
      codeHash: phoneCodeHash,
      codeSalt: phoneCodeSalt,
      createdAt: toUnixSeconds(now),
      expiresAt: toUnixSeconds(createVerificationExpiration(now))
    }
  )

  const phoneCodeSigninSession: PhoneCodeSigninSession = {
    id,
    userId,
    secretHash,
    phoneCodeHash,
    phoneCodeSalt,
    createdAt: now
  }

  return { phoneCodeSigninSession, phoneCodeSigninSessionSecret: secret, phoneCode }
}

export async function getPhoneCodeSigninSession(
  server: Server,
  phoneCodeSigninSessionId: string
): Promise<PhoneCodeSigninSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: phoneCodeSigninSessionId,
      action: "phone_code_signin",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["userId", "secretHash", "codeHash", "codeSalt", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const phoneCodeSigninSession: PhoneCodeSigninSession = {
    id: phoneCodeSigninSessionId,
    userId: record.userId!,
    secretHash: record.secretHash!,
    phoneCodeHash: record.codeHash!,
    phoneCodeSalt: record.codeSalt!,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return phoneCodeSigninSession
}

export async function getPhoneCodeSigninSessionUserPhoneNumber(
  server: SharedServer,
  phoneCodeSigninSessionId: string
): Promise<string> {
  const record = await server.database.findOne("verification", {
    where: { id: phoneCodeSigninSessionId, action: "phone_code_signin" },
    select: ["id"],
    include: {
      user: {
        table: "user",
        where: { id: parent("userId") },
        select: server.phoneNumber ? ["phoneNumber"] : []
      }
    }
  })

  const phoneNumber = record?.user?.phoneNumber ?? null

  if (phoneNumber === null) {
    throw new ItemNotFoundError()
  }

  return phoneNumber
}

export class InvalidPhoneCodeSigninSessionTokenError extends Error {
  constructor() {
    super("invalid phone code signin session token")
  }
}

export async function validatePhoneCodeSigninSessionToken(
  server: Server,
  phoneCodeSigninSessionToken: string
): Promise<PhoneCodeSigninSession> {
  let phoneCodeSigninSessionId: string
  let phoneCodeSigninSessionSecret: Uint8Array

  try {
    ;({ sessionId: phoneCodeSigninSessionId, sessionSecret: phoneCodeSigninSessionSecret } =
      parseSessionToken(phoneCodeSigninSessionToken))
  } catch {
    throw new InvalidPhoneCodeSigninSessionTokenError()
  }

  let phoneCodeSigninSession: PhoneCodeSigninSession

  try {
    phoneCodeSigninSession = await getPhoneCodeSigninSession(server, phoneCodeSigninSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPhoneCodeSigninSessionTokenError()
    }

    throw new Error(`failed to get phone code signin session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(phoneCodeSigninSession, phoneCodeSigninSessionSecret)) {
    throw new InvalidPhoneCodeSigninSessionTokenError()
  }

  return phoneCodeSigninSession
}

export const phoneCodeSigninSessionTokenCookieName: string =
  sessionTokenCookieNames.phoneCodeSigninSessionToken

export async function validateRequestPhoneCodeSigninSessionToken(
  server: Server,
  request: Request
): Promise<{
  phoneCodeSigninSession: PhoneCodeSigninSession
  phoneCodeSigninSessionToken: string
}> {
  const phoneCodeSigninSessionToken = getServerCookie(
    server,
    phoneCodeSigninSessionTokenCookieName,
    request
  )

  // The columns only exist with the option.
  if (phoneCodeSigninSessionToken === null || !server.authMethods.signinCode) {
    throw new InvalidPhoneCodeSigninSessionTokenError()
  }

  const phoneCodeSigninSession = await validatePhoneCodeSigninSessionToken(
    server,
    phoneCodeSigninSessionToken
  )

  return { phoneCodeSigninSession, phoneCodeSigninSessionToken }
}

export async function completePhoneCodeSigninSession(
  server: Server,
  phoneCodeSigninSessionId: string,
  userId: string
): Promise<{ authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const { authSession, authSessionSecret } = generateAuthSession(server, userId, now)

  const lockSteps = createPasskeyOnlyLockSteps(server, userId)
  const session = { id: phoneCodeSigninSessionId, action: "phone_code_signin" }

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

    throw new Error(`failed to complete phone code signin session: ${String(error)}`)
  }

  if (count === undefined || count < 1) {
    throw new ItemNotFoundError()
  }

  return { authSession, authSessionSecret }
}

export async function deletePhoneCodeSigninSession(
  server: Server,
  phoneCodeSigninSessionId: string
): Promise<void> {
  await deleteVerification(server, phoneCodeSigninSessionId, ["phone_code_signin"])
}
