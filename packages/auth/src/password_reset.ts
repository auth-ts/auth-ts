import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionInsertInput, generateAuthSession } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { type Check, DatabaseConstraintError, parent } from "./database_adapter"
import { generateEmailCode } from "./email_code"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { argon2idKey, generateHashingSalt } from "./hashing"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import { generateItemId } from "./random"
import type { Server, SharedServer } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createNotPasskeyOnlyCondition, createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createTwoFactorVerificationSessionsDeletionSteps } from "./two_factor"
import { hashUserPassword } from "./user"
import {
  createPasswordResetTwoFactorInsertStep,
  createTwoFactorVerifiedCondition,
  createUserActionsDeletionStep,
  createVerificationDeletionStep,
  createVerificationExpiration,
  deleteVerification,
  getPasswordResetMethod,
  insertUserCodeVerification,
  type PasswordResetAction,
  passwordResetActions
} from "./verification"

export interface PasswordResetSession {
  id: string
  userId: string
  secretHash: Uint8Array
  // The code was sent by email or text, so only one pair is set.
  emailCodeHash: Uint8Array | null
  emailCodeSalt: Uint8Array | null
  phoneCodeHash: Uint8Array | null
  phoneCodeSalt: Uint8Array | null
  // The address the code was sent to must not be shown.
  startedWithUsername: boolean
  identityVerified: boolean
  twoFactorVerified: boolean
  createdAt: Date
}

// Only looked up for the action that saves the new password. Null if the user is gone.
interface PasswordResetUser {
  user?: { twoFactorEnabled?: boolean } | null
}

function compareSecretAgainstHash(
  passwordResetSession: PasswordResetSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), passwordResetSession.secretHash)
}

export async function hashPasswordResetEmailCode(
  server: Server,
  emailCode: string,
  salt: Uint8Array
): Promise<Uint8Array> {
  await server.cpuIntensiveSemaphore.acquire()

  try {
    return await argon2idKey(emailCode, salt)
  } finally {
    server.cpuIntensiveSemaphore.release()
  }
}

export async function createPasswordResetFromUserEmailAddress(
  server: Server,
  userId: string,
  userEmailAddress: string,
  startedWithUsername: boolean
): Promise<{
  passwordResetSession: PasswordResetSession
  passwordResetSessionSecret: Uint8Array
  emailCode: string
}> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const action: PasswordResetAction = startedWithUsername
    ? "username_password_reset"
    : "password_reset"

  const emailCode = generateEmailCode()
  const emailCodeSalt = generateHashingSalt()
  const emailCodeHash = await hashPasswordResetEmailCode(server, emailCode, emailCodeSalt)

  await insertUserCodeVerification(
    server,
    userId,
    { emailAddress: userEmailAddress },
    {
      id,
      action,
      secretHash,
      codeHash: emailCodeHash,
      codeSalt: emailCodeSalt,
      createdAt: toUnixSeconds(now),
      expiresAt: toUnixSeconds(createVerificationExpiration(now))
    }
  )

  const passwordResetSession: PasswordResetSession = {
    id,
    userId,
    secretHash,
    emailCodeHash,
    emailCodeSalt,
    phoneCodeHash: null,
    phoneCodeSalt: null,
    startedWithUsername,
    identityVerified: false,
    twoFactorVerified: false,
    createdAt: now
  }

  return { passwordResetSession, passwordResetSessionSecret: secret, emailCode }
}

export async function createPasswordResetFromUserPhoneNumber(
  server: Server,
  userId: string,
  userPhoneNumber: string,
  startedWithUsername: boolean
): Promise<{
  passwordResetSession: PasswordResetSession
  passwordResetSessionSecret: Uint8Array
  phoneCode: string
}> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const action: PasswordResetAction = startedWithUsername
    ? "username_phone_number_password_reset"
    : "phone_number_password_reset"

  const phoneCode = generatePhoneCode()
  const phoneCodeSalt = generateHashingSalt()
  const phoneCodeHash = await hashPhoneCode(server, phoneCode, phoneCodeSalt)

  await insertUserCodeVerification(
    server,
    userId,
    { phoneNumber: userPhoneNumber },
    {
      id,
      action,
      secretHash,
      codeHash: phoneCodeHash,
      codeSalt: phoneCodeSalt,
      createdAt: toUnixSeconds(now),
      expiresAt: toUnixSeconds(createVerificationExpiration(now))
    }
  )

  const passwordResetSession: PasswordResetSession = {
    id,
    userId,
    secretHash,
    phoneCodeHash,
    phoneCodeSalt,
    emailCodeHash: null,
    emailCodeSalt: null,
    startedWithUsername,
    identityVerified: false,
    twoFactorVerified: false,
    createdAt: now
  }

  return { passwordResetSession, passwordResetSessionSecret: secret, phoneCode }
}

export async function getPasswordReset(
  server: Server,
  passwordResetSessionId: string,
  withUser = false
): Promise<PasswordResetSession & PasswordResetUser> {
  const record = await server.database.findOne("verification", {
    where: {
      id: passwordResetSessionId,
      action: { in: passwordResetActions },
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: [
      "userId",
      "secretHash",
      "identityVerified",
      "createdAt",
      "action",
      "codeHash",
      "codeSalt"
    ],
    include: {
      twoFactor: {
        table: "verification",
        where: createTwoFactorVerifiedCondition(passwordResetSessionId),
        select: ["id"]
      },
      ...(withUser && {
        user: {
          table: "user",
          where: { id: parent("userId") },
          select: server.twoFactor ? ["twoFactorEnabled"] : []
        }
      })
    }
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const action = record.action as PasswordResetAction

  const startedWithUsername =
    action === "username_password_reset" || action === "username_phone_number_password_reset"

  const sentByEmail = getPasswordResetMethod(action) === "email_code"

  return {
    id: passwordResetSessionId,
    userId: record.userId!,
    secretHash: record.secretHash!,
    emailCodeHash: sentByEmail ? record.codeHash : null,
    emailCodeSalt: sentByEmail ? record.codeSalt : null,
    phoneCodeHash: sentByEmail ? null : record.codeHash,
    phoneCodeSalt: sentByEmail ? null : record.codeSalt,
    startedWithUsername,
    identityVerified: record.identityVerified,
    twoFactorVerified: server.twoFactor && record.twoFactor !== null,
    createdAt: fromUnixSeconds(record.createdAt),
    ...(withUser && { user: record.user })
  }
}

export async function getPasswordResetUserEmailAddress(
  server: SharedServer,
  passwordResetSessionId: string
): Promise<string> {
  const record = await server.database.findOne("verification", {
    where: { id: passwordResetSessionId, action: { in: passwordResetActions } },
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

export async function getPasswordResetUserPhoneNumber(
  server: SharedServer,
  passwordResetSessionId: string
): Promise<string> {
  const record = await server.database.findOne("verification", {
    where: { id: passwordResetSessionId, action: { in: passwordResetActions } },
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

export class InvalidPasswordResetTokenError extends Error {
  constructor() {
    super("invalid password reset session token")
  }
}

export async function validatePasswordResetToken(
  server: Server,
  passwordResetSessionToken: string,
  withUser = false
): Promise<PasswordResetSession & PasswordResetUser> {
  let passwordResetSessionId: string
  let passwordResetSessionSecret: Uint8Array

  try {
    ;({ sessionId: passwordResetSessionId, sessionSecret: passwordResetSessionSecret } =
      parseSessionToken(passwordResetSessionToken))
  } catch {
    throw new InvalidPasswordResetTokenError()
  }

  let passwordResetSession

  try {
    passwordResetSession = await getPasswordReset(server, passwordResetSessionId, withUser)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPasswordResetTokenError()
    }

    throw new Error(`failed to get password reset session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(passwordResetSession, passwordResetSessionSecret)) {
    throw new InvalidPasswordResetTokenError()
  }

  return passwordResetSession
}

export const passwordResetSessionTokenCookieName: string =
  sessionTokenCookieNames.passwordResetSessionToken

export async function validateRequestPasswordResetToken(
  server: Server,
  request: Request
): Promise<{ passwordResetSession: PasswordResetSession; passwordResetSessionToken: string }> {
  const passwordResetSessionToken = getServerCookie(
    server,
    passwordResetSessionTokenCookieName,
    request
  )

  // The columns only exist with the option.
  if (passwordResetSessionToken === null || !server.authMethods.password) {
    throw new InvalidPasswordResetTokenError()
  }

  const passwordResetSession = await validatePasswordResetToken(server, passwordResetSessionToken)
  return { passwordResetSession, passwordResetSessionToken }
}

export async function setPasswordResetSessionAsUserIdentityVerified(
  server: Server,
  passwordResetSessionId: string,
  userId: string,
  verificationMethod: "email_code" | "phone_code"
): Promise<{ twoFactorVerified: boolean }> {
  const where = { id: passwordResetSessionId, action: { in: passwordResetActions } }
  const set = { identityVerified: true }

  if (!server.twoFactor) {
    const count = await server.database.update("verification", { where, set })

    if (count < 1) {
      throw new ItemNotFoundError()
    }

    return { twoFactorVerified: false }
  }

  const [, , count, twoFactorCount] = await server.database.transaction([
    // A change of the methods ends resets that got this far, so it has to see this one.
    createSigninMethodLockStep(userId),
    // For someone with only this method, another code to the same address or number would prove
    // nothing new. Anyone with another method has something better to show.
    createPasswordResetTwoFactorInsertStep(
      passwordResetSessionId,
      { userId, identityVerified: false },
      [
        { exists: "user", where: { id: userId, twoFactorEnabled: true } },
        { exists: "twoFactor", where: { userId, method: verificationMethod } },
        { missing: "twoFactor", where: { userId, method: { not: verificationMethod } } }
      ]
    ),
    { update: "verification", where, set, result: "count" },
    {
      count: "verification",
      where: { targetId: passwordResetSessionId, action: "password_reset_two_factor" }
    }
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return { twoFactorVerified: twoFactorCount > 0 }
}

export async function completePasswordReset(
  server: Server,
  passwordResetSessionId: string,
  userId: string,
  newUserPassword: string
): Promise<{
  authSession: AuthSession
  authSessionSecret: Uint8Array
  userEmailAddress: string | null
}> {
  const newUserPasswordSalt = generateHashingSalt()
  const newUserPasswordHash = await hashUserPassword(server, newUserPassword, newUserPasswordSalt)

  // After hashing, which takes a while.
  const now = getCurrentTimeSecondPrecision()

  const { authSession, authSessionSecret } = generateAuthSession(server, userId, now)

  const where = {
    id: passwordResetSessionId,
    action: { in: passwordResetActions },
    userId,
    identityVerified: true
  }

  const verified: Check[] = [
    { exists: "verification", where },
    ...(server.twoFactor
      ? [
          {
            anyOf: [
              [
                {
                  exists: "verification",
                  where: createTwoFactorVerifiedCondition(passwordResetSessionId)
                }
              ],
              [{ exists: "user", where: { id: userId, twoFactorEnabled: false } }]
            ]
          } as const
        ]
      : [])
  ]

  const user = { id: userId, ...createNotPasskeyOnlyCondition(server) }
  const when: Check[] = [{ exists: "session", where: { id: authSession.id } }]

  let count
  let updatedUser

  try {
    ;[count, updatedUser] = await server.database.transaction([
      {
        update: "user",
        where: user,
        when: verified,
        set: {
          passwordHash: newUserPasswordHash,
          passwordSalt: newUserPasswordSalt,
          updatedAt: { max: toUnixSeconds(now) }
        },
        result: "count"
      },
      {
        findOne: "user",
        where: { id: userId },
        select: server.emailAddressColumn ? ["emailAddress"] : ["id"]
      },
      {
        insert: "session",
        ...createAuthSessionInsertInput(server, authSession, verified),
        from: { table: "user", where: user }
      },
      ...createTwoFactorVerificationSessionsDeletionSteps(server, userId, when),
      createUserActionsDeletionStep(userId, null, when),
      createVerificationDeletionStep(where, when)
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete password reset: ${String(error)}`)
  }

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return { authSession, authSessionSecret, userEmailAddress: updatedUser?.emailAddress ?? null }
}

export async function deletePasswordResetSession(
  server: Server,
  passwordResetSessionId: string
): Promise<void> {
  await deleteVerification(server, passwordResetSessionId, passwordResetActions)
}
