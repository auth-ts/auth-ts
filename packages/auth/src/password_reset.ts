import type { Row, Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, generateAuthSession } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { generateEmailCode } from "./email_code"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { argon2idKey, generateHashingSalt } from "./hashing"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import { generateItemId } from "./random"
import type { Server, SharedServer } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import {
  createNotPasskeyOnlyCondition,
  createSigninMethodLockStatement,
  createVerificationUserNotPasskeyOnlyCondition
} from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createTwoFactorVerificationSessionsDeletionStatements } from "./two_factor"
import { hashUserPassword } from "./user"
import { createUserUpdatedAtAssignment } from "./user_updated_at"
import {
  createActionCondition,
  createPasswordResetTwoFactorInsertStatement,
  createTwoFactorVerifiedCondition,
  createUserActionsDeletionStatement,
  createVerificationDeletionStatement,
  createVerificationExpiration,
  deleteVerification,
  getPasswordResetMethod,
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

  let row: Row | undefined

  try {
    const results = await server.database.transaction([
      createSigninMethodLockStatement(userId),
      {
        statement: `INSERT INTO verification (id, action, user_id, secret_hash, code_hash, code_salt, created_at, expires_at)
SELECT ?, ?, user.id, ?, ?, ?, ?, ? FROM user
WHERE user.id = ? AND user.email_address = ?
${createNotPasskeyOnlyCondition(server)}
RETURNING user_id`,
        params: [
          id,
          action,
          secretHash,
          emailCodeHash,
          emailCodeSalt,
          toUnixSeconds(now),
          toUnixSeconds(createVerificationExpiration(now)),
          userId,
          userEmailAddress
        ]
      }
    ])

    ;[row] = results[1] ?? []
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  if (row === undefined) {
    throw new ItemNotFoundError()
  }

  const passwordResetSession: PasswordResetSession = {
    id,
    userId: row.string(0),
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

  let row: Row | undefined

  try {
    const results = await server.database.transaction([
      createSigninMethodLockStatement(userId),
      {
        statement: `INSERT INTO verification (id, action, user_id, secret_hash, code_hash, code_salt, created_at, expires_at)
SELECT ?, ?, user.id, ?, ?, ?, ?, ? FROM user
WHERE user.id = ? AND user.phone_number = ?
${createNotPasskeyOnlyCondition(server)}
RETURNING user_id`,
        params: [
          id,
          action,
          secretHash,
          phoneCodeHash,
          phoneCodeSalt,
          toUnixSeconds(now),
          toUnixSeconds(createVerificationExpiration(now)),
          userId,
          userPhoneNumber
        ]
      }
    ])

    ;[row] = results[1] ?? []
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  if (row === undefined) {
    throw new ItemNotFoundError()
  }

  const passwordResetSession: PasswordResetSession = {
    id,
    userId: row.string(0),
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
  passwordResetSessionId: string
): Promise<PasswordResetSession> {
  const row = await server.database.queryOne(
    `SELECT user_id, secret_hash, identity_verified, created_at, action, code_hash, code_salt, ${
      server.twoFactor
        ? `CASE WHEN ${createTwoFactorVerifiedCondition()} THEN 1 ELSE 0 END AS two_factor_verified`
        : "0 AS two_factor_verified"
    } FROM verification WHERE id = ? AND ${createActionCondition(passwordResetActions)} AND expires_at > ?`,
    [passwordResetSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const action = row.string(4) as PasswordResetAction

  const startedWithUsername =
    action === "username_password_reset" || action === "username_phone_number_password_reset"

  const sentByEmail = getPasswordResetMethod(action) === "email_code"

  const passwordResetSession: PasswordResetSession = {
    id: passwordResetSessionId,
    userId: row.string(0),
    secretHash: row.bytes(1),
    emailCodeHash: sentByEmail ? row.bytes(5) : null,
    emailCodeSalt: sentByEmail ? row.bytes(6) : null,
    phoneCodeHash: sentByEmail ? null : row.bytes(5),
    phoneCodeSalt: sentByEmail ? null : row.bytes(6),
    startedWithUsername,
    identityVerified: Boolean(row.number(2)),
    twoFactorVerified: Boolean(row.number(7)),
    createdAt: fromUnixSeconds(row.number(3))
  }

  return passwordResetSession
}

export async function getPasswordResetUserEmailAddress(
  server: SharedServer,
  passwordResetSessionId: string
): Promise<string> {
  const row = await server.database.queryOne(
    `SELECT ${server.emailAddressColumn ? "user.email_address" : "NULL AS email_address"} FROM verification INNER JOIN user ON verification.user_id = user.id WHERE verification.id = ? AND ${createActionCondition(passwordResetActions)}`,
    [passwordResetSessionId]
  )

  const emailAddress = row?.stringNullable(0) ?? null

  if (emailAddress === null) {
    throw new ItemNotFoundError()
  }

  return emailAddress
}

export async function getPasswordResetUserPhoneNumber(
  server: SharedServer,
  passwordResetSessionId: string
): Promise<string> {
  const row = await server.database.queryOne(
    `SELECT user.phone_number FROM verification INNER JOIN user ON verification.user_id = user.id WHERE verification.id = ? AND ${createActionCondition(passwordResetActions)}`,
    [passwordResetSessionId]
  )

  const phoneNumber = row?.stringNullable(0) ?? null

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
  passwordResetSessionToken: string
): Promise<PasswordResetSession> {
  let passwordResetSessionId: string
  let passwordResetSessionSecret: Uint8Array

  try {
    ;({ sessionId: passwordResetSessionId, sessionSecret: passwordResetSessionSecret } =
      parseSessionToken(passwordResetSessionToken))
  } catch {
    throw new InvalidPasswordResetTokenError()
  }

  let passwordResetSession: PasswordResetSession

  try {
    passwordResetSession = await getPasswordReset(server, passwordResetSessionId)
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
  const passwordResetSessionToken = getCookie(request, passwordResetSessionTokenCookieName)

  if (passwordResetSessionToken === null) {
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
  const updateStatement = {
    statement: `UPDATE verification SET identity_verified = 1 WHERE id = ? AND ${createActionCondition(passwordResetActions)} RETURNING id`,
    params: [passwordResetSessionId]
  }

  if (!server.twoFactor) {
    const result = await server.database.query(updateStatement.statement, updateStatement.params)

    if (result.count() < 1) {
      throw new ItemNotFoundError()
    }

    return { twoFactorVerified: false }
  }

  const results = await server.database.transaction([
    // A change of the methods ends resets that got this far, so it has to see this one.
    createSigninMethodLockStatement(userId),
    // For someone with only this method, another code to the same address or number would prove
    // nothing new. Anyone with another method has something better to show.
    createPasswordResetTwoFactorInsertStatement(
      passwordResetSessionId,
      `verification.identity_verified = 0
AND EXISTS (SELECT 1 FROM user WHERE user.id = verification.user_id AND user.two_factor_enabled = 1)
AND EXISTS (SELECT 1 FROM two_factor WHERE two_factor.user_id = verification.user_id AND two_factor.method = ?)
AND NOT EXISTS (SELECT 1 FROM two_factor WHERE two_factor.user_id = verification.user_id AND two_factor.method <> ?)`,
      [verificationMethod, verificationMethod]
    ),
    updateStatement,
    {
      statement:
        "SELECT id FROM verification WHERE target_id = ? AND action = 'password_reset_two_factor'",
      params: [passwordResetSessionId]
    }
  ])

  if (results[2] === undefined || results[2].count() < 1) {
    throw new ItemNotFoundError()
  }

  return { twoFactorVerified: results[3] !== undefined && results[3].count() > 0 }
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
  const updatedAt = createUserUpdatedAtAssignment(now)

  const { authSession, authSessionSecret } = generateAuthSession(server, userId, now)

  const createTwoFactorCondition = (withoutTwoFactor: string) =>
    server.twoFactor ? `AND (${createTwoFactorVerifiedCondition()} OR ${withoutTwoFactor})` : ""

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE user SET password_hash = ?, password_salt = ?, ${updatedAt.assignment} FROM verification
WHERE user.id = verification.user_id
AND verification.id = ?
AND ${createActionCondition(passwordResetActions)}
AND verification.identity_verified = 1
${createTwoFactorCondition("user.two_factor_enabled = 0")}
${createNotPasskeyOnlyCondition(server)}
RETURNING ${server.emailAddressColumn ? "user.email_address" : "NULL AS email_address"}`,
        params: [
          newUserPasswordHash,
          newUserPasswordSalt,
          ...updatedAt.params,
          passwordResetSessionId
        ]
      },
      {
        statement: `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, user_agent${server.clientIPCountryHeader ? ", ip_country" : ""})
SELECT ?, user_id, ?, ?, ?, ?, ?, ?${server.clientIPCountryHeader ? ", ?" : ""} FROM verification
WHERE id = ?
AND ${createActionCondition(passwordResetActions)}
AND identity_verified = 1
${createTwoFactorCondition("EXISTS (SELECT 1 FROM user WHERE user.id = verification.user_id AND user.two_factor_enabled = 0)")}
${createVerificationUserNotPasskeyOnlyCondition(server)}`,
        params: [
          authSession.id,
          authSession.secretHash,
          toUnixSeconds(authSession.createdAt),
          toUnixSeconds(authSession.updatedAt),
          toUnixSeconds(authSession.expiresAt),
          authSession.ipAddress,
          authSession.userAgent,
          ...(server.clientIPCountryHeader ? [authSession.ipCountry] : []),
          passwordResetSessionId
        ]
      },
      ...createTwoFactorVerificationSessionsDeletionStatements(
        server,
        userId,
        "EXISTS (SELECT 1 FROM session WHERE id = ?)",
        [authSession.id]
      ),
      createUserActionsDeletionStatement(
        userId,
        null,
        "EXISTS (SELECT 1 FROM session WHERE id = ?)",
        [authSession.id]
      ),
      createVerificationDeletionStatement(
        `verification.id = ? AND ${createActionCondition(passwordResetActions)} AND EXISTS (SELECT 1 FROM session WHERE id = ?)`,
        [passwordResetSessionId, authSession.id]
      )
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete password reset: ${String(error)}`)
  }

  const [row] = results[0] ?? []

  if (row === undefined) {
    throw new ItemNotFoundError()
  }

  return { authSession, authSessionSecret, userEmailAddress: row.stringNullable(0) }
}

export async function deletePasswordResetSession(
  server: Server,
  passwordResetSessionId: string
): Promise<void> {
  await deleteVerification(server, passwordResetSessionId, passwordResetActions)
}
