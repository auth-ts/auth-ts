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
import { createUserActionCondition, createVerificationDeletionStatement } from "./verification"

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
    "SELECT id, key, last_used_time_step FROM totp_credential WHERE user_id = ?",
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
        statement: `UPDATE totp_credential SET last_used_time_step = ?${encryptedKey === null ? "" : ", key = ?"}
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
    statement: `INSERT INTO totp_credential (id, user_id, key, last_used_time_step, created_at)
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

// Ends pending second steps and forgets devices, since they belong to the credentials before a change.
export function createTwoFactorVerificationSessionsDeletionStatements(
  server: Server,
  userId: string,
  condition: string,
  conditionParams: unknown[]
): DatabaseStatement[] {
  return server.twoFactor
    ? [
        createVerificationDeletionStatement(
          `verification.user_id = ? AND verification.action IN ('two_factor_verification', 'remembered_device') AND ${condition}`,
          [userId, ...conditionParams]
        )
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
    createVerificationDeletionStatement(
      `verification.user_id = ? AND verification.action IN ('two_factor_verification', 'two_factor_registration', 'remembered_device') AND ${condition}`,
      [userId, ...conditionParams]
    ),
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
  const verifyingActionCondition = createUserActionCondition(verifyingAction)

  const sessionCondition =
    "EXISTS (SELECT 1 FROM verification WHERE target_id = ? AND action = 'identity_verification_user_password' AND identity_verified = 1)"

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: `UPDATE verification SET identity_verified = 1 WHERE id = ? AND ${verifyingActionCondition} AND ${sessionCondition} AND ${proof.condition} RETURNING id`,
      params: [verifyingActionId, identityVerificationSessionId, ...proof.params]
    },
    ...proof.createUseStatements(sessionCondition, [identityVerificationSessionId]),
    createVerificationDeletionStatement(
      `verification.id = ? AND verification.action = 'identity_verification' AND EXISTS (SELECT 1 FROM verification WHERE id = ? AND ${verifyingActionCondition} AND identity_verified = 1)`,
      [identityVerificationSessionId, verifyingActionId]
    )
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}
