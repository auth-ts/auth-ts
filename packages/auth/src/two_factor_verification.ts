import type { TwoFactorVerifyingAction } from "./action_definitions"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionInsertInput, generateAuthSession } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { type Check, type InsertStep, parent } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import { generateEmailCode, hashEmailCode } from "./email_code"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import { generateItemId } from "./random"
import { createRememberedDevice } from "./remembered_device"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createNotPasskeyOnlyCondition, createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { getUserAvailableTwoFactorMethods, type TwoFactorProof } from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"
import {
  createCodeIncludes,
  createCodeInsertStep,
  createPasswordResetTwoFactorInsertStep,
  createTwoFactorVerifiedCondition,
  createVerificationDeletionStep,
  createVerificationExpiration,
  getPasswordResetMethod,
  insertRelatedVerification,
  type PasswordResetAction,
  passwordResetActions
} from "./verification"

export interface TwoFactorVerificationSession {
  id: string
  userId: string
  secretHash: Uint8Array
  verifyingAction: TwoFactorVerifyingAction
  // Null while signing in.
  passwordResetSessionId: string | null
  // What can be used now, which can be fewer than the user set up. A code to the address or number
  // that already got the password reset code isn't a second step.
  twoFactorMethods: TwoFactorMethod[]
  // There are none.
  recoveryCodeRequired: boolean
  emailCodeHash: Uint8Array | null
  emailCodeSalt: Uint8Array | null
  phoneCodeHash: Uint8Array | null
  phoneCodeSalt: Uint8Array | null
  phoneCodeCreatedAt: Date | null
  createdAt: Date
}

export const twoFactorVerificationSessionVerifyingActionSignin = "signin"
export const twoFactorVerificationSessionVerifyingActionPasswordReset = "password_reset"

export async function createTwoFactorVerificationSession(
  server: Server,
  userId: string,
  passwordResetSessionId: string | null
): Promise<{
  twoFactorVerificationSessionId: string
  twoFactorVerificationSessionSecret: Uint8Array
}> {
  const twoFactorVerificationSessionId = generateItemId()
  const twoFactorVerificationSessionSecret = generateSessionSecret()

  const now = new Date()

  const values = {
    id: twoFactorVerificationSessionId,
    action: "two_factor_verification",
    userId,
    secretHash: hashSessionSecret(twoFactorVerificationSessionSecret),
    createdAt: toUnixSeconds(now)
  }

  const insertStep: InsertStep<"verification"> =
    passwordResetSessionId === null
      ? {
          insert: "verification",
          from: { table: "user", where: { id: userId } },
          values: {
            ...values,
            identifier: twoFactorVerificationSessionVerifyingActionSignin,
            expiresAt: toUnixSeconds(createVerificationExpiration(now))
          }
        }
      : // The second step of a password reset ends with it.
        {
          insert: "verification",
          from: {
            table: "verification",
            where: { id: passwordResetSessionId, action: { in: passwordResetActions }, userId }
          },
          values: {
            ...values,
            targetId: passwordResetSessionId,
            identifier: twoFactorVerificationSessionVerifyingActionPasswordReset,
            expiresAt: parent("expiresAt")
          },
          when: [
            {
              missing: "verification",
              where: createTwoFactorVerifiedCondition(passwordResetSessionId)
            }
          ]
        }

  const [, count] = await server.database.transaction([
    // A change that ends pending second steps has to see this one.
    createSigninMethodLockStep(userId),
    { ...insertStep, result: "count" }
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return { twoFactorVerificationSessionId, twoFactorVerificationSessionSecret }
}

export async function getTwoFactorVerificationSession(
  server: Server,
  twoFactorVerificationSessionId: string
): Promise<TwoFactorVerificationSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: twoFactorVerificationSessionId,
      action: "two_factor_verification",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    when: [{ exists: "user", where: { id: parent("userId"), twoFactorEnabled: true } }],
    select: ["userId", "secretHash", "identifier", "targetId", "createdAt"],
    include: {
      ...createCodeIncludes(
        "two_factor_verification",
        server.twoFactorEmailCode,
        server.twoFactorPhoneCode
      ),
      passwordReset: {
        table: "verification",
        where: { id: parent("targetId") },
        select: ["action"]
      }
    }
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const { passwordReset, emailCode = null, phoneCode = null } = record
  const userId = record.userId!

  const passwordResetMethod =
    passwordReset === null
      ? null
      : getPasswordResetMethod(passwordReset.action as PasswordResetAction)

  const twoFactorMethods = (await getUserAvailableTwoFactorMethods(server, userId)).filter(
    (method) => method !== passwordResetMethod
  )

  const twoFactorVerificationSession: TwoFactorVerificationSession = {
    id: twoFactorVerificationSessionId,
    userId,
    secretHash: record.secretHash!,
    verifyingAction: record.identifier as TwoFactorVerifyingAction,
    passwordResetSessionId: record.targetId,
    twoFactorMethods,
    recoveryCodeRequired: twoFactorMethods.length < 1,
    emailCodeHash: emailCode?.codeHash ?? null,
    emailCodeSalt: emailCode?.codeSalt ?? null,
    phoneCodeHash: phoneCode?.codeHash ?? null,
    phoneCodeSalt: phoneCode?.codeSalt ?? null,
    phoneCodeCreatedAt: phoneCode === null ? null : fromUnixSeconds(phoneCode.createdAt),
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return twoFactorVerificationSession
}

export class InvalidTwoFactorVerificationSessionTokenError extends Error {
  constructor() {
    super("invalid two factor verification session token")
  }
}

export async function validateTwoFactorVerificationSessionToken(
  server: Server,
  twoFactorVerificationSessionToken: string
): Promise<TwoFactorVerificationSession> {
  let twoFactorVerificationSessionId: string
  let twoFactorVerificationSessionSecret: Uint8Array

  try {
    ;({
      sessionId: twoFactorVerificationSessionId,
      sessionSecret: twoFactorVerificationSessionSecret
    } = parseSessionToken(twoFactorVerificationSessionToken))
  } catch {
    throw new InvalidTwoFactorVerificationSessionTokenError()
  }

  let twoFactorVerificationSession: TwoFactorVerificationSession

  try {
    twoFactorVerificationSession = await getTwoFactorVerificationSession(
      server,
      twoFactorVerificationSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidTwoFactorVerificationSessionTokenError()
    }

    throw new Error(`failed to get two factor verification session: ${String(error)}`)
  }

  if (
    !constantTimeCompare(
      hashSessionSecret(twoFactorVerificationSessionSecret),
      twoFactorVerificationSession.secretHash
    )
  ) {
    throw new InvalidTwoFactorVerificationSessionTokenError()
  }

  return twoFactorVerificationSession
}

export async function validateRequestTwoFactorVerificationSessionToken(
  server: Server,
  request: Request
): Promise<{
  twoFactorVerificationSession: TwoFactorVerificationSession
  twoFactorVerificationSessionToken: string
}> {
  const twoFactorVerificationSessionToken = getServerCookie(
    server,
    sessionTokenCookieNames.twoFactorVerificationSessionToken,
    request
  )

  if (twoFactorVerificationSessionToken === null || !server.twoFactor) {
    throw new InvalidTwoFactorVerificationSessionTokenError()
  }

  const twoFactorVerificationSession = await validateTwoFactorVerificationSessionToken(
    server,
    twoFactorVerificationSessionToken
  )

  return { twoFactorVerificationSession, twoFactorVerificationSessionToken }
}

export async function issueTwoFactorVerificationSessionEmailCode(
  server: Server,
  twoFactorVerificationSessionId: string,
  userEmailAddress: string
): Promise<string> {
  const emailCode = generateEmailCode()
  const emailCodeSalt = generateHashingSalt()
  const emailCodeHash = await hashEmailCode(server, emailCode, emailCodeSalt)

  await insertRelatedVerification(
    server,
    twoFactorVerificationSessionId,
    createCodeInsertStep(
      twoFactorVerificationSessionId,
      "two_factor_verification",
      "email_code",
      emailCodeHash,
      emailCodeSalt,
      { emailAddress: userEmailAddress }
    )
  )

  return emailCode
}

export async function issueTwoFactorVerificationSessionPhoneCode(
  server: Server,
  twoFactorVerificationSessionId: string,
  userPhoneNumber: string
): Promise<string> {
  const phoneCode = generatePhoneCode()
  const phoneCodeSalt = generateHashingSalt()
  const phoneCodeHash = await hashPhoneCode(server, phoneCode, phoneCodeSalt)

  await insertRelatedVerification(
    server,
    twoFactorVerificationSessionId,
    createCodeInsertStep(
      twoFactorVerificationSessionId,
      "two_factor_verification",
      "phone_code",
      phoneCodeHash,
      phoneCodeSalt,
      { phoneNumber: userPhoneNumber }
    )
  )

  return phoneCode
}

export async function completeTwoFactorVerificationForSignin(
  server: Server,
  twoFactorVerificationSessionId: string,
  userId: string,
  proof: TwoFactorProof,
  rememberDevice: boolean
): Promise<{
  authSession: AuthSession
  authSessionSecret: Uint8Array
  rememberedDeviceToken: string | null
}> {
  const now = getCurrentTimeSecondPrecision()
  const { authSession, authSessionSecret } = generateAuthSession(server, userId, now)
  const rememberedDevice = rememberDevice ? createRememberedDevice(server, authSession) : null

  const session = {
    id: twoFactorVerificationSessionId,
    action: "two_factor_verification",
    userId,
    identifier: twoFactorVerificationSessionVerifyingActionSignin
  }

  const sessionExists: Check = { exists: "verification", where: session }

  const [, count] = await server.database.transaction([
    createSigninMethodLockStep(userId),
    {
      insert: "session",
      ...createAuthSessionInsertInput(server, authSession, [sessionExists, ...proof.when]),
      from: { table: "user", where: { id: userId, ...createNotPasskeyOnlyCondition(server) } },
      result: "count"
    },
    ...proof.createUseSteps([sessionExists]),
    ...(rememberedDevice?.steps ?? []),
    createVerificationDeletionStep(session, [{ exists: "session", where: { id: authSession.id } }])
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return {
    authSession,
    authSessionSecret,
    rememberedDeviceToken: rememberedDevice?.rememberedDeviceToken ?? null
  }
}

export async function completeTwoFactorVerificationForPasswordReset(
  server: Server,
  twoFactorVerificationSessionId: string,
  passwordResetSessionId: string,
  userId: string,
  proof: TwoFactorProof
): Promise<void> {
  const sessionExists: Check = {
    exists: "verification",
    where: { id: twoFactorVerificationSessionId, action: "two_factor_verification" }
  }

  const [, count] = await server.database.transaction([
    createSigninMethodLockStep(userId),
    {
      ...createPasswordResetTwoFactorInsertStep(
        passwordResetSessionId,
        { userId, identityVerified: true },
        [sessionExists, ...proof.when]
      ),
      result: "count"
    },
    ...proof.createUseSteps([sessionExists]),
    // Entering the code of the reset twice starts two. Cancelling the other one would end the reset.
    createVerificationDeletionStep(
      { targetId: passwordResetSessionId, action: "two_factor_verification" },
      [
        {
          exists: "verification",
          where: { targetId: passwordResetSessionId, action: "password_reset_two_factor" }
        }
      ]
    )
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

// The password reset can't continue without its second step, so it ends too.
export async function deleteTwoFactorVerificationSession(
  server: Server,
  { id, userId, passwordResetSessionId }: TwoFactorVerificationSession
): Promise<void> {
  const session = { id, action: "two_factor_verification" }

  const [, count] = await server.database.transaction([
    createSigninMethodLockStep(userId),
    {
      ...createVerificationDeletionStep(
        {
          or: [
            session,
            ...(passwordResetSessionId === null
              ? []
              : [{ id: passwordResetSessionId, action: { in: passwordResetActions } }])
          ]
        },
        [{ exists: "verification", where: session }]
      ),
      result: "count"
    }
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}
