import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames, type VerifyingAction } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { type DatabaseStatement, isConstraintError } from "./database"
import { generateEmailCode, hashEmailCode } from "./email_code"
import { EmailAddressNotSetError, ItemConflictError, ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import { generateItemId } from "./random"
import type { Server, SharedServer } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, toUnixSeconds } from "./time"
import type { User } from "./user"
import { generateChallenge } from "./webauthn/parse"

export interface IdentityVerificationSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  verifyingAction: VerifyingAction
  verifyingActionId: string
  passkeyVerificationChallenge: Uint8Array
  emailCodeHash: Uint8Array | null
  emailCodeSalt: Uint8Array | null
  phoneCodeHash: Uint8Array | null
  phoneCodeSalt: Uint8Array | null
  phoneCodeCreatedAt: Date | null
  createdAt: Date
}

export const identityVerificationSessionVerifyingActionEmailAddressUpdate = "email_address_update"
export const identityVerificationSessionVerifyingActionPhoneNumberUpdate = "phone_number_update"
export const identityVerificationSessionVerifyingActionPasskeyRegistration = "passkey_registration"
export const identityVerificationSessionVerifyingActionPasskeyDeletion = "passkey_deletion"
export const identityVerificationSessionVerifyingActionAuthSessionDeletion = "auth_session_deletion"
export const identityVerificationSessionVerifyingActionAccountDeletion = "account_deletion"
export const identityVerificationSessionVerifyingActionOAuthAccountConnection =
  "oauth_account_connection"
export const identityVerificationSessionVerifyingActionOAuthAccountDisconnection =
  "oauth_account_disconnection"
export const identityVerificationSessionVerifyingActionApplicationAction = "application_action"

export const identityVerificationSessionVerifyingActionUsernameUpdate = "username_update"
export const identityVerificationSessionVerifyingActionPasswordUpdate = "password_update"
export const identityVerificationSessionVerifyingActionPasskeyOnlyUpdate = "passkey_only_update"
export const identityVerificationSessionVerifyingActionRecoveryCodeGeneration =
  "recovery_code_generation"

export type IdentityVerificationMethod =
  | "password"
  | "passkey"
  | "email_code"
  | "phone_code"
  | "oauth"

export function isIdentityVerificationMethodAllowed(
  user: User,
  verifyingAction: VerifyingAction,
  method: IdentityVerificationMethod
): boolean {
  return (
    method === "passkey" ||
    (!user.passkeyOnly &&
      verifyingAction !== identityVerificationSessionVerifyingActionPasskeyOnlyUpdate)
  )
}

function compareSecretAgainstHash(
  identityVerificationSession: IdentityVerificationSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), identityVerificationSession.secretHash)
}

export function createIdentityVerificationSession(
  authSessionId: string,
  verifyingAction: VerifyingAction,
  verifyingActionId: string,
  createdAt: Date
): {
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
} {
  const identityVerificationSessionSecret = generateSessionSecret()

  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction,
    verifyingActionId,
    passkeyVerificationChallenge: generateChallenge(),
    emailCodeHash: null,
    emailCodeSalt: null,
    phoneCodeHash: null,
    phoneCodeSalt: null,
    phoneCodeCreatedAt: null,
    createdAt
  }

  return { identityVerificationSession, identityVerificationSessionSecret }
}

export function createIdentityVerificationSessionInsertStatement(
  identityVerificationSession: IdentityVerificationSession
): DatabaseStatement {
  return {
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
}

export async function getIdentityVerificationSession(
  server: Server,
  identityVerificationSessionId: string
): Promise<IdentityVerificationSession> {
  const row = await server.database.queryOne(
    `SELECT auth_session_id, secret_hash, verifying_action, verifying_action_id, passkey_verification_challenge, email_code_hash, email_code_salt, created_at, ${
      server.phoneNumber
        ? "phone_code_hash, phone_code_salt, phone_code_created_at"
        : "NULL AS phone_code_hash, NULL AS phone_code_salt, NULL AS phone_code_created_at"
    } FROM identity_verification_session WHERE id = ?`,
    [identityVerificationSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const identityVerificationSession: IdentityVerificationSession = {
    id: identityVerificationSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    verifyingAction: row.string(2) as VerifyingAction,
    verifyingActionId: row.string(3),
    passkeyVerificationChallenge: row.bytes(4),
    emailCodeHash: row.bytesNullable(5),
    emailCodeSalt: row.bytesNullable(6),
    phoneCodeHash: row.bytesNullable(8),
    phoneCodeSalt: row.bytesNullable(9),
    phoneCodeCreatedAt: row.get(10) === null ? null : fromUnixSeconds(row.number(10)),
    createdAt: fromUnixSeconds(row.number(7))
  }

  if (Date.now() - identityVerificationSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return identityVerificationSession
}

const identityVerificationSessionUserEmailAddressQuery = `SELECT user.email_address FROM identity_verification_session
INNER JOIN auth_session ON identity_verification_session.auth_session_id = auth_session.id
INNER JOIN user ON auth_session.user_id = user.id
WHERE identity_verification_session.id = ?`

export async function getIdentityVerificationSessionUserEmailAddress(
  server: SharedServer,
  identityVerificationSessionId: string
): Promise<string> {
  const row = await server.database.queryOne(identityVerificationSessionUserEmailAddressQuery, [
    identityVerificationSessionId
  ])

  const emailAddress = row?.stringNullable(0) ?? null

  if (emailAddress === null) {
    throw new ItemNotFoundError()
  }

  return emailAddress
}

export class InvalidIdentityVerificationSessionTokenError extends Error {
  constructor() {
    super("invalid identity verification session token")
  }
}

export async function validateIdentityVerificationSessionToken(
  server: Server,
  identityVerificationSessionToken: string
): Promise<IdentityVerificationSession> {
  let identityVerificationSessionId: string
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      sessionId: identityVerificationSessionId,
      sessionSecret: identityVerificationSessionSecret
    } = parseSessionToken(identityVerificationSessionToken))
  } catch {
    throw new InvalidIdentityVerificationSessionTokenError()
  }

  let identityVerificationSession: IdentityVerificationSession

  try {
    identityVerificationSession = await getIdentityVerificationSession(
      server,
      identityVerificationSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidIdentityVerificationSessionTokenError()
    }

    throw new Error(`failed to get identity verification session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(identityVerificationSession, identityVerificationSessionSecret)) {
    throw new InvalidIdentityVerificationSessionTokenError()
  }

  return identityVerificationSession
}

export const identityVerificationSessionTokenCookieName: string =
  sessionTokenCookieNames.identityVerificationSessionToken

export async function validateRequestIdentityVerificationSessionToken(
  server: Server,
  request: Request
): Promise<{
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionToken: string
}> {
  const identityVerificationSessionToken = getCookie(
    request,
    identityVerificationSessionTokenCookieName
  )

  if (identityVerificationSessionToken === null) {
    throw new InvalidIdentityVerificationSessionTokenError()
  }

  const identityVerificationSession = await validateIdentityVerificationSessionToken(
    server,
    identityVerificationSessionToken
  )

  return { identityVerificationSession, identityVerificationSessionToken }
}

export async function issueIdentityVerificationSessionEmailCode(
  server: Server,
  identityVerificationSessionId: string
): Promise<{ emailCode: string; userEmailAddress: string }> {
  const emailCode = generateEmailCode()
  const emailCodeSalt = generateHashingSalt()
  const emailCodeHash = await hashEmailCode(server, emailCode, emailCodeSalt)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: identityVerificationSessionUserEmailAddressQuery,
        params: [identityVerificationSessionId]
      },
      {
        statement: `UPDATE identity_verification_session SET email_code_hash = ?, email_code_salt = ?
WHERE id = ?
AND EXISTS (SELECT 1 FROM auth_session INNER JOIN user ON auth_session.user_id = user.id WHERE auth_session.id = identity_verification_session.auth_session_id AND user.email_address IS NOT NULL)`,
        params: [emailCodeHash, emailCodeSalt, identityVerificationSessionId]
      }
    ])
  } catch (error) {
    throw new Error(`failed to update identity_verification_session table: ${String(error)}`)
  }

  const [row] = results[0] ?? []

  if (row === undefined) {
    throw new ItemNotFoundError()
  }

  const emailAddress = row.stringNullable(0)

  if (emailAddress === null) {
    throw new EmailAddressNotSetError()
  }

  return { emailCode, userEmailAddress: emailAddress }
}

export async function revokeIdentityVerificationSessionEmailCode(
  server: Server,
  identityVerificationSessionId: string
): Promise<void> {
  const result = await server.database.query(
    "UPDATE identity_verification_session SET email_code_hash = NULL, email_code_salt = NULL WHERE id = ? RETURNING id",
    [identityVerificationSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeIdentityVerification(
  server: Server,
  identityVerificationSessionId: string,
  verifyingAction: VerifyingAction
): Promise<void> {
  if (verifyingAction === identityVerificationSessionVerifyingActionEmailAddressUpdate) {
    try {
      await completeIdentityVerificationForEmailAddressUpdate(server, identityVerificationSessionId)
    } catch (error) {
      if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
        throw error
      }

      throw new Error(
        `failed to complete identity verification for email address update: ${String(error)}`
      )
    }

    return
  }

  if (verifyingAction === identityVerificationSessionVerifyingActionPhoneNumberUpdate) {
    try {
      await completeIdentityVerificationForPhoneNumberUpdate(server, identityVerificationSessionId)
    } catch (error) {
      if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
        throw error
      }

      throw new Error(
        `failed to complete identity verification for phone number update: ${String(error)}`
      )
    }

    return
  }

  if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyRegistration) {
    try {
      await completeIdentityVerificationForPasskeyRegistration(
        server,
        identityVerificationSessionId
      )
    } catch (error) {
      if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
        throw error
      }

      throw new Error(
        `failed to complete identity verification for passkey registration: ${String(error)}`
      )
    }

    return
  }

  if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyDeletion) {
    try {
      await completeIdentityVerificationForPasskeyDeletion(server, identityVerificationSessionId)
    } catch (error) {
      if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
        throw error
      }

      throw new Error(
        `failed to complete identity verification for passkey deletion: ${String(error)}`
      )
    }

    return
  }

  if (verifyingAction === identityVerificationSessionVerifyingActionAuthSessionDeletion) {
    try {
      await completeIdentityVerificationForAuthSessionDeletion(
        server,
        identityVerificationSessionId
      )
    } catch (error) {
      if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
        throw error
      }

      throw new Error(
        `failed to complete identity verification for auth session deletion: ${String(error)}`
      )
    }

    return
  }

  if (verifyingAction === identityVerificationSessionVerifyingActionAccountDeletion) {
    try {
      await completeIdentityVerificationForAccountDeletion(server, identityVerificationSessionId)
    } catch (error) {
      if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
        throw error
      }

      throw new Error(
        `failed to complete identity verification for account deletion: ${String(error)}`
      )
    }

    return
  }

  if (
    verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountConnection ||
    verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountDisconnection ||
    verifyingAction === identityVerificationSessionVerifyingActionUsernameUpdate ||
    verifyingAction === identityVerificationSessionVerifyingActionApplicationAction ||
    verifyingAction === identityVerificationSessionVerifyingActionPasswordUpdate ||
    verifyingAction === identityVerificationSessionVerifyingActionPasskeyOnlyUpdate ||
    verifyingAction === identityVerificationSessionVerifyingActionRecoveryCodeGeneration
  ) {
    try {
      await completeIdentityVerificationForSession(
        server,
        identityVerificationSessionId,
        verifyingAction
      )
    } catch (error) {
      if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
        throw error
      }

      throw new Error(
        `failed to complete identity verification for '${verifyingAction}': ${String(error)}`
      )
    }

    return
  }

  throw new Error(
    `unknown identity verification session verifying action '${String(verifyingAction)}'`
  )
}

async function completeIdentityVerificationForEmailAddressUpdate(
  server: Server,
  identityVerificationSessionId: string
): Promise<void> {
  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE email_address_update_session SET identity_verified = 1 FROM identity_verification_session
WHERE email_address_update_session.id = identity_verification_session.verifying_action_id
AND identity_verification_session.id = ?
AND identity_verification_session.verifying_action = 'email_address_update'
RETURNING email_address_update_session.id`,
        params: [identityVerificationSessionId]
      },
      {
        statement: `DELETE FROM identity_verification_session
WHERE id = ?
AND verifying_action = 'email_address_update'
AND EXISTS (SELECT 1 FROM email_address_update_session WHERE email_address_update_session.id = identity_verification_session.verifying_action_id)`,
        params: [identityVerificationSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to update email_address_update_session table: ${String(error)}`)
  }

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

async function completeIdentityVerificationForPhoneNumberUpdate(
  server: Server,
  identityVerificationSessionId: string
): Promise<void> {
  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE phone_number_update_session SET identity_verified = 1 FROM identity_verification_session
WHERE phone_number_update_session.id = identity_verification_session.verifying_action_id
AND identity_verification_session.id = ?
AND identity_verification_session.verifying_action = 'phone_number_update'
RETURNING phone_number_update_session.id`,
        params: [identityVerificationSessionId]
      },
      {
        statement: `DELETE FROM identity_verification_session
WHERE id = ?
AND verifying_action = 'phone_number_update'
AND EXISTS (SELECT 1 FROM phone_number_update_session WHERE phone_number_update_session.id = identity_verification_session.verifying_action_id)`,
        params: [identityVerificationSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to update phone_number_update_session table: ${String(error)}`)
  }

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

async function completeIdentityVerificationForPasskeyRegistration(
  server: Server,
  identityVerificationSessionId: string
): Promise<void> {
  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE passkey_registration_session SET identity_verified = 1 FROM identity_verification_session
WHERE passkey_registration_session.id = identity_verification_session.verifying_action_id
AND identity_verification_session.id = ?
AND identity_verification_session.verifying_action = 'passkey_registration'
RETURNING passkey_registration_session.id`,
        params: [identityVerificationSessionId]
      },
      {
        statement: `DELETE FROM identity_verification_session
WHERE id = ?
AND verifying_action = 'passkey_registration'
AND EXISTS (SELECT 1 FROM passkey_registration_session WHERE passkey_registration_session.id = identity_verification_session.verifying_action_id)`,
        params: [identityVerificationSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to update passkey_registration_session table: ${String(error)}`)
  }

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

async function completeIdentityVerificationForPasskeyDeletion(
  server: Server,
  identityVerificationSessionId: string
): Promise<void> {
  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE passkey_deletion_session SET identity_verified = 1 FROM identity_verification_session
WHERE passkey_deletion_session.id = identity_verification_session.verifying_action_id
AND identity_verification_session.id = ?
AND identity_verification_session.verifying_action = 'passkey_deletion'
RETURNING passkey_deletion_session.id`,
        params: [identityVerificationSessionId]
      },
      {
        statement: `DELETE FROM identity_verification_session
WHERE id = ?
AND verifying_action = 'passkey_deletion'
AND EXISTS (SELECT 1 FROM passkey_deletion_session WHERE passkey_deletion_session.id = identity_verification_session.verifying_action_id)`,
        params: [identityVerificationSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to update passkey_deletion_session table: ${String(error)}`)
  }

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

async function completeIdentityVerificationForAuthSessionDeletion(
  server: Server,
  identityVerificationSessionId: string
): Promise<void> {
  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE auth_session_deletion_session SET identity_verified = 1 FROM identity_verification_session
WHERE auth_session_deletion_session.id = identity_verification_session.verifying_action_id
AND identity_verification_session.id = ?
AND identity_verification_session.verifying_action = 'auth_session_deletion'
RETURNING auth_session_deletion_session.id`,
        params: [identityVerificationSessionId]
      },
      {
        statement: `DELETE FROM identity_verification_session
WHERE id = ?
AND verifying_action = 'auth_session_deletion'
AND EXISTS (SELECT 1 FROM auth_session_deletion_session WHERE auth_session_deletion_session.id = identity_verification_session.verifying_action_id)`,
        params: [identityVerificationSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to update auth_session_deletion_session table: ${String(error)}`)
  }

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

async function completeIdentityVerificationForAccountDeletion(
  server: Server,
  identityVerificationSessionId: string
): Promise<void> {
  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE account_deletion_session SET identity_verified = 1 FROM identity_verification_session
WHERE account_deletion_session.id = identity_verification_session.verifying_action_id
AND identity_verification_session.id = ?
AND identity_verification_session.verifying_action = 'account_deletion'
RETURNING account_deletion_session.id`,
        params: [identityVerificationSessionId]
      },
      {
        statement: `DELETE FROM identity_verification_session
WHERE id = ?
AND verifying_action = 'account_deletion'
AND EXISTS (SELECT 1 FROM account_deletion_session WHERE account_deletion_session.id = identity_verification_session.verifying_action_id)`,
        params: [identityVerificationSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to update account_deletion_session table: ${String(error)}`)
  }

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

async function completeIdentityVerificationForSession(
  server: Server,
  identityVerificationSessionId: string,
  verifyingAction: VerifyingAction
): Promise<void> {
  const table = `${verifyingAction}_session`
  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `UPDATE ${table} SET identity_verified = 1 FROM identity_verification_session
WHERE ${table}.id = identity_verification_session.verifying_action_id
AND identity_verification_session.id = ?
AND identity_verification_session.verifying_action = '${verifyingAction}'
RETURNING ${table}.id`,
        params: [identityVerificationSessionId]
      },
      {
        statement: `DELETE FROM identity_verification_session
WHERE id = ?
AND verifying_action = '${verifyingAction}'
AND EXISTS (SELECT 1 FROM ${table} WHERE ${table}.id = identity_verification_session.verifying_action_id)`,
        params: [identityVerificationSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to update ${table} table: ${String(error)}`)
  }

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}
