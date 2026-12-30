import { sessionTokenCookieNames } from "./action_definitions"
import {
  createNewSessionCondition,
  type Session,
  createSessionInsertInput,
  generateSession
} from "./session"
import { createPasskeyOnlyCondition, createTwoFactorCondition } from "./account_requirements"
import { type Check, DatabaseConstraintError, parent } from "./database_adapter"
import { generateEmailCode } from "./email_code"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { createIdResult } from "./ids"
import { argon2idKey, generateHashingSalt } from "./hashing"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import type { Server, SharedServer } from "./server"
import { getServerCookie } from "./cookies"
import {
  compareSecretAgainstHash,
  generateSessionSecret,
  hashSessionSecret,
  parseSessionToken
} from "./session_token"
import { createSigninMethodLockStep } from "./signin_method"
import { createTwoFactorVerificationSessionsDeletionStep } from "./two_factor"
import { hashUserPassword } from "./user"
import {
  createPasswordResetTwoFactorInsertStep,
  createTwoFactorVerifiedCondition,
  createUserActionsDeletionStep,
  createVerificationDeletionStep,
  createVerificationTimes,
  deleteVerification,
  getPasswordResetMethod,
  insertUserCodeVerification,
  type PasswordResetAction,
  passwordResetActions,
  replaceSingletonVerifications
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
  user?: { twoFactorEnabled: boolean } | null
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
  const now = new Date()

  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const action: PasswordResetAction = startedWithUsername
    ? "username_password_reset"
    : "password_reset"

  const emailCode = generateEmailCode()
  const emailCodeSalt = generateHashingSalt()
  const emailCodeHash = await hashPasswordResetEmailCode(server, emailCode, emailCodeSalt)

  const id = await insertUserCodeVerification(
    server,
    userId,
    { emailAddress: userEmailAddress },
    {
      action,
      secretHash,
      codeHash: emailCodeHash,
      codeSalt: emailCodeSalt,
      ...createVerificationTimes(now)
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
  const now = new Date()

  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const action: PasswordResetAction = startedWithUsername
    ? "username_phone_number_password_reset"
    : "phone_number_password_reset"

  const phoneCode = generatePhoneCode()
  const phoneCodeSalt = generateHashingSalt()
  const phoneCodeHash = await hashPhoneCode(server, phoneCode, phoneCodeSalt)

  const id = await insertUserCodeVerification(
    server,
    userId,
    { phoneNumber: userPhoneNumber },
    {
      action,
      secretHash,
      codeHash: phoneCodeHash,
      codeSalt: phoneCodeSalt,
      ...createVerificationTimes(now)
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
      expiresAt: { gt: new Date() }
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
      }),
      ...(!server.twoFactor && {
        twoFactorUser: {
          table: "user",
          where: { id: parent("userId"), ...createTwoFactorCondition(server, true) },
          select: ["id"]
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
  const { user, twoFactorUser = null } = record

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
    // Without the option, it only means something for an account that needs a second step.
    twoFactorVerified: record.twoFactor !== null && (server.twoFactor || twoFactorUser !== null),
    createdAt: record.createdAt,
    ...(withUser && {
      user: user ? { twoFactorEnabled: user.twoFactorEnabled ?? twoFactorUser !== null } : null
    })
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
  const set = { identityVerified: true, updatedAt: { max: new Date() } }

  if (!server.twoFactor) {
    const enrolled = { id: userId, ...createTwoFactorCondition(server, true) }
    const when: Check[] = [{ missing: "user", where: enrolled }]

    if ((await server.database.update("verification", { where, when, set })) > 0) {
      return { twoFactorVerified: false }
    }

    // The table with the methods only has to exist if someone has one.
    if ((await server.database.count("user", { where: enrolled })) < 1) {
      throw new ItemNotFoundError()
    }
  }

  const [, , count, twoFactorCount] = await replaceSingletonVerifications(server, [
    // A change of the methods ends resets that got this far, so it has to see this one.
    createSigninMethodLockStep(userId),
    // For someone with only this method, another code to the same address or number would prove
    // nothing new. Anyone with another method has something better to show.
    createPasswordResetTwoFactorInsertStep(
      server,
      passwordResetSessionId,
      { userId, identityVerified: false },
      [
        { exists: "user", where: { id: userId, ...createTwoFactorCondition(server, true) } },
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
  session: Session
  sessionSecret: Uint8Array
  userEmailAddress: string | null
}> {
  const newUserPasswordSalt = generateHashingSalt()
  const newUserPasswordHash = await hashUserPassword(server, newUserPassword, newUserPasswordSalt)

  // After hashing, which takes a while.
  const now = new Date()

  const { session, sessionSecret } = generateSession(server, userId, now)

  const where = {
    id: passwordResetSessionId,
    action: { in: passwordResetActions },
    userId,
    identityVerified: true
  }

  const verified: Check[] = [
    { exists: "verification", where },
    {
      anyOf: [
        [
          {
            exists: "verification",
            where: createTwoFactorVerifiedCondition(passwordResetSessionId)
          }
        ],
        [{ exists: "user", where: { id: userId, ...createTwoFactorCondition(server, false) } }]
      ]
    }
  ]

  const user = { id: userId, ...createPasskeyOnlyCondition(server, false) }
  const when: Check[] = [{ exists: "session", where: createNewSessionCondition(session) }]

  let count
  let updatedUser
  let insertedId

  try {
    ;[count, updatedUser, insertedId] = await server.database.transaction([
      {
        update: "user",
        where: user,
        when: verified,
        set: {
          passwordHash: newUserPasswordHash,
          passwordSalt: newUserPasswordSalt,
          updatedAt: { max: now }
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
        ...createSessionInsertInput(server, session, verified, user),
        ...createIdResult(session.id)
      },
      createTwoFactorVerificationSessionsDeletionStep(userId, when),
      createUserActionsDeletionStep(userId, null, when),
      createVerificationDeletionStep(where, when)
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete password reset: ${String(error)}`)
  }

  const id = session.id ?? insertedId ?? null

  if (count < 1 || id === null) {
    throw new ItemNotFoundError()
  }

  return {
    session: { ...session, id, userId },
    sessionSecret,
    userEmailAddress: updatedUser?.emailAddress ?? null
  }
}

export async function deletePasswordResetSession(
  server: Server,
  passwordResetSessionId: string
): Promise<void> {
  await deleteVerification(server, passwordResetSessionId, passwordResetActions)
}
