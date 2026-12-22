import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { ItemNotFoundError, LastSigninMethodError } from "./errors"
import { generateHashingSalt } from "./hashing"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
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
import {
  createPasswordRemovalCleanupStatements,
  createTwoFactorVerificationSessionsDeletionStatements
} from "./two_factor"
import { hashUserPassword } from "./user"
import { createUserUpdatedAtAssignment } from "./user_updated_at"
import {
  createUserActionsDeletionStatement,
  createUserIdentityVerifiedStatements,
  createUserVerificationInsertStatement,
  createVerificationDeletionStatement,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface PasswordUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  // Whether it was started without a password.
  initialPassword: boolean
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
  twoFactor: boolean
): Promise<{
  passwordUpdateSession: PasswordUpdateSession
  passwordUpdateSessionSecret: Uint8Array
  // Null when only the current password is needed.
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
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionPasswordUpdate,
      passwordUpdateSession.id,
      now
    )

  const identityVerificationRequired =
    twoFactor || (server.passwordlessIdentityVerification && initialPassword)

  await insertUserVerification(server, [
    createUserVerificationInsertStatement({
      id: passwordUpdateSession.id,
      action: initialPassword ? "initial_password_update" : "password_update",
      authSessionId,
      secretHash: passwordUpdateSession.secretHash,
      createdAt: now
    }),
    ...(identityVerificationRequired
      ? [createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)]
      : [])
  ])

  return {
    passwordUpdateSession,
    passwordUpdateSessionSecret: secret,
    identityVerificationSession: identityVerificationRequired ? identityVerificationSession : null,
    identityVerificationSessionSecret
  }
}

export async function getPasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string
): Promise<PasswordUpdateSession> {
  const row = await server.database.queryOne(
    "SELECT session_id, secret_hash, identity_verified, created_at, action FROM verification WHERE id = ? AND action IN ('password_update', 'initial_password_update') AND expires_at > ?",
    [passwordUpdateSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const passwordUpdateSession: PasswordUpdateSession = {
    id: passwordUpdateSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    identityVerified: Boolean(row.number(2)),
    initialPassword: row.string(4) === "initial_password_update",
    createdAt: fromUnixSeconds(row.number(3))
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
  await server.database.transaction(
    createUserIdentityVerifiedStatements(server, passwordUpdateSessionId, "password_update")
  )
}

export async function completePasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string,
  userId: string,
  newUserPassword: string
): Promise<void> {
  const newUserPasswordSalt = generateHashingSalt()
  const newUserPasswordHash = await hashUserPassword(server, newUserPassword, newUserPasswordSalt)

  const updatedAt = createUserUpdatedAtAssignment(new Date())

  const condition = `EXISTS (SELECT 1 FROM verification
INNER JOIN user ON user.id = verification.user_id
WHERE verification.id = ?
AND verification.user_id = ?
AND verification.identity_verified = 1
AND (verification.action = 'password_update' OR (verification.action = 'initial_password_update' AND user.password_hash IS NULL))
${createNotPasskeyOnlyCondition(server)})`

  const conditionParams = [passwordUpdateSessionId, userId]

  let results: Rows[]

  try {
    results = await server.database.transaction([
      createSigninMethodLockStatement(userId),
      // Before the password is saved, while the condition still shows whether it will be. If another
      // request saved a first password already, sign-ins with that one have to stay.
      ...createTwoFactorVerificationSessionsDeletionStatements(
        server,
        userId,
        condition,
        conditionParams
      ),
      // A first password replaces nothing.
      createUserActionsDeletionStatement(
        userId,
        passwordUpdateSessionId,
        `EXISTS (SELECT 1 FROM user WHERE id = ? AND password_hash IS NOT NULL) AND ${condition}`,
        [userId, ...conditionParams]
      ),
      {
        statement: `UPDATE user SET password_hash = ?, password_salt = ?, ${updatedAt.assignment} WHERE id = ? AND ${condition} RETURNING id`,
        params: [
          newUserPasswordHash,
          newUserPasswordSalt,
          ...updatedAt.params,
          userId,
          ...conditionParams
        ]
      },
      createVerificationDeletionStatement(
        "verification.id = ? AND verification.action IN ('password_update', 'initial_password_update') AND verification.identity_verified = 1",
        [passwordUpdateSessionId]
      )
    ])
  } catch (error) {
    throw new Error(`failed to complete password update: ${String(error)}`)
  }

  const updatedRows = results.at(-2)

  if (updatedRows === undefined || updatedRows.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completePasswordRemoval(
  server: Server,
  passwordUpdateSessionId: string,
  userId: string
): Promise<void> {
  const updatedAt = createUserUpdatedAtAssignment(new Date())
  const otherSigninMethod = createOtherSigninMethodCondition(server, userId, { password: true })

  const condition = `EXISTS (SELECT 1 FROM user WHERE id = ? AND password_hash IS NOT NULL ${createNotPasskeyOnlyCondition(server)})
AND EXISTS (SELECT 1 FROM verification WHERE id = ? AND action = 'password_update' AND identity_verified = 1)
AND ${otherSigninMethod.condition}`

  const params = [userId, passwordUpdateSessionId, ...otherSigninMethod.params]

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: `SELECT id FROM user WHERE id = ? AND password_hash IS NOT NULL ${createNotPasskeyOnlyCondition(server)}`,
      params: [userId]
    },
    ...createPasswordRemovalCleanupStatements(
      server,
      userId,
      passwordUpdateSessionId,
      condition,
      params
    ),
    {
      statement: `UPDATE user SET password_hash = NULL, password_salt = NULL${server.twoFactor ? ", two_factor_enabled = 0" : ""}, ${updatedAt.assignment} WHERE id = ? AND ${condition} RETURNING id`,
      params: [...updatedAt.params, userId, ...params]
    },
    createVerificationDeletionStatement(
      "verification.id = ? AND verification.action = 'password_update' AND verification.identity_verified = 1",
      [passwordUpdateSessionId],
      "RETURNING id"
    )
  ])

  const [row] = results[1] ?? []
  const [updatedRow] = results.at(-2) ?? []
  const [sessionRow] = results.at(-1) ?? []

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
  await deleteUserVerification(server, passwordUpdateSessionId, "password_update")
}
