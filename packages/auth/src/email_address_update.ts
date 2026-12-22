import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { type DatabaseStatement, isConstraintError } from "./database"
import { generateEmailAddressVerificationCode } from "./email_address_verification"
import { hashEmailCode } from "./email_code"
import { ItemConflictError, ItemNotFoundError, LastSigninMethodError } from "./errors"
import { generateHashingSalt } from "./hashing"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionEmailAddressUpdate
} from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCondition, createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createUserTwoFactorMethodCondition } from "./two_factor"
import { createUserUpdatedAtAssignment } from "./user_updated_at"
import {
  anyUserActionCondition,
  createUserIdentityVerifiedStatements,
  createUserVerificationInsertStatement,
  createVerificationDeletionStatement,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface EmailAddressUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  newEmailAddress: string | null
  newEmailAddressVerificationCodeHash: Uint8Array | null
  newEmailAddressVerificationCodeSalt: Uint8Array | null
  createdAt: Date
}

function compareSecretAgainstHash(
  emailAddressUpdateSession: EmailAddressUpdateSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), emailAddressUpdateSession.secretHash)
}

export async function createEmailAddressUpdateSession(
  server: Server,
  authSessionId: string
): Promise<{
  emailAddressUpdateSession: EmailAddressUpdateSession
  emailAddressUpdateSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const emailAddressUpdateSessionSecret = generateSessionSecret()

  const emailAddressUpdateSession: EmailAddressUpdateSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(emailAddressUpdateSessionSecret),
    identityVerified: false,
    newEmailAddress: null,
    newEmailAddressVerificationCodeHash: null,
    newEmailAddressVerificationCodeSalt: null,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionEmailAddressUpdate,
      emailAddressUpdateSession.id,
      now
    )

  await insertUserVerification(server, [
    createUserVerificationInsertStatement({
      id: emailAddressUpdateSession.id,
      action: "email_address_update",
      authSessionId,
      secretHash: emailAddressUpdateSession.secretHash,
      createdAt: now
    }),
    ...(server.identityVerification
      ? [createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)]
      : [])
  ])

  return {
    emailAddressUpdateSession,
    emailAddressUpdateSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getEmailAddressUpdateSession(
  server: Server,
  emailAddressUpdateSessionId: string
): Promise<EmailAddressUpdateSession> {
  const row = await server.database.queryOne(
    "SELECT session_id, secret_hash, identity_verified, identifier, code_hash, code_salt, created_at FROM verification WHERE id = ? AND action = 'email_address_update' AND expires_at > ?",
    [emailAddressUpdateSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const emailAddressUpdateSession: EmailAddressUpdateSession = {
    id: emailAddressUpdateSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    identityVerified: Boolean(row.number(2)),
    newEmailAddress: row.stringNullable(3),
    newEmailAddressVerificationCodeHash: row.bytesNullable(4),
    newEmailAddressVerificationCodeSalt: row.bytesNullable(5),
    createdAt: fromUnixSeconds(row.number(6))
  }

  return emailAddressUpdateSession
}

export class InvalidEmailAddressUpdateSessionTokenError extends Error {
  constructor() {
    super("invalid email address update session token")
  }
}

export async function validateEmailAddressUpdateSessionToken(
  server: Server,
  emailAddressUpdateSessionToken: string
): Promise<EmailAddressUpdateSession> {
  let emailAddressUpdateSessionId: string
  let emailAddressUpdateSessionSecret: Uint8Array

  try {
    ;({ sessionId: emailAddressUpdateSessionId, sessionSecret: emailAddressUpdateSessionSecret } =
      parseSessionToken(emailAddressUpdateSessionToken))
  } catch {
    throw new InvalidEmailAddressUpdateSessionTokenError()
  }

  let emailAddressUpdateSession: EmailAddressUpdateSession

  try {
    emailAddressUpdateSession = await getEmailAddressUpdateSession(
      server,
      emailAddressUpdateSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidEmailAddressUpdateSessionTokenError()
    }

    throw new Error(`failed to get email address update session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(emailAddressUpdateSession, emailAddressUpdateSessionSecret)) {
    throw new InvalidEmailAddressUpdateSessionTokenError()
  }

  return emailAddressUpdateSession
}

export const emailAddressUpdateSessionTokenCookieName: string =
  sessionTokenCookieNames.emailAddressUpdateSessionToken

export async function validateRequestEmailAddressUpdateSessionToken(
  server: Server,
  request: Request
): Promise<{
  emailAddressUpdateSession: EmailAddressUpdateSession
  emailAddressUpdateSessionToken: string
}> {
  const emailAddressUpdateSessionToken = getCookie(
    request,
    emailAddressUpdateSessionTokenCookieName
  )

  if (emailAddressUpdateSessionToken === null) {
    throw new InvalidEmailAddressUpdateSessionTokenError()
  }

  const emailAddressUpdateSession = await validateEmailAddressUpdateSessionToken(
    server,
    emailAddressUpdateSessionToken
  )

  return { emailAddressUpdateSession, emailAddressUpdateSessionToken }
}

export async function setEmailAddressUpdateAsUserIdentityVerified(
  server: Server,
  emailAddressUpdateSessionId: string
): Promise<void> {
  const results = await server.database.transaction(
    createUserIdentityVerifiedStatements(
      server,
      emailAddressUpdateSessionId,
      "email_address_update"
    )
  )

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function setEmailAddressUpdateSessionNewEmailAddress(
  server: Server,
  emailAddressUpdateSessionId: string,
  newEmailAddress: string
): Promise<string> {
  const newEmailAddressVerificationCode = generateEmailAddressVerificationCode()
  const newEmailAddressVerificationCodeSalt = generateHashingSalt()

  const newEmailAddressVerificationCodeHash = await hashEmailCode(
    server,
    newEmailAddressVerificationCode,
    newEmailAddressVerificationCodeSalt
  )

  const result = await server.database.query(
    "UPDATE verification SET identifier = ?, code_hash = ?, code_salt = ? WHERE id = ? AND action = 'email_address_update' AND identifier IS NULL RETURNING id",
    [
      newEmailAddress,
      newEmailAddressVerificationCodeHash,
      newEmailAddressVerificationCodeSalt,
      emailAddressUpdateSessionId
    ]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return newEmailAddressVerificationCode
}

export async function replaceEmailAddressUpdateSessionNewEmailAddressVerificationCode(
  server: Server,
  emailAddressUpdateSessionId: string
): Promise<string> {
  const newEmailAddressVerificationCode = generateEmailAddressVerificationCode()
  const newEmailAddressVerificationCodeSalt = generateHashingSalt()

  const newEmailAddressVerificationCodeHash = await hashEmailCode(
    server,
    newEmailAddressVerificationCode,
    newEmailAddressVerificationCodeSalt
  )

  const result = await server.database.query(
    "UPDATE verification SET code_hash = ?, code_salt = ? WHERE id = ? AND action = 'email_address_update' AND identifier IS NOT NULL RETURNING id",
    [
      newEmailAddressVerificationCodeHash,
      newEmailAddressVerificationCodeSalt,
      emailAddressUpdateSessionId
    ]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return newEmailAddressVerificationCode
}

function createCompletionStatements(
  server: Server,
  emailAddressUpdateSessionId: string,
  newEmailAddressVerificationCodeHash: Uint8Array
): DatabaseStatement[] {
  const completable = `verification.id = ?
AND verification.action = 'email_address_update'
AND verification.identifier IS NOT NULL
AND verification.identity_verified = 1
AND verification.code_hash = ?`

  const params = [emailAddressUpdateSessionId, newEmailAddressVerificationCodeHash]

  // Another session can have saved the same one first.
  const updatedAt = createUserUpdatedAtAssignment(new Date(), {
    condition: "user.email_address = verification.identifier",
    params: []
  })

  return [
    // Codes sent to the old email address stop working, and so does what they were used for. This is
    // before the update, while it still shows whether anything changes. If another request saved the
    // same one already, sign-ins with that one have to stay.
    createVerificationDeletionStatement(
      `verification.user_id = (SELECT verification.user_id FROM verification
INNER JOIN user ON user.id = verification.user_id
WHERE ${completable} AND user.email_address <> verification.identifier)
AND verification.id <> ?
AND (${anyUserActionCondition}
OR verification.action IN ('two_factor_verification_email_code', 'email_code_signin', 'password_reset', 'username_password_reset')
${server.twoFactor ? "OR (verification.action = 'remembered_device' AND EXISTS (SELECT 1 FROM two_factor WHERE two_factor.user_id = verification.user_id AND two_factor.method = 'email_code'))" : ""})`,
      [...params, emailAddressUpdateSessionId]
    ),
    {
      statement: `UPDATE user SET email_address = verification.identifier,
${updatedAt.assignment}
FROM verification
WHERE user.id = verification.user_id
AND ${completable}
RETURNING user.id`,
      params: [...updatedAt.params, ...params]
    },
    createVerificationDeletionStatement(completable, params)
  ]
}

export async function completeEmailAddressUpdate(
  server: Server,
  emailAddressUpdateSessionId: string,
  userId: string,
  newEmailAddressVerificationCodeHash: Uint8Array
): Promise<string | null> {
  let results: Rows[]

  try {
    results = await server.database.transaction([
      // First, like every change of the two-step methods. Both end remembered devices, and in another
      // order each could wait for what the other has.
      createSigninMethodLockStatement(userId),
      {
        statement: `SELECT user.email_address FROM verification
INNER JOIN user ON verification.user_id = user.id
WHERE verification.id = ? AND verification.action = 'email_address_update'`,
        params: [emailAddressUpdateSessionId]
      },
      ...createCompletionStatements(
        server,
        emailAddressUpdateSessionId,
        newEmailAddressVerificationCodeHash
      )
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete email address update: ${String(error)}`)
  }

  const [oldEmailAddressRow] = results[1] ?? []

  if (oldEmailAddressRow === undefined) {
    throw new ItemNotFoundError()
  }

  if (results[3] === undefined || results[3].count() < 1) {
    throw new ItemNotFoundError()
  }

  return oldEmailAddressRow.stringNullable(0)
}

export async function completeEmailAddressRemoval(
  server: Server,
  emailAddressUpdateSessionId: string,
  userId: string
): Promise<string> {
  const { condition, params } = createOtherSigninMethodCondition(server, userId, {
    emailAddress: true
  })

  const updatedAt = createUserUpdatedAtAssignment(new Date())

  const removable = `EXISTS (SELECT 1 FROM user WHERE id = ? AND email_address IS NOT NULL
${server.twoFactor ? `AND NOT ${createUserTwoFactorMethodCondition("email_code")}` : ""})
AND EXISTS (SELECT 1 FROM verification WHERE id = ? AND action = 'email_address_update' AND identity_verified = 1 AND identifier IS NULL)
AND ${condition}`

  const removableParams = [userId, emailAddressUpdateSessionId, ...params]

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: "SELECT email_address FROM user WHERE id = ? AND email_address IS NOT NULL",
      params: [userId]
    },
    // Before the update, while this still shows whether anything will be removed.
    createVerificationDeletionStatement(
      `verification.user_id = ? AND verification.id <> ? AND (${anyUserActionCondition} OR verification.action IN ('email_code_signin', 'password_reset', 'username_password_reset')) AND ${removable}`,
      [userId, emailAddressUpdateSessionId, ...removableParams]
    ),
    {
      statement: `UPDATE user SET email_address = NULL, ${updatedAt.assignment} WHERE id = ? AND ${removable} RETURNING id`,
      params: [...updatedAt.params, userId, ...removableParams]
    },
    createVerificationDeletionStatement(
      "verification.id = ? AND verification.action = 'email_address_update' AND verification.identity_verified = 1 AND verification.identifier IS NULL",
      [emailAddressUpdateSessionId],
      "RETURNING id"
    )
  ])

  const [row] = results[1] ?? []
  const [updatedRow] = results[3] ?? []
  const [sessionRow] = results[4] ?? []

  if (row === undefined || sessionRow === undefined) {
    throw new ItemNotFoundError()
  }

  if (updatedRow === undefined) {
    throw new LastSigninMethodError()
  }

  return row.string(0)
}

export async function deleteEmailAddressUpdateSession(
  server: Server,
  emailAddressUpdateSessionId: string
): Promise<void> {
  await deleteUserVerification(server, emailAddressUpdateSessionId, "email_address_update")
}
