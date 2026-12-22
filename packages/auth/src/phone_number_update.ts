import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { type DatabaseStatement, isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError, LastSigninMethodError } from "./errors"
import { generateHashingSalt } from "./hashing"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionPhoneNumberUpdate
} from "./identity_verification"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCondition, createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createUserTwoFactorMethodCondition } from "./two_factor"
import { createUserUpdatedAtAssignment } from "./user_updated_at"
import {
  anyUserActionCondition,
  createPhoneNumberVerificationCodeInsertStatement,
  createUserIdentityVerifiedStatements,
  createUserVerificationInsertStatement,
  createVerificationDeletionStatement,
  deleteUserVerification,
  insertUserVerification,
  phoneNumberVerificationCodeCondition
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

  await insertUserVerification(server, [
    createUserVerificationInsertStatement({
      id: phoneNumberUpdateSession.id,
      action: "phone_number_update",
      authSessionId,
      secretHash: phoneNumberUpdateSession.secretHash,
      createdAt: now
    }),
    ...(server.identityVerification
      ? [createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)]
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
  const row = await server.database.queryOne(
    `SELECT verification.session_id, verification.secret_hash, verification.identity_verified, verification.identifier, phone_code.code_hash, phone_code.code_salt, phone_code.created_at AS phone_code_created_at, verification.created_at FROM verification
LEFT JOIN verification AS phone_code ON phone_code.target_id = verification.id AND phone_code.action = 'phone_number_verification_code'
WHERE verification.id = ? AND verification.action = 'phone_number_update' AND verification.expires_at > ?`,
    [phoneNumberUpdateSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const phoneNumberUpdateSession: PhoneNumberUpdateSession = {
    id: phoneNumberUpdateSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    identityVerified: Boolean(row.number(2)),
    newPhoneNumber: row.stringNullable(3),
    newPhoneNumberVerificationCodeHash: row.bytesNullable(4),
    newPhoneNumberVerificationCodeSalt: row.bytesNullable(5),
    newPhoneNumberVerificationCodeCreatedAt:
      row.get(6) === null ? null : fromUnixSeconds(row.number(6)),
    createdAt: fromUnixSeconds(row.number(7))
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
  const phoneNumberUpdateSessionToken = getCookie(request, phoneNumberUpdateSessionTokenCookieName)

  if (phoneNumberUpdateSessionToken === null) {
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
  const results = await server.database.transaction(
    createUserIdentityVerifiedStatements(server, phoneNumberUpdateSessionId, "phone_number_update")
  )

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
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

  const results = await server.database.transaction([
    {
      statement:
        "UPDATE verification SET identifier = ? WHERE id = ? AND action = 'phone_number_update' AND identifier IS NULL RETURNING id",
      params: [newPhoneNumber, phoneNumberUpdateSessionId]
    },
    // Another request may have set a different number first.
    createPhoneNumberVerificationCodeInsertStatement(
      phoneNumberUpdateSessionId,
      "phone_number_update",
      newPhoneNumberVerificationCodeHash,
      newPhoneNumberVerificationCodeSalt,
      new Date(),
      "AND NOT EXISTS (SELECT 1 FROM verification AS code WHERE code.target_id = verification.id AND code.action = 'phone_number_verification_code')"
    )
  ])

  if (results[0] === undefined || results[0].count() < 1) {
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

  const { statement, params } = createPhoneNumberVerificationCodeInsertStatement(
    phoneNumberUpdateSessionId,
    "phone_number_update",
    newPhoneNumberVerificationCodeHash,
    newPhoneNumberVerificationCodeSalt,
    new Date(),
    "AND verification.identifier IS NOT NULL"
  )

  const result = await server.database.query(statement, params)

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return newPhoneNumberVerificationCode
}

function createCompletionStatements(
  server: Server,
  phoneNumberUpdateSessionId: string,
  newPhoneNumberVerificationCodeHash: Uint8Array
): DatabaseStatement[] {
  const completable = `verification.id = ?
AND verification.action = 'phone_number_update'
AND verification.identifier IS NOT NULL
AND verification.identity_verified = 1
AND ${phoneNumberVerificationCodeCondition}`

  const params = [phoneNumberUpdateSessionId, newPhoneNumberVerificationCodeHash]

  // Another session can have saved the same one first.
  const updatedAt = createUserUpdatedAtAssignment(new Date(), {
    condition: "user.phone_number = verification.identifier",
    params: []
  })

  return [
    // Codes sent to the old phone number stop working, and so does what they were used for. This is
    // before the update, while it still shows whether anything changes. If another request saved the
    // same one already, sign-ins with that one have to stay.
    createVerificationDeletionStatement(
      `verification.user_id = (SELECT verification.user_id FROM verification
INNER JOIN user ON user.id = verification.user_id
WHERE ${completable} AND user.phone_number <> verification.identifier)
AND verification.id <> ?
AND (${anyUserActionCondition}
OR verification.action IN ('two_factor_verification_phone_code', 'phone_code_signin', 'phone_number_password_reset', 'username_phone_number_password_reset')
${server.twoFactor ? "OR (verification.action = 'remembered_device' AND EXISTS (SELECT 1 FROM two_factor WHERE two_factor.user_id = verification.user_id AND two_factor.method = 'phone_code'))" : ""})`,
      [...params, phoneNumberUpdateSessionId]
    ),
    {
      statement: `UPDATE user SET phone_number = verification.identifier,
${updatedAt.assignment}
FROM verification
WHERE user.id = verification.user_id
AND ${completable}
RETURNING user.id`,
      params: [...updatedAt.params, ...params]
    },
    createVerificationDeletionStatement(completable, params)
  ]
}

export async function completePhoneNumberUpdate(
  server: Server,
  phoneNumberUpdateSessionId: string,
  userId: string,
  newPhoneNumberVerificationCodeHash: Uint8Array
): Promise<void> {
  let results: Rows[]

  try {
    results = await server.database.transaction([
      // First, like every change of the two-step methods. Both end remembered devices, and in another
      // order each could wait for what the other has.
      createSigninMethodLockStatement(userId),
      ...createCompletionStatements(
        server,
        phoneNumberUpdateSessionId,
        newPhoneNumberVerificationCodeHash
      )
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete phone number update: ${String(error)}`)
  }

  if (results[2] === undefined || results[2].count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completePhoneNumberRemoval(
  server: Server,
  phoneNumberUpdateSessionId: string,
  userId: string
): Promise<string> {
  const { condition, params } = createOtherSigninMethodCondition(server, userId, {
    phoneNumber: true
  })

  const updatedAt = createUserUpdatedAtAssignment(new Date())

  const removable = `EXISTS (SELECT 1 FROM user WHERE id = ? AND phone_number IS NOT NULL
${server.twoFactor ? `AND NOT ${createUserTwoFactorMethodCondition("phone_code")}` : ""})
AND EXISTS (SELECT 1 FROM verification WHERE id = ? AND action = 'phone_number_update' AND identity_verified = 1 AND identifier IS NULL)
AND ${condition}`

  const removableParams = [userId, phoneNumberUpdateSessionId, ...params]

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: "SELECT phone_number FROM user WHERE id = ? AND phone_number IS NOT NULL",
      params: [userId]
    },
    // Before the update, while this still shows whether anything will be removed.
    createVerificationDeletionStatement(
      `verification.user_id = ? AND verification.id <> ? AND (${anyUserActionCondition} OR verification.action IN ('phone_code_signin', 'phone_number_password_reset', 'username_phone_number_password_reset')) AND ${removable}`,
      [userId, phoneNumberUpdateSessionId, ...removableParams]
    ),
    {
      statement: `UPDATE user SET phone_number = NULL, ${updatedAt.assignment} WHERE id = ? AND ${removable} RETURNING id`,
      params: [...updatedAt.params, userId, ...removableParams]
    },
    createVerificationDeletionStatement(
      "verification.id = ? AND verification.action = 'phone_number_update' AND verification.identity_verified = 1 AND verification.identifier IS NULL",
      [phoneNumberUpdateSessionId],
      "RETURNING id"
    )
  ])

  const [row] = results[1] ?? []
  const [updatedRow] = results[3] ?? []
  const [sessionRow] = results[4] ?? []

  if (row === undefined || sessionRow === undefined) {
    throw new ItemNotFoundError()
  }

  if (updatedRow === undefined) {
    throw new LastSigninMethodError()
  }

  return row.string(0)
}

export async function deletePhoneNumberUpdateSession(
  server: Server,
  phoneNumberUpdateSessionId: string
): Promise<void> {
  await deleteUserVerification(server, phoneNumberUpdateSessionId, "phone_number_update")
}
