import type { TwoFactorVerifyingAction } from "./action_definitions"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, generateAuthSession } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import { generateEmailCode, hashEmailCode } from "./email_code"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import { generateItemId } from "./random"
import { createRememberedDevice } from "./remembered_device"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import {
  createSigninMethodLockStatement,
  createVerificationUserNotPasskeyOnlyCondition
} from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { getUserAvailableTwoFactorMethods, type TwoFactorProof } from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"
import {
  createActionCondition,
  createCodeInsertStatement,
  createContactCondition,
  createCodeQuery,
  createPasswordResetTwoFactorInsertStatement,
  createTwoFactorVerifiedCondition,
  createVerificationDeletionStatement,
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

  const values = [
    twoFactorVerificationSessionId,
    hashSessionSecret(twoFactorVerificationSessionSecret),
    passwordResetSessionId === null
      ? twoFactorVerificationSessionVerifyingActionSignin
      : twoFactorVerificationSessionVerifyingActionPasswordReset,
    toUnixSeconds(now)
  ]

  const columns = "id, action, secret_hash, identifier, created_at, expires_at, user_id, target_id"

  // The second step of a password reset ends with it.

  const results = await server.database.transaction([
    // A change that ends pending second steps has to see this one.
    createSigninMethodLockStatement(userId),
    {
      statement:
        passwordResetSessionId === null
          ? `INSERT INTO verification (${columns})
SELECT ?, 'two_factor_verification', ?, ?, ?, ?, user.id, NULL FROM user WHERE user.id = ?
RETURNING id`
          : `INSERT INTO verification (${columns})
SELECT ?, 'two_factor_verification', ?, ?, ?, verification.expires_at, verification.user_id, verification.id FROM verification
WHERE verification.user_id = ? AND verification.id = ? AND ${createActionCondition(passwordResetActions)} AND NOT ${createTwoFactorVerifiedCondition()}
RETURNING id`,
      params:
        passwordResetSessionId === null
          ? [...values, toUnixSeconds(createVerificationExpiration(now)), userId]
          : [...values, userId, passwordResetSessionId]
    }
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }

  return { twoFactorVerificationSessionId, twoFactorVerificationSessionSecret }
}

export async function getTwoFactorVerificationSession(
  server: Server,
  twoFactorVerificationSessionId: string
): Promise<TwoFactorVerificationSession> {
  const codes = createCodeQuery(
    "two_factor_verification",
    server.twoFactorEmailCode,
    server.twoFactorPhoneCode
  )

  const row = await server.database.queryOne(
    `SELECT verification.user_id, verification.secret_hash, verification.identifier, verification.target_id, verification.created_at, password_reset.action AS password_reset_action, ${codes.columns} FROM verification
INNER JOIN user ON verification.user_id = user.id AND user.two_factor_enabled = 1
LEFT JOIN verification AS password_reset ON password_reset.id = verification.target_id
${codes.joins}
WHERE verification.id = ? AND verification.action = 'two_factor_verification' AND verification.expires_at > ?`,
    [twoFactorVerificationSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const userId = row.string(0)
  const passwordResetAction = row.stringNullable(5) as PasswordResetAction | null

  const passwordResetMethod =
    passwordResetAction === null ? null : getPasswordResetMethod(passwordResetAction)

  const twoFactorMethods = (await getUserAvailableTwoFactorMethods(server, userId)).filter(
    (method) => method !== passwordResetMethod
  )

  const twoFactorVerificationSession: TwoFactorVerificationSession = {
    id: twoFactorVerificationSessionId,
    userId,
    secretHash: row.bytes(1),
    verifyingAction: row.string(2) as TwoFactorVerifyingAction,
    passwordResetSessionId: row.stringNullable(3),
    twoFactorMethods,
    recoveryCodeRequired: twoFactorMethods.length < 1,
    emailCodeHash: row.bytesNullable(6),
    emailCodeSalt: row.bytesNullable(7),
    phoneCodeHash: row.bytesNullable(8),
    phoneCodeSalt: row.bytesNullable(9),
    phoneCodeCreatedAt: row.get(10) === null ? null : fromUnixSeconds(row.number(10)),
    createdAt: fromUnixSeconds(row.number(4))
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
  const twoFactorVerificationSessionToken = getCookie(
    request,
    sessionTokenCookieNames.twoFactorVerificationSessionToken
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
    createCodeInsertStatement(
      twoFactorVerificationSessionId,
      "two_factor_verification",
      "email_code",
      emailCodeHash,
      emailCodeSalt,
      createContactCondition("email_address"),
      [userEmailAddress]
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
    createCodeInsertStatement(
      twoFactorVerificationSessionId,
      "two_factor_verification",
      "phone_code",
      phoneCodeHash,
      phoneCodeSalt,
      createContactCondition("phone_number"),
      [userPhoneNumber]
    )
  )

  return phoneCode
}

const sessionCondition =
  "EXISTS (SELECT 1 FROM verification WHERE id = ? AND action = 'two_factor_verification')"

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

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, user_agent${server.clientIPCountryHeader ? ", ip_country" : ""})
SELECT ?, user_id, ?, ?, ?, ?, ?, ?${server.clientIPCountryHeader ? ", ?" : ""} FROM verification
WHERE id = ?
AND action = 'two_factor_verification'
AND user_id = ?
AND identifier = 'signin'
${createVerificationUserNotPasskeyOnlyCondition(server)}
AND ${proof.condition}
RETURNING id`,
      params: [
        authSession.id,
        authSession.secretHash,
        toUnixSeconds(authSession.createdAt),
        toUnixSeconds(authSession.updatedAt),
        toUnixSeconds(authSession.expiresAt),
        authSession.ipAddress,
        authSession.userAgent,
        ...(server.clientIPCountryHeader ? [authSession.ipCountry] : []),
        twoFactorVerificationSessionId,
        userId,
        ...proof.params
      ]
    },
    ...proof.createUseStatements(sessionCondition, [twoFactorVerificationSessionId]),
    ...(rememberedDevice?.statements ?? []),
    createVerificationDeletionStatement(
      "verification.id = ? AND verification.action = 'two_factor_verification' AND EXISTS (SELECT 1 FROM session WHERE id = ?)",
      [twoFactorVerificationSessionId, authSession.id]
    )
  ])

  if (results[1] === undefined || results[1].count() < 1) {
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
  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    createPasswordResetTwoFactorInsertStatement(
      passwordResetSessionId,
      `verification.user_id = ? AND verification.identity_verified = 1 AND ${sessionCondition} AND ${proof.condition}`,
      [userId, twoFactorVerificationSessionId, ...proof.params]
    ),
    ...proof.createUseStatements(sessionCondition, [twoFactorVerificationSessionId]),
    // Entering the code of the reset twice starts two. Cancelling the other one would end the reset.
    createVerificationDeletionStatement(
      "verification.target_id = ? AND verification.action = 'two_factor_verification' AND EXISTS (SELECT 1 FROM verification AS second_step WHERE second_step.target_id = ? AND second_step.action = 'password_reset_two_factor')",
      [passwordResetSessionId, passwordResetSessionId]
    )
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}

// The password reset can't continue without its second step, so it ends too.
export async function deleteTwoFactorVerificationSession(
  server: Server,
  { id, userId, passwordResetSessionId }: TwoFactorVerificationSession
): Promise<void> {
  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    createVerificationDeletionStatement(
      `(verification.id = ? AND verification.action = 'two_factor_verification') OR (verification.id = ? AND ${createActionCondition(passwordResetActions)} AND ${sessionCondition})`,
      [id, passwordResetSessionId ?? "", id],
      "RETURNING id"
    )
  ])

  if (!Array.from(results[1] ?? []).some((row) => row.string(0) === id)) {
    throw new ItemNotFoundError()
  }
}
