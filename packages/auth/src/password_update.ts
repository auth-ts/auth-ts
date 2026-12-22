import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemNotFoundError, LastSigninMethodError } from "./errors"
import { generateHashingSalt } from "./hashing"
import {
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionPasswordUpdate
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import {
  createNotPasskeyOnlyCondition,
  createOtherSigninMethodCondition,
  createSigninMethodLockStatement
} from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { hashUserPassword } from "./user"
import { generateChallenge } from "./webauthn/parse"

export interface PasswordUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  // Whether it was started without a password, or to remove it.
  initialPassword: boolean
  removal: boolean
  createdAt: Date
}

function compareSecretAgainstHash(
  passwordUpdateSession: PasswordUpdateSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), passwordUpdateSession.secretHash)
}

export async function createPasswordUpdateSession(
  server: Server,
  authSessionId: string,
  initialPassword: boolean,
  removal: boolean
): Promise<{
  passwordUpdateSession: PasswordUpdateSession
  passwordUpdateSessionSecret: Uint8Array
  // Null when changing a password, which needs the current one.
  identityVerificationSession: IdentityVerificationSession | null
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const passwordUpdateSession: PasswordUpdateSession = {
    id,
    authSessionId,
    secretHash,
    identityVerified: false,
    initialPassword,
    removal,
    createdAt: now
  }

  const identityVerificationSessionSecret = generateSessionSecret()

  const identityVerificationSession: IdentityVerificationSession | null =
    server.identityVerification && (initialPassword || removal)
      ? {
          id: generateItemId(),
          authSessionId,
          secretHash: hashSessionSecret(identityVerificationSessionSecret),
          verifyingAction: identityVerificationSessionVerifyingActionPasswordUpdate,
          verifyingActionId: passwordUpdateSession.id,
          passkeyVerificationChallenge: generateChallenge(),
          emailCodeHash: null,
          emailCodeSalt: null,
          phoneCodeHash: null,
          phoneCodeSalt: null,
          phoneCodeCreatedAt: null,
          createdAt: now
        }
      : null

  try {
    await server.database.transaction([
      {
        statement:
          "INSERT INTO password_update_session (id, auth_session_id, secret_hash, initial_password, removal, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        params: [
          passwordUpdateSession.id,
          passwordUpdateSession.authSessionId,
          passwordUpdateSession.secretHash,
          passwordUpdateSession.initialPassword ? 1 : 0,
          passwordUpdateSession.removal ? 1 : 0,
          toUnixSeconds(passwordUpdateSession.createdAt)
        ]
      },
      ...(identityVerificationSession !== null
        ? [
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
          ]
        : [])
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError()
    }

    throw new Error(`failed to insert into password_update_session table: ${String(error)}`)
  }

  return {
    passwordUpdateSession,
    passwordUpdateSessionSecret: secret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getPasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string
): Promise<PasswordUpdateSession> {
  const row = await server.database.queryOne(
    "SELECT auth_session_id, secret_hash, identity_verified, created_at, initial_password, removal FROM password_update_session WHERE id = ?",
    [passwordUpdateSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const passwordUpdateSession: PasswordUpdateSession = {
    id: passwordUpdateSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    identityVerified: Boolean(row.number(2)),
    initialPassword: Boolean(row.number(4)),
    removal: Boolean(row.number(5)),
    createdAt: fromUnixSeconds(row.number(3))
  }

  if (Date.now() - passwordUpdateSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return passwordUpdateSession
}

export class InvalidPasswordUpdateSessionTokenError extends Error {
  constructor() {
    super("invalid password update session token")
  }
}

export async function validatePasswordUpdateSessionToken(
  server: Server,
  passwordUpdateSessionToken: string
): Promise<PasswordUpdateSession> {
  let passwordUpdateSessionId: string
  let passwordUpdateSessionSecret: Uint8Array

  try {
    ;({ sessionId: passwordUpdateSessionId, sessionSecret: passwordUpdateSessionSecret } =
      parseSessionToken(passwordUpdateSessionToken))
  } catch {
    throw new InvalidPasswordUpdateSessionTokenError()
  }

  let passwordUpdateSession: PasswordUpdateSession

  try {
    passwordUpdateSession = await getPasswordUpdateSession(server, passwordUpdateSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPasswordUpdateSessionTokenError()
    }

    throw new Error(`failed to get password update session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(passwordUpdateSession, passwordUpdateSessionSecret)) {
    throw new InvalidPasswordUpdateSessionTokenError()
  }

  return passwordUpdateSession
}

export const passwordUpdateSessionTokenCookieName: string =
  sessionTokenCookieNames.passwordUpdateSessionToken

export async function validateRequestPasswordUpdateSessionToken(
  server: Server,
  request: Request
): Promise<{ passwordUpdateSession: PasswordUpdateSession; passwordUpdateSessionToken: string }> {
  const passwordUpdateSessionToken = getCookie(request, passwordUpdateSessionTokenCookieName)

  if (passwordUpdateSessionToken === null) {
    throw new InvalidPasswordUpdateSessionTokenError()
  }

  const passwordUpdateSession = await validatePasswordUpdateSessionToken(
    server,
    passwordUpdateSessionToken
  )

  return { passwordUpdateSession, passwordUpdateSessionToken }
}

export async function setPasswordUpdateSessionAsUserIdentityVerified(
  server: Server,
  passwordUpdateSessionId: string
): Promise<void> {
  await server.database.transaction([
    {
      statement:
        "UPDATE password_update_session SET identity_verified = 1 WHERE id = ? AND identity_verified = 0",
      params: [passwordUpdateSessionId]
    },
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'password_update' AND verifying_action_id = ?",
            params: [passwordUpdateSessionId]
          }
        ]
      : [])
  ])
}

export async function completePasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string,
  newUserPassword: string
): Promise<void> {
  const newUserPasswordSalt = generateHashingSalt()
  const newUserPasswordHash = await hashUserPassword(server, newUserPassword, newUserPasswordSalt)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE user SET password_hash = ?, password_salt = ?
FROM auth_session
JOIN password_update_session ON password_update_session.auth_session_id = auth_session.id
WHERE user.id = auth_session.user_id
AND password_update_session.id = ?
AND password_update_session.identity_verified = 1
AND password_update_session.removal = 0
AND (password_update_session.initial_password = 0 OR user.password_hash IS NULL)
AND ${createNotPasskeyOnlyCondition(server)}
RETURNING user.id`,
        params: [newUserPasswordHash, newUserPasswordSalt, passwordUpdateSessionId]
      },
      {
        statement: "DELETE FROM password_update_session WHERE id = ? AND identity_verified = 1",
        params: [passwordUpdateSessionId]
      }
    ])
  } catch (error) {
    throw new Error(`failed to complete password update: ${String(error)}`)
  }

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completePasswordRemoval(
  server: Server,
  passwordUpdateSessionId: string,
  userId: string
): Promise<void> {
  const { condition, params } = createOtherSigninMethodCondition(server, userId, { password: true })

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: `SELECT id FROM user WHERE id = ? AND password_hash IS NOT NULL AND ${createNotPasskeyOnlyCondition(server)}`,
      params: [userId]
    },
    {
      statement: `UPDATE user SET password_hash = NULL, password_salt = NULL WHERE id = ? AND password_hash IS NOT NULL AND ${createNotPasskeyOnlyCondition(server)}
AND EXISTS (SELECT 1 FROM password_update_session WHERE id = ? AND identity_verified = 1 AND removal = 1)
AND ${condition}
RETURNING id`,
      params: [userId, passwordUpdateSessionId, ...params]
    },
    {
      statement:
        "DELETE FROM password_update_session WHERE id = ? AND identity_verified = 1 AND removal = 1 RETURNING id",
      params: [passwordUpdateSessionId]
    }
  ])

  const [row] = results[1] ?? []
  const [updatedRow] = results[2] ?? []
  const [sessionRow] = results[3] ?? []

  if (row === undefined || sessionRow === undefined) {
    throw new ItemNotFoundError()
  }

  if (updatedRow === undefined) {
    throw new LastSigninMethodError()
  }
}

export async function deletePasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement: "DELETE FROM password_update_session WHERE id = ? RETURNING id",
      params: [passwordUpdateSessionId]
    },
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'password_update' AND verifying_action_id = ?",
            params: [passwordUpdateSessionId]
          }
        ]
      : [])
  ])

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}
