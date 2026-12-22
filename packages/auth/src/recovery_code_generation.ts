import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionRecoveryCodeGeneration
} from "./identity_verification"
import { generateItemId } from "./random"
import { createRecoveryCodes } from "./recovery_code"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createUserActionsDeletionStatement,
  createUserVerificationInsertStatement,
  createVerificationDeletionStatement,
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
  authSessionId: string,
  userId: string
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

  // A change of the two-step methods ends this, so it has to see it.
  await insertUserVerification(
    server,
    [
      createUserVerificationInsertStatement({
        id: recoveryCodeGenerationSession.id,
        action: "recovery_code_generation",
        authSessionId,
        secretHash: recoveryCodeGenerationSession.secretHash,
        createdAt: now
      }),
      createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)
    ],
    createSigninMethodLockStatement(userId)
  )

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
  const row = await server.database.queryOne(
    "SELECT session_id, secret_hash, identity_verified, created_at FROM verification WHERE id = ? AND action = 'recovery_code_generation' AND expires_at > ?",
    [recoveryCodeGenerationSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const recoveryCodeGenerationSession: RecoveryCodeGenerationSession = {
    id: recoveryCodeGenerationSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    identityVerified: Boolean(row.number(2)),
    createdAt: fromUnixSeconds(row.number(3))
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
  const recoveryCodeGenerationSessionToken = getCookie(
    request,
    recoveryCodeGenerationSessionTokenCookieName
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
  // Without passkey-only accounts, the codes only replace the second step. It can be off by now.
  const twoFactorCondition = server.passkeyOnly
    ? ""
    : "AND EXISTS (SELECT 1 FROM user WHERE id = ? AND two_factor_enabled = 1)"

  const condition = `EXISTS (SELECT 1 FROM verification WHERE id = ? AND action = 'recovery_code_generation' AND identity_verified = 1) ${twoFactorCondition}`

  const params = [recoveryCodeGenerationSessionId, ...(server.passkeyOnly ? [] : [userId])]

  const { recoveryCodes, statements } = createRecoveryCodes(
    userId,
    condition,
    params,
    getCurrentTimeSecondPrecision()
  )

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    { statement: `SELECT id FROM user WHERE id = ? AND ${condition}`, params: [userId, ...params] },
    ...statements,
    // With two-step verification, the old codes could verify the user for other changes.
    ...(server.twoFactor
      ? [
          createUserActionsDeletionStatement(
            userId,
            recoveryCodeGenerationSessionId,
            `EXISTS (SELECT 1 FROM user WHERE id = ? AND two_factor_enabled = 1) AND ${condition}`,
            [userId, ...params]
          )
        ]
      : []),
    ...(server.passkeyOnlyTables
      ? [
          {
            statement: `DELETE FROM verification WHERE user_id = ? AND action = 'account_recovery' AND ${condition}`,
            params: [userId, ...params]
          }
        ]
      : []),
    createVerificationDeletionStatement(
      "verification.id = ? AND verification.action = 'recovery_code_generation' AND verification.identity_verified = 1",
      [recoveryCodeGenerationSessionId]
    )
  ])

  if (results[1] === undefined || results[1].count() < 1) {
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
