import type { VerifyingAction } from "./action_definitions"
import type { DatabaseStatement } from "./database"
import { ItemNotFoundError } from "./errors"
import {
  emailTypeTwoFactorEmailCode,
  logRequestEmail,
  logRequestPhoneMessage,
  phoneMessageTypeTwoFactorPhoneCode
} from "./logging"
import { generateItemId } from "./random"
import { hashRecoveryCode, verifyRecoveryCodePattern } from "./recovery_code"
import type { Server } from "./server"
import { createSigninMethodLockStatement } from "./signin_method"
import { toUnixSeconds } from "./time"
import { verifyTOTP } from "./totp"
import { decryptTOTPKey, encryptTOTPKey } from "./totp_key_encryption"

// A verified code. Accepting it and using it up happen in one transaction, so it only works once.
export interface TwoFactorProof {
  condition: string
  params: unknown[]
  createUseStatements(condition: string, params: unknown[]): DatabaseStatement[]
}

// Emailed and texted codes end with the session they belong to.
export const sentCodeProof: TwoFactorProof = {
  condition: "1 = 1",
  params: [],
  createUseStatements: () => []
}

// The sessions only have the columns of the codes an app offers.
export function getTwoFactorCodeColumns(server: Server): string {
  const emailCodeColumns = server.twoFactorEmailCode
    ? "email_code_hash, email_code_salt"
    : "NULL AS email_code_hash, NULL AS email_code_salt"

  const phoneCodeColumns = server.twoFactorPhoneCode
    ? "phone_code_hash, phone_code_salt, phone_code_created_at"
    : "NULL AS phone_code_hash, NULL AS phone_code_salt, NULL AS phone_code_created_at"

  return `${emailCodeColumns}, ${phoneCodeColumns}`
}

export async function sendTwoFactorEmailCode(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  emailAddress: string,
  emailCode: string
): Promise<void> {
  await server.twoFactorSenders.sendTwoFactorEmailCode?.(emailAddress, emailCode)
  logRequestEmail(server, requestId, clientIPAddress, emailAddress, emailTypeTwoFactorEmailCode)
}

export async function sendTwoFactorPhoneCode(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  phoneNumber: string,
  phoneCode: string
): Promise<void> {
  await server.twoFactorSenders.sendTwoFactorPhoneCode?.(phoneNumber, phoneCode)

  logRequestPhoneMessage(
    server,
    requestId,
    clientIPAddress,
    phoneNumber,
    phoneMessageTypeTwoFactorPhoneCode
  )
}

// Returns null for an incorrect code.
export async function verifyUserTOTP(
  server: Server,
  userId: string,
  totp: string
): Promise<TwoFactorProof | null> {
  const row = await server.database.queryOne(
    "SELECT id, encrypted_key, last_used_time_step FROM totp_credential WHERE user_id = ?",
    [userId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const totpCredentialId = row.string(0)

  const { totpKey, encryptedWithOlderKey } = await decryptTOTPKey(server, userId, row.bytes(1))
  const timeStep = verifyTOTP(totpKey, totp)

  if (timeStep === null || timeStep <= row.number(2)) {
    return null
  }

  const encryptedKey = encryptedWithOlderKey ? await encryptTOTPKey(server, userId, totpKey) : null

  return {
    condition: "EXISTS (SELECT 1 FROM totp_credential WHERE id = ? AND last_used_time_step < ?)",
    params: [totpCredentialId, timeStep],
    createUseStatements: (condition, params) => [
      {
        statement: `UPDATE totp_credential SET last_used_time_step = ?${encryptedKey === null ? "" : ", encrypted_key = ?"}
WHERE id = ? AND last_used_time_step < ? AND ${condition}`,
        params: [
          timeStep,
          ...(encryptedKey === null ? [] : [encryptedKey]),
          totpCredentialId,
          timeStep,
          ...params
        ]
      }
    ]
  }
}

// Returns null for an incorrect code.
export async function verifyUserRecoveryCode(
  server: Server,
  userId: string,
  recoveryCode: string
): Promise<TwoFactorProof | null> {
  if (!verifyRecoveryCodePattern(recoveryCode)) {
    return null
  }

  const recoveryCodeHash = hashRecoveryCode(recoveryCode)

  const row = await server.database.queryOne(
    "SELECT id FROM recovery_code WHERE user_id = ? AND code_hash = ?",
    [userId, recoveryCodeHash]
  )

  if (row === null) {
    return null
  }

  return {
    condition: "EXISTS (SELECT 1 FROM recovery_code WHERE user_id = ? AND code_hash = ?)",
    params: [userId, recoveryCodeHash],
    createUseStatements: (condition, params) => [
      {
        statement: `DELETE FROM recovery_code WHERE user_id = ? AND code_hash = ? AND ${condition}`,
        params: [userId, recoveryCodeHash, ...params]
      }
    ]
  }
}

export function createTOTPCredentialInsertStatement(
  userId: string,
  encryptedTOTPKey: Uint8Array,
  lastUsedTimeStep: number,
  createdAt: Date,
  condition: string,
  conditionParams: unknown[]
): DatabaseStatement {
  return {
    statement: `INSERT INTO totp_credential (id, user_id, encrypted_key, last_used_time_step, created_at)
SELECT ?, id, ?, ?, ? FROM user WHERE id = ? AND ${condition}`,
    params: [
      generateItemId(),
      encryptedTOTPKey,
      lastUsedTimeStep,
      toUnixSeconds(createdAt),
      userId,
      ...conditionParams
    ]
  }
}

// Ends pending second steps, since they belong to the credentials before a change.
export function createTwoFactorVerificationSessionsDeletionStatements(
  server: Server,
  userId: string,
  condition: string,
  conditionParams: unknown[]
): DatabaseStatement[] {
  return server.twoFactor
    ? [
        {
          statement: `DELETE FROM two_factor_verification_session WHERE user_id = ? AND ${condition}`,
          params: [userId, ...conditionParams]
        }
      ]
    : []
}

// Runs after a statement that cleared user.two_factor_method, when the condition shows it did.
export function createTwoFactorCleanupStatements(
  server: Server,
  userId: string,
  condition: string,
  conditionParams: unknown[]
): DatabaseStatement[] {
  if (!server.twoFactor) {
    return []
  }

  return [
    ...createTwoFactorVerificationSessionsDeletionStatements(
      server,
      userId,
      condition,
      conditionParams
    ),
    {
      statement: `DELETE FROM two_factor_registration_session WHERE auth_session_id IN (SELECT id FROM auth_session WHERE user_id = ?) AND ${condition}`,
      params: [userId, ...conditionParams]
    },
    ...(server.twoFactorTOTP
      ? [
          {
            statement: `DELETE FROM totp_credential WHERE user_id = ? AND ${condition}`,
            params: [userId, ...conditionParams]
          }
        ]
      : []),
    // Passkey-only accounts use the same codes.
    ...(server.passkeyOnlyTables
      ? []
      : [
          {
            statement: `DELETE FROM recovery_code WHERE user_id = ? AND ${condition}`,
            params: [userId, ...conditionParams]
          }
        ])
  ]
}

export async function completeIdentityVerificationWithTwoFactor(
  server: Server,
  identityVerificationSessionId: string,
  verifyingAction: VerifyingAction,
  verifyingActionId: string,
  userId: string,
  proof: TwoFactorProof
): Promise<void> {
  const table = `${verifyingAction}_session`

  const sessionCondition =
    "EXISTS (SELECT 1 FROM identity_verification_session WHERE id = ? AND user_password_verified = 1)"

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: `UPDATE ${table} SET identity_verified = 1 WHERE id = ? AND ${sessionCondition} AND ${proof.condition} RETURNING id`,
      params: [verifyingActionId, identityVerificationSessionId, ...proof.params]
    },
    ...proof.createUseStatements(sessionCondition, [identityVerificationSessionId]),
    {
      statement: `DELETE FROM identity_verification_session WHERE id = ? AND EXISTS (SELECT 1 FROM ${table} WHERE id = ? AND identity_verified = 1)`,
      params: [identityVerificationSessionId, verifyingActionId]
    }
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}
