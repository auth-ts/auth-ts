import type { Row, Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionExpiration } from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { generateEmailCode } from "./email_code"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { argon2idKey, generateHashingSalt } from "./hashing"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import { generateItemId } from "./random"
import type { Server, SharedServer } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createNotPasskeyOnlyCondition, createUserIdNotPasskeyOnlyCondition } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createTwoFactorVerificationSessionsDeletionStatements } from "./two_factor"
import { hashUserPassword } from "./user"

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

  const emailCode = generateEmailCode()
  const emailCodeSalt = generateHashingSalt()
  const emailCodeHash = await hashPasswordResetEmailCode(server, emailCode, emailCodeSalt)

  let row: Row | null

  try {
    row = await server.database.queryOne(
      `INSERT INTO password_reset_session (id, user_id, secret_hash, email_code_hash, email_code_salt, created_at${startedWithUsername ? ", started_with_username" : ""})
SELECT ?, user.id, ?, ?, ?, ?${startedWithUsername ? ", 1" : ""} FROM user
WHERE user.email_address = ?
${createNotPasskeyOnlyCondition(server)}
RETURNING user_id`,
      [id, secretHash, emailCodeHash, emailCodeSalt, toUnixSeconds(now), userEmailAddress]
    )
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into password_reset_session table: ${String(error)}`)
  }

  if (row === null) {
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

  const phoneCode = generatePhoneCode()
  const phoneCodeSalt = generateHashingSalt()
  const phoneCodeHash = await hashPhoneCode(server, phoneCode, phoneCodeSalt)

  let row: Row | null

  try {
    row = await server.database.queryOne(
      `INSERT INTO password_reset_session (id, user_id, secret_hash, phone_code_hash, phone_code_salt, created_at${startedWithUsername ? ", started_with_username" : ""})
SELECT ?, user.id, ?, ?, ?, ?${startedWithUsername ? ", 1" : ""} FROM user
WHERE user.phone_number = ?
${createNotPasskeyOnlyCondition(server)}
RETURNING user_id`,
      [id, secretHash, phoneCodeHash, phoneCodeSalt, toUnixSeconds(now), userPhoneNumber]
    )
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into password_reset_session table: ${String(error)}`)
  }

  if (row === null) {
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
    `SELECT user_id, secret_hash, identity_verified, created_at, ${[
      server.passwordResetEmailCodeColumns
        ? "email_code_hash, email_code_salt"
        : "NULL AS email_code_hash, NULL AS email_code_salt",
      server.passwordResetPhoneCodeColumns
        ? "phone_code_hash, phone_code_salt"
        : "NULL AS phone_code_hash, NULL AS phone_code_salt",
      server.username ? "started_with_username" : "0 AS started_with_username",
      server.twoFactor ? "two_factor_verified" : "0 AS two_factor_verified"
    ].join(", ")} FROM password_reset_session WHERE id = ?`,
    [passwordResetSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const passwordResetSession: PasswordResetSession = {
    id: passwordResetSessionId,
    userId: row.string(0),
    secretHash: row.bytes(1),
    emailCodeHash: row.bytesNullable(4),
    emailCodeSalt: row.bytesNullable(5),
    phoneCodeHash: row.bytesNullable(6),
    phoneCodeSalt: row.bytesNullable(7),
    startedWithUsername: Boolean(row.number(8)),
    identityVerified: Boolean(row.number(2)),
    twoFactorVerified: Boolean(row.number(9)),
    createdAt: fromUnixSeconds(row.number(3))
  }

  if (Date.now() - passwordResetSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return passwordResetSession
}

export async function getPasswordResetUserEmailAddress(
  server: SharedServer,
  passwordResetSessionId: string
): Promise<string> {
  const row = await server.database.queryOne(
    "SELECT user.email_address FROM password_reset_session INNER JOIN user ON password_reset_session.user_id = user.id WHERE password_reset_session.id = ?",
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
    "SELECT user.phone_number FROM password_reset_session INNER JOIN user ON password_reset_session.user_id = user.id WHERE password_reset_session.id = ?",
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
  verificationMethod: "email_code" | "phone_code"
): Promise<void> {
  if (!server.twoFactor) {
    await server.database.execute(
      "UPDATE password_reset_session SET identity_verified = 1 WHERE id = ? AND identity_verified = 0",
      [passwordResetSessionId]
    )

    return
  }

  // Another code to the same address or number would prove nothing new.
  await server.database.execute(
    `UPDATE password_reset_session SET identity_verified = 1,
two_factor_verified = CASE WHEN user_id IN (SELECT id FROM user WHERE two_factor_method = ?) THEN 1 ELSE 0 END
WHERE id = ? AND identity_verified = 0`,
    [verificationMethod, passwordResetSessionId]
  )
}

export async function completePasswordReset(
  server: Server,
  passwordResetSessionId: string,
  userId: string,
  newUserPassword: string
): Promise<{ authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const newUserPasswordSalt = generateHashingSalt()
  const newUserPasswordHash = await hashUserPassword(server, newUserPassword, newUserPasswordSalt)

  const authSessionId = generateItemId()
  const authSessionSecret = generateSessionSecret()
  const authSessionSecretHash = hashSessionSecret(authSessionSecret)

  const twoFactorCondition = server.twoFactor
    ? "AND (password_reset_session.two_factor_verified = 1 OR password_reset_session.user_id IN (SELECT id FROM user WHERE two_factor_method IS NULL))"
    : ""

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE user SET password_hash = ?, password_salt = ? FROM password_reset_session
WHERE user.id = password_reset_session.user_id
AND password_reset_session.id = ?
AND password_reset_session.identity_verified = 1
${twoFactorCondition}
${createNotPasskeyOnlyCondition(server)}
RETURNING user.id`,
        params: [newUserPasswordHash, newUserPasswordSalt, passwordResetSessionId]
      },
      {
        statement: `INSERT INTO auth_session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, ip_country, user_agent)
SELECT ?, user_id, ?, ?, ?, ?, ?, ?, ? FROM password_reset_session
WHERE id = ?
AND identity_verified = 1
${twoFactorCondition}
${createUserIdNotPasskeyOnlyCondition(server)}`,
        params: [
          authSessionId,
          authSessionSecretHash,
          toUnixSeconds(now),
          toUnixSeconds(now),
          toUnixSeconds(createAuthSessionExpiration(server, now)),
          server.ipAddress,
          server.ipCountry,
          server.userAgent,
          passwordResetSessionId
        ]
      },
      ...createTwoFactorVerificationSessionsDeletionStatements(
        server,
        userId,
        "EXISTS (SELECT 1 FROM auth_session WHERE id = ?)",
        [authSessionId]
      ),
      {
        statement:
          "DELETE FROM password_reset_session WHERE id = ? AND EXISTS (SELECT 1 FROM auth_session WHERE id = ?)",
        params: [passwordResetSessionId, authSessionId]
      }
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

  const authSession: AuthSession = {
    id: authSessionId,
    userId: row.string(0),
    secretHash: authSessionSecretHash,
    createdAt: now,
    updatedAt: now,
    expiresAt: createAuthSessionExpiration(server, now),
    ipAddress: server.ipAddress,
    ipCountry: server.ipCountry,
    userAgent: server.userAgent
  }

  return { authSession, authSessionSecret }
}

export async function deletePasswordResetSession(
  server: Server,
  passwordResetSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    ...(server.twoFactor
      ? [
          {
            statement:
              "DELETE FROM two_factor_verification_session WHERE password_reset_session_id = ?",
            params: [passwordResetSessionId]
          }
        ]
      : []),
    {
      statement: "DELETE FROM password_reset_session WHERE id = ? RETURNING id",
      params: [passwordResetSessionId]
    }
  ])

  const passwordResetSessionRows = results.at(-1)

  if (passwordResetSessionRows === undefined || passwordResetSessionRows.count() < 1) {
    throw new ItemNotFoundError()
  }
}
