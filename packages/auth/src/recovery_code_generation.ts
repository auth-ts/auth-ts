import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemNotFoundError } from "./errors"
import type { IdentityVerificationSession } from "./identity_verification"
import { identityVerificationSessionVerifyingActionRecoveryCodeGeneration } from "./identity_verification"
import { generateItemId } from "./random"
import { createRecoveryCodes } from "./recovery_code"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generateChallenge } from "./webauthn/parse"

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

  const identityVerificationSessionSecret = generateSessionSecret()

  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionRecoveryCodeGeneration,
    verifyingActionId: recoveryCodeGenerationSession.id,
    passkeyVerificationChallenge: generateChallenge(),
    emailCodeHash: null,
    emailCodeSalt: null,
    phoneCodeHash: null,
    phoneCodeSalt: null,
    phoneCodeCreatedAt: null,
    createdAt: now
  }

  try {
    await server.database.transaction([
      {
        statement:
          "INSERT INTO recovery_code_generation_session (id, auth_session_id, secret_hash, created_at) VALUES (?, ?, ?, ?)",
        params: [
          recoveryCodeGenerationSession.id,
          recoveryCodeGenerationSession.authSessionId,
          recoveryCodeGenerationSession.secretHash,
          toUnixSeconds(recoveryCodeGenerationSession.createdAt)
        ]
      },
      {
        statement:
          "INSERT INTO identity_verification_session (id, auth_session_id, secret_hash, verifying_action, verifying_action_id, passkey_verification_challenge, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        params: [
          identityVerificationSession.id,
          identityVerificationSession.authSessionId,
          identityVerificationSession.secretHash,
          identityVerificationSession.verifyingAction,
          identityVerificationSession.verifyingActionId,
          identityVerificationSession.passkeyVerificationChallenge,
          toUnixSeconds(identityVerificationSession.createdAt)
        ]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError()
    }

    throw new Error(`failed to create recovery code generation session: ${String(error)}`)
  }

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
    "SELECT auth_session_id, secret_hash, identity_verified, created_at FROM recovery_code_generation_session WHERE id = ?",
    [recoveryCodeGenerationSessionId]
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

  if (Date.now() - recoveryCodeGenerationSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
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
  const condition =
    "EXISTS (SELECT 1 FROM recovery_code_generation_session WHERE id = ? AND identity_verified = 1)"

  const { recoveryCodes, statements } = createRecoveryCodes(
    userId,
    condition,
    [recoveryCodeGenerationSessionId],
    getCurrentTimeSecondPrecision()
  )

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    ...statements,
    ...(server.authMethods.passkey
      ? [
          {
            statement: `DELETE FROM account_recovery_session WHERE user_id = ? AND ${condition}`,
            params: [userId, recoveryCodeGenerationSessionId]
          }
        ]
      : []),
    {
      statement:
        "DELETE FROM recovery_code_generation_session WHERE id = ? AND identity_verified = 1 RETURNING id",
      params: [recoveryCodeGenerationSessionId]
    }
  ])

  const sessionRows = results.at(-1)

  if (sessionRows === undefined || sessionRows.count() < 1) {
    throw new ItemNotFoundError()
  }

  return recoveryCodes
}

export async function deleteRecoveryCodeGenerationSession(
  server: Server,
  recoveryCodeGenerationSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement:
        "DELETE FROM identity_verification_session WHERE verifying_action = 'recovery_code_generation' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM recovery_code_generation_session WHERE id = ?)",
      params: [recoveryCodeGenerationSessionId, recoveryCodeGenerationSessionId]
    },
    {
      statement: "DELETE FROM recovery_code_generation_session WHERE id = ? RETURNING id",
      params: [recoveryCodeGenerationSessionId]
    }
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}
