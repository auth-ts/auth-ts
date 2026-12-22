import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare, constantTimeCompareStrings } from "./crypto"
import { isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError, LastSigninMethodError } from "./errors"
import type { IdentityVerificationSession } from "./identity_verification"
import { identityVerificationSessionVerifyingActionPhoneNumberUpdate } from "./identity_verification"
import { generatePhoneCode } from "./phone_code"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCondition, createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generateChallenge } from "./webauthn/parse"

export interface PhoneNumberUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  // Whether it was started to remove it instead.
  removal: boolean
  newPhoneNumber: string | null
  newPhoneNumberVerificationCode: string | null
  newPhoneNumberVerificationCodeCreatedAt: Date | null
  createdAt: Date
}

function compareSecretAgainstHash(
  phoneNumberUpdateSession: PhoneNumberUpdateSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), phoneNumberUpdateSession.secretHash)
}

export function compareNewPhoneNumberVerificationCode(
  phoneNumberUpdateSession: PhoneNumberUpdateSession,
  newPhoneNumberVerificationCode: string
): boolean {
  if (phoneNumberUpdateSession.newPhoneNumberVerificationCode === null) {
    return false
  }

  return constantTimeCompareStrings(
    newPhoneNumberVerificationCode,
    phoneNumberUpdateSession.newPhoneNumberVerificationCode
  )
}

export async function createPhoneNumberUpdateSession(
  server: Server,
  authSessionId: string,
  removal: boolean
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
    removal,
    newPhoneNumber: null,
    newPhoneNumberVerificationCode: null,
    newPhoneNumberVerificationCodeCreatedAt: null,
    createdAt: now
  }

  const identityVerificationSessionSecret = generateSessionSecret()

  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionPhoneNumberUpdate,
    verifyingActionId: phoneNumberUpdateSession.id,
    passkeyVerificationChallenge: generateChallenge(),
    emailCodeHash: null,
    emailCodeSalt: null,
    phoneCodeHash: null,
    phoneCodeSalt: null,
    phoneCodeCreatedAt: null,
    createdAt: now
  }

  try {
    await server.database.transaction([
      {
        statement:
          "INSERT INTO phone_number_update_session (id, auth_session_id, secret_hash, removal, created_at) VALUES (?, ?, ?, ?, ?)",
        params: [
          phoneNumberUpdateSession.id,
          phoneNumberUpdateSession.authSessionId,
          phoneNumberUpdateSession.secretHash,
          phoneNumberUpdateSession.removal ? 1 : 0,
          toUnixSeconds(phoneNumberUpdateSession.createdAt)
        ]
      },
      ...(server.identityVerification
        ? [
            {
              statement:
                "INSERT INTO identity_verification_session (id, auth_session_id, secret_hash, verifying_action, verifying_action_id, passkey_verification_challenge, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
              params: [
                identityVerificationSession.id,
                identityVerificationSession.authSessionId,
                identityVerificationSession.secretHash,
                identityVerificationSession.verifyingAction,
                identityVerificationSession.verifyingActionId,
                identityVerificationSession.passkeyVerificationChallenge,
                toUnixSeconds(identityVerificationSession.createdAt)
              ]
            }
          ]
        : [])
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError()
    }

    throw new Error(`failed to insert into phone_number_update_session table: ${String(error)}`)
  }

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
    "SELECT auth_session_id, secret_hash, identity_verified, new_phone_number, new_phone_number_verification_code, new_phone_number_verification_code_created_at, created_at, removal FROM phone_number_update_session WHERE id = ?",
    [phoneNumberUpdateSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const phoneNumberUpdateSession: PhoneNumberUpdateSession = {
    id: phoneNumberUpdateSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    identityVerified: Boolean(row.number(2)),
    removal: Boolean(row.number(7)),
    newPhoneNumber: row.stringNullable(3),
    newPhoneNumberVerificationCode: row.stringNullable(4),
    newPhoneNumberVerificationCodeCreatedAt:
      row.get(5) === null ? null : fromUnixSeconds(row.number(5)),
    createdAt: fromUnixSeconds(row.number(6))
  }

  if (Date.now() - phoneNumberUpdateSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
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
  const results = await server.database.transaction([
    {
      statement:
        "UPDATE phone_number_update_session SET identity_verified = 1 WHERE id = ? AND identity_verified = 0 RETURNING id",
      params: [phoneNumberUpdateSessionId]
    },
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'phone_number_update' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM phone_number_update_session WHERE phone_number_update_session.id = ? AND phone_number_update_session.identity_verified = 1)",
            params: [phoneNumberUpdateSessionId, phoneNumberUpdateSessionId]
          }
        ]
      : [])
  ])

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

  const result = await server.database.query(
    "UPDATE phone_number_update_session SET new_phone_number = ?, new_phone_number_verification_code = ?, new_phone_number_verification_code_created_at = ? WHERE id = ? AND new_phone_number IS NULL RETURNING id",
    [
      newPhoneNumber,
      newPhoneNumberVerificationCode,
      toUnixSeconds(new Date()),
      phoneNumberUpdateSessionId
    ]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return newPhoneNumberVerificationCode
}

export async function replacePhoneNumberUpdateSessionNewPhoneNumberVerificationCode(
  server: Server,
  phoneNumberUpdateSessionId: string
): Promise<string> {
  const newPhoneNumberVerificationCode = generatePhoneCode()

  const result = await server.database.query(
    "UPDATE phone_number_update_session SET new_phone_number_verification_code = ?, new_phone_number_verification_code_created_at = ? WHERE id = ? AND new_phone_number IS NOT NULL RETURNING id",
    [newPhoneNumberVerificationCode, toUnixSeconds(new Date()), phoneNumberUpdateSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return newPhoneNumberVerificationCode
}

const completablePhoneNumberUpdateSessionUserIdQuery = `SELECT auth_session.user_id FROM phone_number_update_session
INNER JOIN auth_session ON auth_session.id = phone_number_update_session.auth_session_id
WHERE phone_number_update_session.id = ?
AND phone_number_update_session.new_phone_number IS NOT NULL
AND phone_number_update_session.identity_verified = 1`

export async function completePhoneNumberUpdate(
  server: Server,
  phoneNumberUpdateSessionId: string
): Promise<void> {
  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE user SET phone_number = phone_number_update_session.new_phone_number FROM auth_session
INNER JOIN phone_number_update_session ON auth_session.id = phone_number_update_session.auth_session_id
WHERE user.id = auth_session.user_id
AND phone_number_update_session.id = ?
AND phone_number_update_session.new_phone_number IS NOT NULL
AND phone_number_update_session.identity_verified = 1
RETURNING user.id`,
        params: [phoneNumberUpdateSessionId]
      },
      ...(server.identityVerificationTable
        ? [
            {
              statement: `UPDATE identity_verification_session SET phone_code_hash = NULL, phone_code_salt = NULL, phone_code_created_at = NULL
WHERE auth_session_id IN (SELECT id FROM auth_session WHERE user_id = (${completablePhoneNumberUpdateSessionUserIdQuery}))`,
              params: [phoneNumberUpdateSessionId]
            }
          ]
        : []),
      ...(server.authMethods.signinCode
        ? [
            {
              statement: `DELETE FROM phone_code_signin_session WHERE user_id = (${completablePhoneNumberUpdateSessionUserIdQuery})`,
              params: [phoneNumberUpdateSessionId]
            }
          ]
        : []),
      ...(server.authMethods.password
        ? [
            {
              statement: `DELETE FROM password_reset_session WHERE user_id = (${completablePhoneNumberUpdateSessionUserIdQuery}) AND identity_verified = 0 AND phone_code_hash IS NOT NULL`,
              params: [phoneNumberUpdateSessionId]
            }
          ]
        : []),
      {
        statement:
          "DELETE FROM phone_number_update_session WHERE id = ? AND new_phone_number IS NOT NULL AND identity_verified = 1",
        params: [phoneNumberUpdateSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete phone number update: ${String(error)}`)
  }

  if (results[0] === undefined || results[0].count() < 1) {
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

  const removedCondition = "EXISTS (SELECT 1 FROM user WHERE id = ? AND phone_number IS NULL)"

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: "SELECT phone_number FROM user WHERE id = ? AND phone_number IS NOT NULL",
      params: [userId]
    },
    {
      statement: `UPDATE user SET phone_number = NULL WHERE id = ? AND phone_number IS NOT NULL
AND EXISTS (SELECT 1 FROM phone_number_update_session WHERE id = ? AND identity_verified = 1 AND removal = 1)
AND ${condition}
RETURNING id`,
      params: [userId, phoneNumberUpdateSessionId, ...params]
    },
    {
      statement:
        "DELETE FROM phone_number_update_session WHERE id = ? AND identity_verified = 1 AND removal = 1 RETURNING id",
      params: [phoneNumberUpdateSessionId]
    },
    ...(server.identityVerificationTable
      ? [
          {
            statement: `UPDATE identity_verification_session SET phone_code_hash = NULL, phone_code_salt = NULL, phone_code_created_at = NULL
WHERE auth_session_id IN (SELECT id FROM auth_session WHERE user_id = ?) AND ${removedCondition}`,
            params: [userId, userId]
          }
        ]
      : []),
    ...(server.authMethods.signinCode
      ? [
          {
            statement: `DELETE FROM phone_code_signin_session WHERE user_id = ? AND ${removedCondition}`,
            params: [userId, userId]
          }
        ]
      : []),
    ...(server.authMethods.password
      ? [
          {
            statement: `DELETE FROM password_reset_session WHERE user_id = ? AND phone_code_hash IS NOT NULL AND ${removedCondition}`,
            params: [userId, userId]
          }
        ]
      : [])
  ])

  const [row] = results[1] ?? []
  const [updatedRow] = results[2] ?? []
  const [sessionRow] = results[3] ?? []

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
  const results = await server.database.transaction([
    {
      statement: "DELETE FROM phone_number_update_session WHERE id = ? RETURNING id",
      params: [phoneNumberUpdateSessionId]
    },
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'phone_number_update' AND verifying_action_id = ?",
            params: [phoneNumberUpdateSessionId]
          }
        ]
      : [])
  ])

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}
