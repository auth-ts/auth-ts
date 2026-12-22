import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { generateEmailCode, hashEmailCode } from "./email_code"
import { ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionTwoFactorRegistration
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generatePhoneCode, hashPhoneCode } from "./phone_code"
import { createRecoveryCodes, getUserRecoveryCodeCount } from "./recovery_code"
import { generateTOTPKey } from "./totp"
import { decryptTOTPKey, encryptTOTPKey } from "./totp_key_encryption"
import {
  createTOTPCredentialInsertStatement,
  createTwoFactorVerificationSessionsDeletionStatements
} from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"

export interface TwoFactorRegistrationSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  totpKeyIssued: boolean
  emailCodeHash: Uint8Array | null
  emailCodeSalt: Uint8Array | null
  phoneCodeHash: Uint8Array | null
  phoneCodeSalt: Uint8Array | null
  phoneCodeCreatedAt: Date | null
  createdAt: Date
}

export async function createTwoFactorRegistrationSession(
  server: Server,
  authSessionId: string
): Promise<{
  twoFactorRegistrationSessionId: string
  twoFactorRegistrationSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()
  const twoFactorRegistrationSessionId = generateItemId()
  const twoFactorRegistrationSessionSecret = generateSessionSecret()

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      authSessionId,
      identityVerificationSessionVerifyingActionTwoFactorRegistration,
      twoFactorRegistrationSessionId,
      now
    )

  try {
    await server.database.transaction([
      {
        statement:
          "INSERT INTO two_factor_registration_session (id, auth_session_id, secret_hash, created_at) VALUES (?, ?, ?, ?)",
        params: [
          twoFactorRegistrationSessionId,
          authSessionId,
          hashSessionSecret(twoFactorRegistrationSessionSecret),
          toUnixSeconds(now)
        ]
      },
      createIdentityVerificationSessionInsertStatement(identityVerificationSession)
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError()
    }

    throw new Error(`failed to create two factor registration session: ${String(error)}`)
  }

  return {
    twoFactorRegistrationSessionId,
    twoFactorRegistrationSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getTwoFactorRegistrationSession(
  server: Server,
  twoFactorRegistrationSessionId: string
): Promise<TwoFactorRegistrationSession> {
  const row = await server.database.queryOne(
    `SELECT auth_session_id, secret_hash, identity_verified, created_at, ${[
      server.twoFactorTOTP
        ? "CASE WHEN encrypted_totp_key IS NULL THEN 0 ELSE 1 END AS totp_key_issued"
        : "0 AS totp_key_issued",
      server.twoFactorEmailCode
        ? "email_code_hash, email_code_salt"
        : "NULL AS email_code_hash, NULL AS email_code_salt",
      server.twoFactorPhoneCode
        ? "phone_code_hash, phone_code_salt, phone_code_created_at"
        : "NULL AS phone_code_hash, NULL AS phone_code_salt, NULL AS phone_code_created_at"
    ].join(", ")} FROM two_factor_registration_session WHERE id = ?`,
    [twoFactorRegistrationSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const twoFactorRegistrationSession: TwoFactorRegistrationSession = {
    id: twoFactorRegistrationSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    identityVerified: Boolean(row.number(2)),
    totpKeyIssued: Boolean(row.number(4)),
    emailCodeHash: row.bytesNullable(5),
    emailCodeSalt: row.bytesNullable(6),
    phoneCodeHash: row.bytesNullable(7),
    phoneCodeSalt: row.bytesNullable(8),
    phoneCodeCreatedAt: row.get(9) === null ? null : fromUnixSeconds(row.number(9)),
    createdAt: fromUnixSeconds(row.number(3))
  }

  if (Date.now() - twoFactorRegistrationSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return twoFactorRegistrationSession
}

export class InvalidTwoFactorRegistrationSessionTokenError extends Error {
  constructor() {
    super("invalid two factor registration session token")
  }
}

export async function validateTwoFactorRegistrationSessionToken(
  server: Server,
  twoFactorRegistrationSessionToken: string
): Promise<TwoFactorRegistrationSession> {
  let twoFactorRegistrationSessionId: string
  let twoFactorRegistrationSessionSecret: Uint8Array

  try {
    ;({
      sessionId: twoFactorRegistrationSessionId,
      sessionSecret: twoFactorRegistrationSessionSecret
    } = parseSessionToken(twoFactorRegistrationSessionToken))
  } catch {
    throw new InvalidTwoFactorRegistrationSessionTokenError()
  }

  let twoFactorRegistrationSession: TwoFactorRegistrationSession

  try {
    twoFactorRegistrationSession = await getTwoFactorRegistrationSession(
      server,
      twoFactorRegistrationSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidTwoFactorRegistrationSessionTokenError()
    }

    throw new Error(`failed to get two factor registration session: ${String(error)}`)
  }

  if (
    !constantTimeCompare(
      hashSessionSecret(twoFactorRegistrationSessionSecret),
      twoFactorRegistrationSession.secretHash
    )
  ) {
    throw new InvalidTwoFactorRegistrationSessionTokenError()
  }

  return twoFactorRegistrationSession
}

export async function validateRequestTwoFactorRegistrationSessionToken(
  server: Server,
  request: Request
): Promise<{
  twoFactorRegistrationSession: TwoFactorRegistrationSession
  twoFactorRegistrationSessionToken: string
}> {
  const twoFactorRegistrationSessionToken = getCookie(
    request,
    sessionTokenCookieNames.twoFactorRegistrationSessionToken
  )

  // The table only exists with the option.
  if (twoFactorRegistrationSessionToken === null || !server.twoFactor) {
    throw new InvalidTwoFactorRegistrationSessionTokenError()
  }

  const twoFactorRegistrationSession = await validateTwoFactorRegistrationSessionToken(
    server,
    twoFactorRegistrationSessionToken
  )

  return { twoFactorRegistrationSession, twoFactorRegistrationSessionToken }
}

export async function deleteTwoFactorRegistrationSession(
  server: Server,
  twoFactorRegistrationSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement:
        "DELETE FROM identity_verification_session WHERE verifying_action = 'two_factor_registration' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM two_factor_registration_session WHERE id = ?)",
      params: [twoFactorRegistrationSessionId, twoFactorRegistrationSessionId]
    },
    {
      statement: "DELETE FROM two_factor_registration_session WHERE id = ? RETURNING id",
      params: [twoFactorRegistrationSessionId]
    }
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function issueTwoFactorRegistrationSessionTOTPKey(
  server: Server,
  twoFactorRegistrationSessionId: string,
  userId: string
): Promise<Uint8Array> {
  const totpKey = generateTOTPKey()

  const result = await server.database.query(
    "UPDATE two_factor_registration_session SET encrypted_totp_key = ? WHERE id = ? AND identity_verified = 1 RETURNING id",
    [await encryptTOTPKey(server, userId, totpKey), twoFactorRegistrationSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return totpKey
}

export async function getTwoFactorRegistrationSessionTOTPKey(
  server: Server,
  twoFactorRegistrationSessionId: string,
  userId: string
): Promise<Uint8Array> {
  const row = await server.database.queryOne(
    "SELECT encrypted_totp_key FROM two_factor_registration_session WHERE id = ?",
    [twoFactorRegistrationSessionId]
  )

  const encryptedTOTPKey = row?.bytesNullable(0) ?? null

  if (encryptedTOTPKey === null) {
    throw new ItemNotFoundError()
  }

  const { totpKey } = await decryptTOTPKey(server, userId, encryptedTOTPKey)
  return totpKey
}

export async function issueTwoFactorRegistrationSessionEmailCode(
  server: Server,
  twoFactorRegistrationSessionId: string
): Promise<string> {
  const emailCode = generateEmailCode()
  const emailCodeSalt = generateHashingSalt()
  const emailCodeHash = await hashEmailCode(server, emailCode, emailCodeSalt)

  const result = await server.database.query(
    "UPDATE two_factor_registration_session SET email_code_hash = ?, email_code_salt = ? WHERE id = ? AND identity_verified = 1 RETURNING id",
    [emailCodeHash, emailCodeSalt, twoFactorRegistrationSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return emailCode
}

export async function issueTwoFactorRegistrationSessionPhoneCode(
  server: Server,
  twoFactorRegistrationSessionId: string
): Promise<string> {
  const phoneCode = generatePhoneCode()
  const phoneCodeSalt = generateHashingSalt()
  const phoneCodeHash = await hashPhoneCode(server, phoneCode, phoneCodeSalt)

  const result = await server.database.query(
    "UPDATE two_factor_registration_session SET phone_code_hash = ?, phone_code_salt = ?, phone_code_created_at = ? WHERE id = ? AND identity_verified = 1 RETURNING id",
    [phoneCodeHash, phoneCodeSalt, toUnixSeconds(new Date()), twoFactorRegistrationSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return phoneCode
}

// Returns new recovery codes when the user has none left, and null otherwise.
export async function completeTwoFactorRegistration(
  server: Server,
  twoFactorRegistrationSessionId: string,
  userId: string,
  twoFactorMethod: TwoFactorMethod,
  // The key and the time step of the code that verified it.
  totpCredential: { totpKey: Uint8Array; timeStep: number } | null
): Promise<string[] | null> {
  const now = getCurrentTimeSecondPrecision()

  const contactCondition = {
    email_code: " AND email_address IS NOT NULL",
    phone_code: " AND phone_number IS NOT NULL",
    totp: ""
  }[twoFactorMethod]

  const passkeyOnlyCondition = server.passkeyOnlyTables ? " AND passkey_only = 0" : ""

  const condition = `EXISTS (SELECT 1 FROM two_factor_registration_session WHERE id = ? AND identity_verified = 1)
AND EXISTS (SELECT 1 FROM user WHERE id = ? AND password_hash IS NOT NULL${contactCondition}${passkeyOnlyCondition})`

  const conditionParams = [twoFactorRegistrationSessionId, userId]

  const newRecoveryCodes =
    (await getUserRecoveryCodeCount(server, userId)) < 1
      ? createRecoveryCodes(userId, condition, conditionParams, now)
      : null

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    ...(server.twoFactorTOTP
      ? [
          {
            statement: `DELETE FROM totp_credential WHERE user_id = ? AND ${condition}`,
            params: [userId, ...conditionParams]
          }
        ]
      : []),
    ...(totpCredential === null
      ? []
      : [
          createTOTPCredentialInsertStatement(
            userId,
            await encryptTOTPKey(server, userId, totpCredential.totpKey),
            totpCredential.timeStep,
            now,
            condition,
            conditionParams
          )
        ]),
    ...(newRecoveryCodes?.statements ?? []),
    ...createTwoFactorVerificationSessionsDeletionStatements(
      server,
      userId,
      condition,
      conditionParams
    ),
    {
      statement: `UPDATE user SET two_factor_method = ? WHERE id = ? AND ${condition} RETURNING id`,
      params: [twoFactorMethod, userId, ...conditionParams]
    },
    {
      statement: `DELETE FROM two_factor_registration_session WHERE id = ? AND identity_verified = 1`,
      params: [twoFactorRegistrationSessionId]
    }
  ])

  const userRows = results.at(-2)

  if (userRows === undefined || userRows.count() < 1) {
    throw new ItemNotFoundError()
  }

  return newRecoveryCodes?.recoveryCodes ?? null
}
