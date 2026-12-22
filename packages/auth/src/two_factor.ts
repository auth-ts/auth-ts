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
import type { Server, SharedServer } from "./server"
import { createSigninMethodLockStatement } from "./signin_method"
import { toUnixSeconds } from "./time"
import { verifyTOTP } from "./totp"
import { decryptTOTPKey, encryptTOTPKey } from "./totp_key_encryption"
import type { TwoFactorMethod } from "./two_factor_options"
import {
  createActionCondition,
  createUserActionCondition,
  createUserActionsDeletionStatement,
  createVerificationDeletionStatement,
  passwordResetActions
} from "./verification"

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

// Authenticator apps are first, since nothing has to be sent.
const twoFactorMethods: TwoFactorMethod[] = ["totp", "email_code", "phone_code"]

// What the user set up, even if the app doesn't offer it any more.
export async function getUserTwoFactorMethods(
  server: SharedServer,
  userId: string
): Promise<TwoFactorMethod[]> {
  if (!server.twoFactor) {
    return []
  }

  return await getEnrolledTwoFactorMethods(server, userId, "")
}

async function getEnrolledTwoFactorMethods(
  server: SharedServer,
  userId: string,
  condition: string
): Promise<TwoFactorMethod[]> {
  const rows = await server.database.query(
    `SELECT method FROM two_factor WHERE user_id = ? ${condition}`,
    [userId]
  )

  const enrolledMethods = new Set(Array.from(rows, (row) => row.string(0)))
  return twoFactorMethods.filter((method) => enrolledMethods.has(method))
}

// What the user can use now. Someone with none of these left needs a recovery code.
export async function getUserAvailableTwoFactorMethods(
  server: Server,
  userId: string
): Promise<TwoFactorMethod[]> {
  if (!server.twoFactor) {
    return []
  }

  // Removing an option and its columns deletes what a method needs. Someone who used it has to add
  // that again, even if the option comes back.
  const conditions = [
    ...(server.twoFactorTOTP ? ["(method = 'totp' AND key IS NOT NULL)"] : []),
    ...(server.twoFactorEmailCode ? [createContactCondition("email_code", "email_address")] : []),
    ...(server.twoFactorPhoneCode ? [createContactCondition("phone_code", "phone_number")] : [])
  ]

  return await getEnrolledTwoFactorMethods(server, userId, `AND (${conditions.join(" OR ")})`)
}

function createContactCondition(method: TwoFactorMethod, column: string): string {
  return `(method = '${method}' AND EXISTS (SELECT 1 FROM user WHERE user.id = two_factor.user_id AND user.${column} IS NOT NULL))`
}

// For a query that reads the user.
export function createUserTwoFactorMethodCondition(method: TwoFactorMethod): string {
  return `EXISTS (SELECT 1 FROM two_factor WHERE two_factor.user_id = user.id AND two_factor.method = '${method}')`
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
    "SELECT id, key, last_used_time_step FROM two_factor WHERE user_id = ? AND method = 'totp'",
    [userId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const twoFactorId = row.string(0)

  const { totpKey, encryptedWithOlderKey } = await decryptTOTPKey(server, userId, row.bytes(1))
  const timeStep = verifyTOTP(totpKey, totp)

  if (timeStep === null || timeStep <= row.number(2)) {
    return null
  }

  const encryptedKey = encryptedWithOlderKey ? await encryptTOTPKey(server, userId, totpKey) : null

  return {
    condition: "EXISTS (SELECT 1 FROM two_factor WHERE id = ? AND last_used_time_step < ?)",
    params: [twoFactorId, timeStep],
    createUseStatements: (condition, params) => [
      {
        statement: `UPDATE two_factor SET last_used_time_step = ?${encryptedKey === null ? "" : ", key = ?"}
WHERE id = ? AND last_used_time_step < ? AND ${condition}`,
        params: [
          timeStep,
          ...(encryptedKey === null ? [] : [encryptedKey]),
          twoFactorId,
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

// The first statement ends the method's earlier enrollment, and the second returns the new row.
export function createTwoFactorInsertStatements(
  userId: string,
  method: TwoFactorMethod,
  // Only for an authenticator app.
  totpCredential: { encryptedTOTPKey: Uint8Array; lastUsedTimeStep: number } | null,
  createdAt: Date,
  condition: string,
  conditionParams: unknown[]
): DatabaseStatement[] {
  return [
    {
      statement: `DELETE FROM two_factor WHERE user_id = ? AND method = ? AND ${condition}`,
      params: [userId, method, ...conditionParams]
    },
    {
      statement: `INSERT INTO two_factor (id, user_id, method${totpCredential === null ? "" : ", key, last_used_time_step"}, created_at)
SELECT ?, id, ?${totpCredential === null ? "" : ", ?, ?"}, ? FROM user WHERE id = ? AND ${condition}
RETURNING id`,
      params: [
        generateItemId(),
        method,
        ...(totpCredential === null
          ? []
          : [totpCredential.encryptedTOTPKey, totpCredential.lastUsedTimeStep]),
        toUnixSeconds(createdAt),
        userId,
        ...conditionParams
      ]
    }
  ]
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

// Runs when the enrolled methods change. Everything here was allowed or checked with the methods
// before that. Another pending change could otherwise add a method without a second step, or remove
// one that became the last without saying so. A password reset whose code was used can't ask for a
// second step again, so it has to start over.
export function createTwoFactorChangeDeletionStatements(
  userId: string,
  // Stays when a later statement still has to read it.
  currentId: string | null,
  condition: string,
  conditionParams: unknown[]
): DatabaseStatement[] {
  return [
    createVerificationDeletionStatement(
      `verification.user_id = ? AND (verification.action IN ('two_factor_verification', 'remembered_device')
OR (${createActionCondition(passwordResetActions)} AND verification.identity_verified = 1)) AND ${condition}`,
      [userId, ...conditionParams]
    ),
    createUserActionsDeletionStatement(userId, currentId, condition, conditionParams)
  ]
}

// Runs before the password is removed, while the condition shows whether that will happen. Afterwards
// it can't be told from an earlier removal, and this would end what was started since.
export function createPasswordRemovalCleanupStatements(
  server: Server,
  userId: string,
  passwordUpdateSessionId: string,
  condition: string,
  conditionParams: unknown[]
): DatabaseStatement[] {
  if (!server.twoFactor) {
    return [
      createUserActionsDeletionStatement(
        userId,
        passwordUpdateSessionId,
        condition,
        conditionParams
      )
    ]
  }

  return [
    {
      statement: `DELETE FROM two_factor WHERE user_id = ? AND ${condition}`,
      params: [userId, ...conditionParams]
    },
    ...createTwoFactorRecoveryCodesDeletionStatements(server, userId, condition, conditionParams),
    ...createTwoFactorChangeDeletionStatements(
      userId,
      passwordUpdateSessionId,
      condition,
      conditionParams
    )
  ]
}

export function createTwoFactorRecoveryCodesDeletionStatements(
  server: Server,
  userId: string,
  condition: string,
  conditionParams: unknown[]
): DatabaseStatement[] {
  // Passkey-only accounts use the same codes.
  return server.passkeyOnlyTables
    ? []
    : [
        {
          statement: `DELETE FROM recovery_code WHERE user_id = ? AND ${condition}`,
          params: [userId, ...conditionParams]
        }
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
