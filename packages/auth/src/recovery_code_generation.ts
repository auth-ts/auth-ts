import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import type { Check } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionRecoveryCodeGeneration
} from "./identity_verification"
import { generateItemId } from "./random"
import { createRecoveryCodes } from "./recovery_code"
import type { Server } from "./server"
import { getServerCookie } from "./cookies"
import { generateSessionSecret, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStep } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createUserActionsDeletionStep,
  createUserVerificationInsertStep,
  createVerificationDeletionStep,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface RecoveryCodeGenerationSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  recoveryCodeGenerationSession: RecoveryCodeGenerationSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), recoveryCodeGenerationSession.secretHash)
}

export async function createRecoveryCodeGenerationSession(
  server: Server,
  authSessionId: string
): Promise<{
  recoveryCodeGenerationSession: RecoveryCodeGenerationSession
  recoveryCodeGenerationSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const recoveryCodeGenerationSessionSecret = generateSessionSecret()

  const recoveryCodeGenerationSession: RecoveryCodeGenerationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(recoveryCodeGenerationSessionSecret),
    identityVerified: false,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionRecoveryCodeGeneration,
      recoveryCodeGenerationSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStep({
      id: recoveryCodeGenerationSession.id,
      action: "recovery_code_generation",
      authSessionId,
      secretHash: recoveryCodeGenerationSession.secretHash,
      createdAt: now
    }),
    createIdentityVerificationSessionInsertStep(server, identityVerificationSession)
  ])

  return {
    recoveryCodeGenerationSession,
    recoveryCodeGenerationSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getRecoveryCodeGenerationSession(
  server: Server,
  recoveryCodeGenerationSessionId: string
): Promise<RecoveryCodeGenerationSession> {
  const record = await server.database.findOne("verification", {
    where: {
      id: recoveryCodeGenerationSessionId,
      action: "recovery_code_generation",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["sessionId", "secretHash", "identityVerified", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const recoveryCodeGenerationSession: RecoveryCodeGenerationSession = {
    id: recoveryCodeGenerationSessionId,
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    identityVerified: record.identityVerified,
    createdAt: fromUnixSeconds(record.createdAt)
  }

  return recoveryCodeGenerationSession
}

export class InvalidRecoveryCodeGenerationSessionTokenError extends Error {
  constructor() {
    super("invalid recovery code generation session token")
  }
}

export async function validateRecoveryCodeGenerationSessionToken(
  server: Server,
  recoveryCodeGenerationSessionToken: string
): Promise<RecoveryCodeGenerationSession> {
  let recoveryCodeGenerationSessionId: string
  let recoveryCodeGenerationSessionSecret: Uint8Array

  try {
    ;({
      sessionId: recoveryCodeGenerationSessionId,
      sessionSecret: recoveryCodeGenerationSessionSecret
    } = parseSessionToken(recoveryCodeGenerationSessionToken))
  } catch {
    throw new InvalidRecoveryCodeGenerationSessionTokenError()
  }

  let recoveryCodeGenerationSession: RecoveryCodeGenerationSession

  try {
    recoveryCodeGenerationSession = await getRecoveryCodeGenerationSession(
      server,
      recoveryCodeGenerationSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidRecoveryCodeGenerationSessionTokenError()
    }

    throw new Error(`failed to get recovery code generation session: ${String(error)}`)
  }

  if (
    !compareSecretAgainstHash(recoveryCodeGenerationSession, recoveryCodeGenerationSessionSecret)
  ) {
    throw new InvalidRecoveryCodeGenerationSessionTokenError()
  }

  return recoveryCodeGenerationSession
}

export const recoveryCodeGenerationSessionTokenCookieName: string =
  sessionTokenCookieNames.recoveryCodeGenerationSessionToken

export async function validateRequestRecoveryCodeGenerationSessionToken(
  server: Server,
  request: Request
): Promise<{
  recoveryCodeGenerationSession: RecoveryCodeGenerationSession
  recoveryCodeGenerationSessionToken: string
}> {
  const recoveryCodeGenerationSessionToken = getServerCookie(
    server,
    recoveryCodeGenerationSessionTokenCookieName,
    request
  )

  if (recoveryCodeGenerationSessionToken === null) {
    throw new InvalidRecoveryCodeGenerationSessionTokenError()
  }

  const recoveryCodeGenerationSession = await validateRecoveryCodeGenerationSessionToken(
    server,
    recoveryCodeGenerationSessionToken
  )

  return { recoveryCodeGenerationSession, recoveryCodeGenerationSessionToken }
}

export async function completeRecoveryCodeGeneration(
  server: Server,
  recoveryCodeGenerationSessionId: string,
  userId: string
): Promise<string[]> {
  const verified = {
    id: recoveryCodeGenerationSessionId,
    action: "recovery_code_generation",
    userId,
    identityVerified: true
  }

  const twoFactorEnabled: Check = { exists: "user", where: { id: userId, twoFactorEnabled: true } }

  const when: Check[] = [
    { exists: "verification", where: verified },
    // Without passkey-only accounts, the codes only replace the second step. It can be off by now.
    ...(server.passkeyOnly ? [] : [twoFactorEnabled])
  ]

  const { recoveryCodes, steps } = createRecoveryCodes(
    userId,
    when,
    getCurrentTimeSecondPrecision()
  )

  const [, user] = await server.database.transaction([
    createSigninMethodLockStep(userId),
    { findOne: "user", where: { id: userId }, when, select: ["id"] },
    ...steps,
    // With two-step verification, the old codes could verify the user for other changes.
    ...(server.twoFactor
      ? [
          createUserActionsDeletionStep(userId, recoveryCodeGenerationSessionId, [
            twoFactorEnabled,
            ...when
          ])
        ]
      : []),
    ...(server.passkeyOnlyTables
      ? [{ delete: "verification", where: { userId, action: "account_recovery" }, when } as const]
      : []),
    createVerificationDeletionStep(verified)
  ])

  if (user === null) {
    throw new ItemNotFoundError()
  }

  return recoveryCodes
}

export async function deleteRecoveryCodeGenerationSession(
  server: Server,
  recoveryCodeGenerationSessionId: string
): Promise<void> {
  await deleteUserVerification(server, recoveryCodeGenerationSessionId, "recovery_code_generation")
}
