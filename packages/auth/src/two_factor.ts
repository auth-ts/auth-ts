import type { VerifyingAction } from "./action_definitions"
import { type Check, type InsertStep, parent, type SilentWriteStep } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import {
  emailTypeTwoFactorEmailCode,
  logRequestEmail,
  logRequestPhoneMessage,
  phoneMessageTypeTwoFactorPhoneCode
} from "./logging"
import { createId, createIdValues } from "./ids"
import { hashRecoveryCode, verifyRecoveryCodePattern } from "./recovery_code"
import type { ActionServer, Server, SharedServer } from "./server"
import { createSigninMethodLockStep } from "./signin_method"
import { verifyTOTP } from "./totp"
import { decryptTOTPCredential, encryptTOTPCredential } from "./totp_key_encryption"
import type { TwoFactorMethod } from "./two_factor_options"
import type { User } from "./user"
import {
  createUserActionsDeletionStep,
  createVerificationDeletionStep,
  getUserActions,
  verifiedIdentityValues,
  passwordResetActions
} from "./verification"

// A verified code. Accepting it and using it up happen in one transaction, so it only works once.
export interface TwoFactorProof {
  when: Check[]
  createUseSteps(when: Check[]): SilentWriteStep[]
}

// Sending another code while one is being checked makes the first one useless.
export function createSentCodeProof(
  twoFactorVerificationSessionId: string,
  method: "email_code" | "phone_code",
  codeHash: Uint8Array
): TwoFactorProof {
  return {
    when: [
      {
        exists: "verification",
        where: {
          targetId: twoFactorVerificationSessionId,
          action: `two_factor_verification_${method}`,
          codeHash
        }
      }
    ],
    createUseSteps: () => []
  }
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

  const records = await server.database.findMany("twoFactor", {
    where: { userId },
    select: ["method"]
  })

  return twoFactorMethods.filter((method) => records.some((record) => record.method === method))
}

// What the user can use now. Someone with none of these left needs a recovery code.
export async function getUserAvailableTwoFactorMethods(
  server: Server,
  userId: string
): Promise<TwoFactorMethod[]> {
  if (!server.twoFactor) {
    return []
  }

  const records = await server.database.findMany("twoFactor", {
    where: { userId },
    select: ["method", ...(server.twoFactorTOTP ? (["key"] as const) : [])],
    include: {
      user: {
        table: "user",
        where: { id: parent("userId") },
        select: [
          ...(server.twoFactorEmailCode ? (["emailAddress"] as const) : []),
          ...(server.twoFactorPhoneCode ? (["phoneNumber"] as const) : [])
        ]
      }
    }
  })

  // Removing an option and its columns deletes what a method needs. Someone who used it has to add
  // that again, even if the option comes back.
  return twoFactorMethods.filter((method) =>
    records.some(
      (record) =>
        record.method === method &&
        ((method === "totp" && server.twoFactorTOTP && record.key !== null) ||
          (method === "email_code" &&
            server.twoFactorEmailCode &&
            record.user !== null &&
            record.user.emailAddress !== null) ||
          (method === "phone_code" &&
            server.twoFactorPhoneCode &&
            record.user !== null &&
            record.user.phoneNumber !== null))
    )
  )
}

export async function sendTwoFactorEmailCode(
  server: ActionServer,
  emailAddress: string,
  emailCode: string
): Promise<void> {
  await server.emails.sendCode({
    to: emailAddress,
    code: emailCode,
    purpose: "two_factor",
    request: server.request
  })

  logRequestEmail(server, emailAddress, emailTypeTwoFactorEmailCode)
}

export async function sendTwoFactorPhoneCode(
  server: ActionServer,
  phoneNumber: string,
  phoneCode: string
): Promise<void> {
  await server.phoneMessages.sendCode({
    to: phoneNumber,
    code: phoneCode,
    purpose: "two_factor",
    request: server.request
  })

  logRequestPhoneMessage(server, phoneNumber, phoneMessageTypeTwoFactorPhoneCode)
}

// Returns null for an incorrect code.
export async function verifyUserTOTP(
  server: Server,
  userId: string,
  totp: string
): Promise<TwoFactorProof | null> {
  const record = await server.database.findOne("twoFactor", {
    where: { userId, method: "totp" },
    select: ["id", "key", "lastUsedTimeStep"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const { totpCredential, encryptedWithOlderKey } = await decryptTOTPCredential(
    server,
    userId,
    record.key!
  )

  const timeStep = verifyTOTP(totpCredential, totp)

  if (timeStep === null || timeStep <= record.lastUsedTimeStep!) {
    return null
  }

  const encryptedKey = encryptedWithOlderKey
    ? await encryptTOTPCredential(server, userId, totpCredential)
    : null

  const unused = { id: record.id, lastUsedTimeStep: { lt: timeStep } }

  return {
    when: [{ exists: "twoFactor", where: unused }],
    createUseSteps: (when) => [
      {
        update: "twoFactor",
        where: unused,
        when,
        set: { lastUsedTimeStep: timeStep, ...(encryptedKey !== null && { key: encryptedKey }) }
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

  const where = { userId, codeHash: hashRecoveryCode(recoveryCode) }
  const record = await server.database.findOne("recoveryCode", { where, select: ["id"] })

  if (record === null) {
    return null
  }

  return {
    when: [{ exists: "recoveryCode", where }],
    createUseSteps: (when) => [{ delete: "recoveryCode", where, when }]
  }
}

// The first step ends the method's earlier enrollment, and the second inserts the new one.
export function createTwoFactorInsertSteps(
  server: SharedServer,
  userId: string,
  method: TwoFactorMethod,
  // Only for an authenticator app.
  totpCredential: { encryptedTOTPKey: Uint8Array; lastUsedTimeStep: number } | null,
  createdAt: Date,
  when: Check[]
): [SilentWriteStep, InsertStep<"twoFactor"> & { result: "count" }] {
  return [
    { delete: "twoFactor", where: { userId, method }, when },
    {
      insert: "twoFactor",
      from: { table: "user", where: { id: userId } },
      values: {
        ...createIdValues(createId(server, "twoFactor")),
        userId,
        method,
        ...(totpCredential !== null && {
          key: totpCredential.encryptedTOTPKey,
          lastUsedTimeStep: totpCredential.lastUsedTimeStep
        }),
        createdAt
      },
      when,
      result: "count"
    }
  ]
}

// Ends pending second steps and forgets devices, since they belong to the credentials before a change.
export function createTwoFactorVerificationSessionsDeletionStep(
  userId: string,
  when: Check[]
): SilentWriteStep {
  return createVerificationDeletionStep(
    { userId, action: { in: ["two_factor_verification", "remembered_device"] } },
    when
  )
}

// Without the option, its table may not exist. Then any method could be the one.
export function createTwoFactorMethodCheck(
  server: Server,
  userId: string,
  method: TwoFactorMethod,
  isUsed = true
): Check {
  if (!server.twoFactor) {
    return { exists: "user", where: { id: userId, twoFactorEnabled: isUsed } }
  }

  const where = { userId, method }
  return isUsed ? { exists: "twoFactor", where } : { missing: "twoFactor", where }
}

// The same for a user that was already read, so that the error can say why.
export async function isUsedForTwoFactor(
  server: SharedServer,
  user: User,
  method: TwoFactorMethod
): Promise<boolean> {
  return (
    user.twoFactorEnabled &&
    (!server.twoFactor || (await getUserTwoFactorMethods(server, user.id)).includes(method))
  )
}

// Runs when the enrolled methods change. Everything here was allowed or checked with the methods
// before that. Another pending change could otherwise add a method without a second step, or remove
// one that became the last without saying so. A password reset whose code was used can't ask for a
// second step again, so it has to start over.
export function createTwoFactorChangeDeletionSteps(
  userId: string,
  // Stays when a later step still has to read it.
  currentId: string | null,
  when: Check[]
): SilentWriteStep[] {
  return [
    createVerificationDeletionStep(
      {
        userId,
        or: [
          { action: { in: ["two_factor_verification", "remembered_device"] } },
          { action: { in: passwordResetActions }, identityVerified: true }
        ]
      },
      when
    ),
    createUserActionsDeletionStep(userId, currentId, when)
  ]
}

// Runs before the password is removed, while the checks show whether that will happen. Afterwards
// it can't be told from an earlier removal, and this would end what was started since.
export function createPasswordRemovalCleanupSteps(
  server: Server,
  userId: string,
  passwordUpdateSessionId: string,
  when: Check[]
): SilentWriteStep[] {
  if (!server.twoFactor) {
    return [
      createTwoFactorVerificationSessionsDeletionStep(userId, when),
      createUserActionsDeletionStep(userId, passwordUpdateSessionId, when)
    ]
  }

  return [
    { delete: "twoFactor", where: { userId }, when },
    ...createTwoFactorRecoveryCodesDeletionSteps(server, userId, when),
    ...createTwoFactorChangeDeletionSteps(userId, passwordUpdateSessionId, when)
  ]
}

export function createTwoFactorRecoveryCodesDeletionSteps(
  server: Server,
  userId: string,
  when: Check[]
): SilentWriteStep[] {
  if (server.passkeyOnlyTables) {
    return []
  }

  // Passkey-only accounts use the same codes.
  const user = { id: userId, passkeyOnly: false }
  return [
    { delete: "recoveryCode", where: { userId }, when: [{ exists: "user", where: user }, ...when] }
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
  const verifyingWhere = {
    id: verifyingActionId,
    action: { in: getUserActions(verifyingAction) }
  }

  const passwordVerified: Check = {
    exists: "verification",
    where: {
      targetId: identityVerificationSessionId,
      action: "identity_verification_user_password",
      identityVerified: true
    }
  }

  const [, count] = await server.database.transaction([
    createSigninMethodLockStep(userId),
    {
      update: "verification",
      where: verifyingWhere,
      when: [passwordVerified, ...proof.when],
      set: verifiedIdentityValues(verifyingAction, true),
      result: "count"
    },
    ...proof.createUseSteps([passwordVerified]),
    createVerificationDeletionStep(
      { id: identityVerificationSessionId, action: "identity_verification" },
      [{ exists: "verification", where: { ...verifyingWhere, identityVerified: true } }]
    )
  ])

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}
