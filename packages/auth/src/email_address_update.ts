import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare, constantTimeCompareStrings } from "./crypto"
import { isConstraintError } from "./database"
import { generateEmailAddressVerificationCode } from "./email_address_verification"
import { ItemConflictError, ItemNotFoundError, LastSigninMethodError } from "./errors"
import type { IdentityVerificationSession } from "./identity_verification"
import { identityVerificationSessionVerifyingActionEmailAddressUpdate } from "./identity_verification"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { createOtherSigninMethodCondition, createSigninMethodLockStatement } from "./signin_method"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generateChallenge } from "./webauthn/parse"

export interface EmailAddressUpdateSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  // Whether it was started to remove it instead.
  removal: boolean
  newEmailAddress: string | null
  newEmailAddressVerificationCode: string | null
  createdAt: Date
}

function compareSecretAgainstHash(
  emailAddressUpdateSession: EmailAddressUpdateSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), emailAddressUpdateSession.secretHash)
}

export function compareNewEmailAddressVerificationCode(
  emailAddressUpdateSession: EmailAddressUpdateSession,
  newEmailAddressVerificationCode: string
): boolean {
  if (emailAddressUpdateSession.newEmailAddressVerificationCode === null) {
    return false
  }

  return constantTimeCompareStrings(
    newEmailAddressVerificationCode,
    emailAddressUpdateSession.newEmailAddressVerificationCode
  )
}

export async function createEmailAddressUpdateSession(
  server: Server,
  authSessionId: string,
  removal: boolean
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
    removal,
    newEmailAddress: null,
    newEmailAddressVerificationCode: null,
    createdAt: now
  }

  const identityVerificationSessionSecret = generateSessionSecret()

  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionEmailAddressUpdate,
    verifyingActionId: emailAddressUpdateSession.id,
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
          "INSERT INTO email_address_update_session (id, auth_session_id, secret_hash, removal, created_at) VALUES (?, ?, ?, ?, ?)",
        params: [
          emailAddressUpdateSession.id,
          emailAddressUpdateSession.authSessionId,
          emailAddressUpdateSession.secretHash,
          emailAddressUpdateSession.removal ? 1 : 0,
          toUnixSeconds(emailAddressUpdateSession.createdAt)
        ]
      },
      ...(server.identityVerification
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

    throw new Error(`failed to insert into email_address_update_session table: ${String(error)}`)
  }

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
    "SELECT auth_session_id, secret_hash, identity_verified, new_email_address, new_email_address_verification_code, created_at, removal FROM email_address_update_session WHERE id = ?",
    [emailAddressUpdateSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const emailAddressUpdateSession: EmailAddressUpdateSession = {
    id: emailAddressUpdateSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    identityVerified: Boolean(row.number(2)),
    removal: Boolean(row.number(6)),
    newEmailAddress: row.stringNullable(3),
    newEmailAddressVerificationCode: row.stringNullable(4),
    createdAt: fromUnixSeconds(row.number(5))
  }

  if (Date.now() - emailAddressUpdateSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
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
  const results = await server.database.transaction([
    {
      statement:
        "UPDATE email_address_update_session SET identity_verified = 1 WHERE id = ? AND identity_verified = 0 RETURNING id",
      params: [emailAddressUpdateSessionId]
    },
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'email_address_update' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM email_address_update_session WHERE email_address_update_session.id = ? AND email_address_update_session.identity_verified = 1)",
            params: [emailAddressUpdateSessionId, emailAddressUpdateSessionId]
          }
        ]
      : [])
  ])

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

  const result = await server.database.query(
    "UPDATE email_address_update_session SET new_email_address = ?, new_email_address_verification_code = ? WHERE id = ? AND new_email_address IS NULL RETURNING id",
    [newEmailAddress, newEmailAddressVerificationCode, emailAddressUpdateSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return newEmailAddressVerificationCode
}

const completableEmailAddressUpdateSessionUserIdQuery = `SELECT auth_session.user_id FROM email_address_update_session
INNER JOIN auth_session ON auth_session.id = email_address_update_session.auth_session_id
WHERE email_address_update_session.id = ?
AND email_address_update_session.new_email_address IS NOT NULL
AND email_address_update_session.identity_verified = 1`

export async function completeEmailAddressUpdate(
  server: Server,
  emailAddressUpdateSessionId: string
): Promise<string | null> {
  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `SELECT user.email_address FROM email_address_update_session
INNER JOIN auth_session ON email_address_update_session.auth_session_id = auth_session.id
INNER JOIN user ON auth_session.user_id = user.id
WHERE email_address_update_session.id = ?`,
        params: [emailAddressUpdateSessionId]
      },
      {
        statement: `UPDATE user SET email_address = email_address_update_session.new_email_address FROM auth_session
INNER JOIN email_address_update_session ON auth_session.id = email_address_update_session.auth_session_id
WHERE user.id = auth_session.user_id
AND email_address_update_session.id = ?
AND email_address_update_session.new_email_address IS NOT NULL
AND email_address_update_session.identity_verified = 1
RETURNING user.id`,
        params: [emailAddressUpdateSessionId]
      },
      ...(server.identityVerificationTable
        ? [
            {
              statement: `UPDATE identity_verification_session SET email_code_hash = NULL, email_code_salt = NULL
WHERE auth_session_id IN (SELECT id FROM auth_session WHERE user_id = (${completableEmailAddressUpdateSessionUserIdQuery}))`,
              params: [emailAddressUpdateSessionId]
            }
          ]
        : []),
      ...(server.authMethods.signinCode
        ? [
            {
              statement: `DELETE FROM email_code_signin_session WHERE user_id = (${completableEmailAddressUpdateSessionUserIdQuery})`,
              params: [emailAddressUpdateSessionId]
            }
          ]
        : []),
      ...(server.authMethods.password
        ? [
            {
              statement: `DELETE FROM password_reset_session WHERE user_id = (${completableEmailAddressUpdateSessionUserIdQuery}) AND identity_verified = 0 AND email_code_hash IS NOT NULL`,
              params: [emailAddressUpdateSessionId]
            }
          ]
        : []),
      {
        statement:
          "DELETE FROM email_address_update_session WHERE id = ? AND new_email_address IS NOT NULL AND identity_verified = 1",
        params: [emailAddressUpdateSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete email address update: ${String(error)}`)
  }

  const [oldEmailAddressRow] = results[0] ?? []

  if (oldEmailAddressRow === undefined) {
    throw new ItemNotFoundError()
  }

  if (results[1] === undefined || results[1].count() < 1) {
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

  const removedCondition = "EXISTS (SELECT 1 FROM user WHERE id = ? AND email_address IS NULL)"

  const results = await server.database.transaction([
    createSigninMethodLockStatement(userId),
    {
      statement: "SELECT email_address FROM user WHERE id = ? AND email_address IS NOT NULL",
      params: [userId]
    },
    {
      statement: `UPDATE user SET email_address = NULL WHERE id = ? AND email_address IS NOT NULL
AND EXISTS (SELECT 1 FROM email_address_update_session WHERE id = ? AND identity_verified = 1 AND removal = 1)
AND ${condition}
RETURNING id`,
      params: [userId, emailAddressUpdateSessionId, ...params]
    },
    {
      statement:
        "DELETE FROM email_address_update_session WHERE id = ? AND identity_verified = 1 AND removal = 1 RETURNING id",
      params: [emailAddressUpdateSessionId]
    },
    ...(server.identityVerificationTable
      ? [
          {
            statement: `UPDATE identity_verification_session SET email_code_hash = NULL, email_code_salt = NULL
WHERE auth_session_id IN (SELECT id FROM auth_session WHERE user_id = ?) AND ${removedCondition}`,
            params: [userId, userId]
          }
        ]
      : []),
    ...(server.authMethods.signinCode
      ? [
          {
            statement: `DELETE FROM email_code_signin_session WHERE user_id = ? AND ${removedCondition}`,
            params: [userId, userId]
          }
        ]
      : []),
    ...(server.authMethods.password
      ? [
          {
            statement: `DELETE FROM password_reset_session WHERE user_id = ? AND email_code_hash IS NOT NULL AND ${removedCondition}`,
            params: [userId, userId]
          }
        ]
      : [])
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

  return row.string(0)
}

export async function deleteEmailAddressUpdateSession(
  server: Server,
  emailAddressUpdateSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement: "DELETE FROM email_address_update_session WHERE id = ? RETURNING id",
      params: [emailAddressUpdateSessionId]
    },
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'email_address_update' AND verifying_action_id = ?",
            params: [emailAddressUpdateSessionId]
          }
        ]
      : [])
  ])

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}
