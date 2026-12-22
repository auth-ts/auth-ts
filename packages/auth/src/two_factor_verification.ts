import type { TwoFactorVerifyingAction } from "./action_definitions"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionExpiration } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import { generateEmailCode, hashEmailCode } from "./email_code"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import {
  createSigninMethodLockStatement,
  createUserIdNotPasskeyOnlyCondition
} from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import type { TwoFactorProof } from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"

export interface TwoFactorVerificationSession {
  id: string
  userId: string
  secretHash: Uint8Array
  verifyingAction: TwoFactorVerifyingAction
  // Null while signing in.
  passwordResetSessionId: string | null
  twoFactorMethod: TwoFactorMethod
  // The method is turned off, or already received the code that resets the password.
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

  try {
    await server.database.execute(
      "INSERT INTO two_factor_verification_session (id, user_id, secret_hash, verifying_action, password_reset_session_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [
        twoFactorVerificationSessionId,
        userId,
        hashSessionSecret(twoFactorVerificationSessionSecret),
        passwordResetSessionId === null
          ? twoFactorVerificationSessionVerifyingActionSignin
          : twoFactorVerificationSessionVerifyingActionPasswordReset,
        passwordResetSessionId,
        toUnixSeconds(new Date())
      ]
    )
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError()
    }

    throw new Error(`failed to insert into two_factor_verification_session table: ${String(error)}`)
  }

  return { twoFactorVerificationSessionId, twoFactorVerificationSessionSecret }
}

function isRecoveryCodeRequired(
  server: Server,
  twoFactorMethod: TwoFactorMethod,
  emailAddressVerified: boolean,
  phoneNumberVerified: boolean
): boolean {
  if (twoFactorMethod === "email_code") {
    return !server.twoFactorEmailCode || emailAddressVerified
  }

  if (twoFactorMethod === "phone_code") {
    return !server.twoFactorPhoneCode || phoneNumberVerified
  }

  return !server.twoFactorTOTP
}

export async function getTwoFactorVerificationSession(
  server: Server,
  twoFactorVerificationSessionId: string
): Promise<TwoFactorVerificationSession> {
  const row = await server.database.queryOne(
    `SELECT two_factor_verification_session.user_id, two_factor_verification_session.secret_hash, two_factor_verification_session.verifying_action, two_factor_verification_session.password_reset_session_id, two_factor_verification_session.created_at, user.two_factor_method, ${
      server.emailAddress
        ? "two_factor_verification_session.email_code_hash, two_factor_verification_session.email_code_salt, CASE WHEN password_reset_session.email_code_hash IS NULL THEN 0 ELSE 1 END AS email_address_verified"
        : "NULL AS email_code_hash, NULL AS email_code_salt, 0 AS email_address_verified"
    }, ${
      server.phoneNumber
        ? "two_factor_verification_session.phone_code_hash, two_factor_verification_session.phone_code_salt, two_factor_verification_session.phone_code_created_at, CASE WHEN password_reset_session.phone_code_hash IS NULL THEN 0 ELSE 1 END AS phone_number_verified"
        : "NULL AS phone_code_hash, NULL AS phone_code_salt, NULL AS phone_code_created_at, 0 AS phone_number_verified"
    } FROM two_factor_verification_session
INNER JOIN user ON two_factor_verification_session.user_id = user.id
LEFT JOIN password_reset_session ON two_factor_verification_session.password_reset_session_id = password_reset_session.id
WHERE two_factor_verification_session.id = ?`,
    [twoFactorVerificationSessionId]
  )

  const twoFactorMethod = (row?.stringNullable(5) ?? null) as TwoFactorMethod | null

  if (row === null || twoFactorMethod === null) {
    throw new ItemNotFoundError()
  }

  const twoFactorVerificationSession: TwoFactorVerificationSession = {
    id: twoFactorVerificationSessionId,
    userId: row.string(0),
    secretHash: row.bytes(1),
    verifyingAction: row.string(2) as TwoFactorVerifyingAction,
    passwordResetSessionId: row.stringNullable(3),
    twoFactorMethod,
    recoveryCodeRequired: isRecoveryCodeRequired(
      server,
      twoFactorMethod,
      Boolean(row.number(8)),
      Boolean(row.number(12))
    ),
    emailCodeHash: row.bytesNullable(6),
    emailCodeSalt: row.bytesNullable(7),
    phoneCodeHash: row.bytesNullable(9),
    phoneCodeSalt: row.bytesNullable(10),
    phoneCodeCreatedAt: row.get(11) === null ? null : fromUnixSeconds(row.number(11)),
    createdAt: fromUnixSeconds(row.number(4))
  }

  if (Date.now() - twoFactorVerificationSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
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

  // The table only exists with the option.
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
  twoFactorVerificationSessionId: string
): Promise<string> {
  const emailCode = generateEmailCode()
  const emailCodeSalt = generateHashingSalt()
  const emailCodeHash = await hashEmailCode(server, emailCode, emailCodeSalt)

  const result = await server.database.query(
    "UPDATE two_factor_verification_session SET email_code_hash = ?, email_code_salt = ? WHERE id = ? RETURNING id",
    [emailCodeHash, emailCodeSalt, twoFactorVerificationSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return emailCode
}

export async function issueTwoFactorVerificationSessionPhoneCode(
  server: Server,
  twoFactorVerificationSessionId: string
): Promise<string> {
  const phoneCode = generatePhoneCode()
  const phoneCodeSalt = generateHashingSalt()
  const phoneCodeHash = await hashPhoneCode(server, phoneCode, phoneCodeSalt)

  const result = await server.database.query(
    "UPDATE two_factor_verification_session SET phone_code_hash = ?, phone_code_salt = ?, phone_code_created_at = ? WHERE id = ? RETURNING id",
    [phoneCodeHash, phoneCodeSalt, toUnixSeconds(new Date()), twoFactorVerificationSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return phoneCode
}

const sessionCondition = "EXISTS (SELECT 1 FROM two_factor_verification_session WHERE id = ?)"

export async function completeTwoFactorVerificationForSignin(
  server: Server,
  twoFactorVerificationSessionId: string,
  userId: string,
  proof: TwoFactorProof
): Promise<{ authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()
  const authSessionSecret = generateSessionSecret()

  const authSession: AuthSession = {
    id: generateItemId(),
    userId,
    secretHash: hashSessionSecret(authSessionSecret),
    createdAt: now,
    updatedAt: now,
    expiresAt: createAuthSessionExpiration(server, now),
    ipAddress: server.ipAddress,
    ipCountry: server.ipCountry,
    userAgent: server.userAgent
  }

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: `INSERT INTO auth_session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, ip_country, user_agent)
SELECT ?, user_id, ?, ?, ?, ?, ?, ?, ? FROM two_factor_verification_session
WHERE id = ?
AND user_id = ?
AND verifying_action = 'signin'
${createUserIdNotPasskeyOnlyCondition(server)}
AND ${proof.condition}
RETURNING id`,
      params: [
        authSession.id,
        authSession.secretHash,
        toUnixSeconds(authSession.createdAt),
        toUnixSeconds(authSession.updatedAt),
        toUnixSeconds(authSession.expiresAt),
        authSession.ipAddress,
        authSession.ipCountry,
        authSession.userAgent,
        twoFactorVerificationSessionId,
        userId,
        ...proof.params
      ]
    },
    ...proof.createUseStatements(sessionCondition, [twoFactorVerificationSessionId]),
    {
      statement:
        "DELETE FROM two_factor_verification_session WHERE id = ? AND EXISTS (SELECT 1 FROM auth_session WHERE id = ?)",
      params: [twoFactorVerificationSessionId, authSession.id]
    }
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }

  return { authSession, authSessionSecret }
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
    {
      statement: `UPDATE password_reset_session SET two_factor_verified = 1
WHERE id = ?
AND user_id = ?
AND identity_verified = 1
AND ${sessionCondition}
AND ${proof.condition}
RETURNING id`,
      params: [passwordResetSessionId, userId, twoFactorVerificationSessionId, ...proof.params]
    },
    ...proof.createUseStatements(sessionCondition, [twoFactorVerificationSessionId]),
    {
      statement:
        "DELETE FROM two_factor_verification_session WHERE id = ? AND EXISTS (SELECT 1 FROM password_reset_session WHERE id = ? AND two_factor_verified = 1)",
      params: [twoFactorVerificationSessionId, passwordResetSessionId]
    }
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}

// The password reset can't continue without its second step, so it ends too.
export async function deleteTwoFactorVerificationSession(
  server: Server,
  { id, passwordResetSessionId }: TwoFactorVerificationSession
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement: "DELETE FROM two_factor_verification_session WHERE id = ? RETURNING id",
      params: [id]
    },
    ...(passwordResetSessionId === null
      ? []
      : [
          {
            statement: "DELETE FROM password_reset_session WHERE id = ?",
            params: [passwordResetSessionId]
          }
        ])
  ])

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}
