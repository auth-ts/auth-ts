import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { type Check, DatabaseConstraintError, parent } from "./database_adapter"
import { ItemConflictError, ItemNotFoundError, LastSigninMethodError } from "./errors"
import { generateHashingSalt } from "./hashing"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionPhoneNumberUpdate
} from "./identity_verification"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCheck, createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  anyUserActions,
  createPhoneNumberVerificationCodeCheck,
  createPhoneNumberVerificationCodeInsertStep,
  createUserVerificationInsertStep,
  createVerificationDeletionStep,
  createVerificationUserLockStep,
  deleteUserVerification,
  insertRelatedVerification,
  insertUserVerification,
  setUserIdentityVerified
} from "./verification"

export interface PhoneNumberUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  newPhoneNumber: string | null
  newPhoneNumberVerificationCodeHash: Uint8Array | null
  newPhoneNumberVerificationCodeSalt: Uint8Array | null
  newPhoneNumberVerificationCodeCreatedAt: Date | null
  createdAt: Date
}

function compareSecretAgainstHash(
  phoneNumberUpdateSession: PhoneNumberUpdateSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), phoneNumberUpdateSession.secretHash)
}

export async function createPhoneNumberUpdateSession(
  server: Server,
  authSessionId: string
): Promise<{
  phoneNumberUpdateSession: PhoneNumberUpdateSession
  phoneNumberUpdateSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const phoneNumberUpdateSessionSecret = generateSessionSecret()

  const phoneNumberUpdateSession: PhoneNumberUpdateSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(phoneNumberUpdateSessionSecret),
    identityVerified: false,
    newPhoneNumber: null,
    newPhoneNumberVerificationCodeHash: null,
    newPhoneNumberVerificationCodeSalt: null,
    newPhoneNumberVerificationCodeCreatedAt: null,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionPhoneNumberUpdate,
      phoneNumberUpdateSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStep({
      id: phoneNumberUpdateSession.id,
      action: "phone_number_update",
      authSessionId,
      secretHash: phoneNumberUpdateSession.secretHash,
      createdAt: now
    }),
    ...(server.identityVerification
      ? [createIdentityVerificationSessionInsertStep(server, identityVerificationSession)]
      : [])
  ])

  return {
    phoneNumberUpdateSession,
    phoneNumberUpdateSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getPhoneNumberUpdateSession(
  server: Server,
  phoneNumberUpdateSessionId: string
): Promise<PhoneNumberUpdateSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: phoneNumberUpdateSessionId,
      action: "phone_number_update",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["sessionId", "secretHash", "identityVerified", "identifier", "createdAt"],
    include: {
      phoneCode: {
        table: "verification",
        where: { targetId: parent("id"), action: "phone_number_verification_code" },
        select: ["codeHash", "codeSalt", "createdAt"]
      }
    }
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const phoneNumberUpdateSession: PhoneNumberUpdateSession = {
    id: phoneNumberUpdateSessionId,
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    identityVerified: record.identityVerified,
    newPhoneNumber: record.identifier,
    newPhoneNumberVerificationCodeHash: record.phoneCode?.codeHash ?? null,
    newPhoneNumberVerificationCodeSalt: record.phoneCode?.codeSalt ?? null,
    newPhoneNumberVerificationCodeCreatedAt:
      record.phoneCode === null ? null : fromUnixSeconds(record.phoneCode.createdAt),
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return phoneNumberUpdateSession
}

export class InvalidPhoneNumberUpdateSessionTokenError extends Error {
  constructor() {
    super("invalid phone number update session token")
  }
}

export async function validatePhoneNumberUpdateSessionToken(
  server: Server,
  phoneNumberUpdateSessionToken: string
): Promise<PhoneNumberUpdateSession> {
  let phoneNumberUpdateSessionId: string
  let phoneNumberUpdateSessionSecret: Uint8Array

  try {
    ;({ sessionId: phoneNumberUpdateSessionId, sessionSecret: phoneNumberUpdateSessionSecret } =
      parseSessionToken(phoneNumberUpdateSessionToken))
  } catch {
    throw new InvalidPhoneNumberUpdateSessionTokenError()
  }

  let phoneNumberUpdateSession: PhoneNumberUpdateSession

  try {
    phoneNumberUpdateSession = await getPhoneNumberUpdateSession(server, phoneNumberUpdateSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPhoneNumberUpdateSessionTokenError()
    }

    throw new Error(`failed to get phone number update session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(phoneNumberUpdateSession, phoneNumberUpdateSessionSecret)) {
    throw new InvalidPhoneNumberUpdateSessionTokenError()
  }

  return phoneNumberUpdateSession
}

export const phoneNumberUpdateSessionTokenCookieName: string =
  sessionTokenCookieNames.phoneNumberUpdateSessionToken

export async function validateRequestPhoneNumberUpdateSessionToken(
  server: Server,
  request: Request
): Promise<{
  phoneNumberUpdateSession: PhoneNumberUpdateSession
  phoneNumberUpdateSessionToken: string
}> {
  const phoneNumberUpdateSessionToken = getServerCookie(
    server,
    phoneNumberUpdateSessionTokenCookieName,
    request
  )

  // The columns only exist with the option.
  if (phoneNumberUpdateSessionToken === null || !server.phoneNumber) {
    throw new InvalidPhoneNumberUpdateSessionTokenError()
  }

  const phoneNumberUpdateSession = await validatePhoneNumberUpdateSessionToken(
    server,
    phoneNumberUpdateSessionToken
  )

  return { phoneNumberUpdateSession, phoneNumberUpdateSessionToken }
}

export async function setPhoneNumberUpdateAsUserIdentityVerified(
  server: Server,
  phoneNumberUpdateSessionId: string
): Promise<void> {
  await setUserIdentityVerified(server, phoneNumberUpdateSessionId, "phone_number_update")
}

export async function setPhoneNumberUpdateSessionNewPhoneNumber(
  server: Server,
  phoneNumberUpdateSessionId: string,
  newPhoneNumber: string
): Promise<string> {
  const newPhoneNumberVerificationCode = generatePhoneCode()
  const newPhoneNumberVerificationCodeSalt = generateHashingSalt()

  const newPhoneNumberVerificationCodeHash = await hashPhoneCode(
    server,
    newPhoneNumberVerificationCode,
    newPhoneNumberVerificationCodeSalt
  )

  const [, count] = await server.database.transaction([
    createVerificationUserLockStep(phoneNumberUpdateSessionId),
    {
      update: "verification",
      where: { id: phoneNumberUpdateSessionId, action: "phone_number_update", identifier: null },
      set: { identifier: newPhoneNumber },
      result: "count"
    },
    // Another request may have set a different number first.
    createPhoneNumberVerificationCodeInsertStep(
      phoneNumberUpdateSessionId,
      "phone_number_update",
      newPhoneNumberVerificationCodeHash,
      newPhoneNumberVerificationCodeSalt,
      new Date(),
      {},
      [
        {
          missing: "verification",
          where: {
            targetId: phoneNumberUpdateSessionId,
            action: "phone_number_verification_code"
          }
        }
      ]
    )
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }

  return newPhoneNumberVerificationCode
}

export async function replacePhoneNumberUpdateSessionNewPhoneNumberVerificationCode(
  server: Server,
  phoneNumberUpdateSessionId: string
): Promise<string> {
  const newPhoneNumberVerificationCode = generatePhoneCode()
  const newPhoneNumberVerificationCodeSalt = generateHashingSalt()

  const newPhoneNumberVerificationCodeHash = await hashPhoneCode(
    server,
    newPhoneNumberVerificationCode,
    newPhoneNumberVerificationCodeSalt
  )

  await insertRelatedVerification(
    server,
    phoneNumberUpdateSessionId,
    createPhoneNumberVerificationCodeInsertStep(
      phoneNumberUpdateSessionId,
      "phone_number_update",
      newPhoneNumberVerificationCodeHash,
      newPhoneNumberVerificationCodeSalt,
      new Date(),
      { identifier: { not: null } }
    )
  )

  return newPhoneNumberVerificationCode
}

export async function completePhoneNumberUpdate(
  server: Server,
  phoneNumberUpdateSession: PhoneNumberUpdateSession,
  userId: string,
  newPhoneNumberVerificationCodeHash: Uint8Array
): Promise<void> {
  const { id, newPhoneNumber } = phoneNumberUpdateSession

  if (newPhoneNumber === null) {
    throw new ItemNotFoundError()
  }

  const completable = {
    id,
    action: "phone_number_update",
    userId,
    identifier: newPhoneNumber,
    identityVerified: true
  }

  const verified: Check[] = [
    { exists: "verification", where: completable },
    createPhoneNumberVerificationCodeCheck(id, newPhoneNumberVerificationCodeHash)
  ]

  const when: Check[] = [
    { exists: "user", where: { id: userId, phoneNumber: { not: newPhoneNumber } } },
    ...verified
  ]

  let user

  try {
    ;[, user] = await server.database.transaction([
      // First, like every change of the two-step methods. Both end remembered devices, and in another
      // order each could wait for what the other has.
      createSigninMethodLockStep(userId),
      { findOne: "user", where: { id: userId }, when: verified, select: ["id"] },
      // Codes sent to the old phone number stop working, and so does what they were used for. This is
      // before the update, while it still shows whether anything changes. If another request saved the
      // same one already, sign-ins with that one have to stay.
      createVerificationDeletionStep(
        {
          userId,
          id: { not: id },
          action: {
            in: [
              ...anyUserActions,
              "two_factor_verification_phone_code",
              "phone_code_signin",
              "phone_number_password_reset",
              "username_phone_number_password_reset"
            ]
          }
        },
        when
      ),
      ...(server.twoFactor
        ? [
            createVerificationDeletionStep({ userId, action: "remembered_device" }, [
              ...when,
              { exists: "twoFactor", where: { userId, method: "phone_code" } }
            ])
          ]
        : []),
      {
        update: "user",
        where: {
          id: userId,
          or: [{ phoneNumber: null }, { phoneNumber: { not: newPhoneNumber } }]
        },
        when: verified,
        set: { phoneNumber: newPhoneNumber, updatedAt: { max: toUnixSeconds(new Date()) } }
      },
      createVerificationDeletionStep(completable, verified)
    ])
  } catch (error) {
    if (error instanceof DatabaseConstraintError) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete phone number update: ${String(error)}`)
  }

  if (user === null) {
    throw new ItemNotFoundError()
  }
}

export async function completePhoneNumberRemoval(
  server: Server,
  phoneNumberUpdateSessionId: string,
  userId: string
): Promise<string> {
  const removable = {
    id: phoneNumberUpdateSessionId,
    action: "phone_number_update",
    userId,
    identifier: null,
    identityVerified: true
  }

  const when: Check[] = [
    { exists: "user", where: { id: userId, phoneNumber: { not: null } } },
    ...(server.twoFactor
      ? [{ missing: "twoFactor", where: { userId, method: "phone_code" } } as const]
      : []),
    { exists: "verification", where: removable },
    createOtherSigninMethodCheck(server, userId, { phoneNumber: true })
  ]

  const [, user, , removedCount, verificationCount] = await server.database.transaction([
    createSigninMethodLockStep(userId),
    { findOne: "user", where: { id: userId }, select: ["phoneNumber"] },
    // Before the update, while this still shows whether anything will be removed.
    createVerificationDeletionStep(
      {
        userId,
        id: { not: phoneNumberUpdateSessionId },
        action: {
          in: [
            ...anyUserActions,
            "phone_code_signin",
            "phone_number_password_reset",
            "username_phone_number_password_reset"
          ]
        }
      },
      when
    ),
    {
      update: "user",
      where: { id: userId },
      when,
      set: { phoneNumber: null, updatedAt: { max: toUnixSeconds(new Date()) } },
      result: "count"
    },
    { ...createVerificationDeletionStep(removable), result: "count" }
  ])

  if (user === null || user.phoneNumber === null || verificationCount < 1) {
    throw new ItemNotFoundError()
  }

  if (removedCount < 1) {
    throw new LastSigninMethodError()
  }

  return user.phoneNumber
}

export async function deletePhoneNumberUpdateSession(
  server: Server,
  phoneNumberUpdateSessionId: string
): Promise<void> {
  await deleteUserVerification(server, phoneNumberUpdateSessionId, "phone_number_update")
}
