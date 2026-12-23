import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames, type VerifyingAction } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import type { DatabaseStatement } from "./database"
import { generateEmailCode, hashEmailCode } from "./email_code"
import { EmailAddressNotSetError, ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import { generateItemId } from "./random"
import type { Server, SharedServer } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, toUnixSeconds } from "./time"
import { getUserAvailableTwoFactorMethods } from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"
import type { User } from "./user"
import {
  createCodeInsertStatement,
  createCodeQuery,
  createUserActionCondition,
  createVerificationDeletionStatement,
  createVerificationUserLockStatement,
  insertRelatedVerification
} from "./verification"
import { generateChallenge } from "./webauthn/parse"

export interface IdentityVerificationSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  verifyingAction: VerifyingAction
  verifyingActionId: string
  // Null if passkeys were off when it started. Then only a new session can be verified with one.
  passkeyVerificationChallenge: Uint8Array | null
  // Users with two-step verification still need their second step.
  userPasswordVerified: boolean
  // What they can use for it, apart from a recovery code. Empty while two-step verification is off, and
  // when only a passkey works.
  twoFactorMethods: TwoFactorMethod[]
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
export const identityVerificationSessionVerifyingActionTwoFactorRegistration =
  "two_factor_registration"
export const identityVerificationSessionVerifyingActionTwoFactorDeletion = "two_factor_deletion"

export type IdentityVerificationMethod =
  | "password"
  | "passkey"
  | "email_code"
  | "phone_code"
  | "oauth"
  | "totp"
  | "recovery_code"

// Returns null when the method can verify the user for the action.
export function getIdentityVerificationMethodErrorCode(
  user: User,
  verifyingAction: VerifyingAction,
  method: IdentityVerificationMethod,
  // Only the methods that can be a second step need it.
  identityVerificationSession: IdentityVerificationSession | null = null
): "passkey_required" | "two_factor_required" | null {
  if (method === "passkey") {
    // Changing a password always needs the current one.
    return verifyingAction === identityVerificationSessionVerifyingActionPasswordUpdate &&
      user.passwordHash !== null
      ? "two_factor_required"
      : null
  }

  if (
    user.passkeyOnly ||
    verifyingAction === identityVerificationSessionVerifyingActionPasskeyOnlyUpdate
  ) {
    return "passkey_required"
  }

  if (!user.twoFactorEnabled) {
    return method === "totp" || method === "recovery_code" ? "two_factor_required" : null
  }

  if (identityVerificationSession === null || !identityVerificationSession.userPasswordVerified) {
    return "two_factor_required"
  }

  const { twoFactorMethods } = identityVerificationSession

  return method === "recovery_code" || twoFactorMethods.some((name) => name === method)
    ? null
    : "two_factor_required"
}

function compareSecretAgainstHash(
  identityVerificationSession: IdentityVerificationSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), identityVerificationSession.secretHash)
}

export function createIdentityVerificationSession(
  server: Server,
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
    passkeyVerificationChallenge: server.enabledAuthMethods.passkey ? generateChallenge() : null,
    userPasswordVerified: false,
    twoFactorMethods: [],
    emailCodeHash: null,
    emailCodeSalt: null,
    phoneCodeHash: null,
    phoneCodeSalt: null,
    phoneCodeCreatedAt: null,
    createdAt
  }

  return { identityVerificationSession, identityVerificationSessionSecret }
}

// Belongs to the change that was inserted before it, and ends with it.
export function createIdentityVerificationSessionInsertStatement(
  server: Server,
  identityVerificationSession: IdentityVerificationSession
): DatabaseStatement {
  return {
    statement: `INSERT INTO verification (id, action, target_id, user_id, session_id, secret_hash, identifier${server.authMethods.passkey ? ", passkey_verification_challenge" : ""}, created_at, expires_at)
SELECT ?, 'identity_verification', id, user_id, session_id, ?, ?${server.authMethods.passkey ? ", ?" : ""}, created_at, expires_at FROM verification WHERE id = ?`,
    params: [
      identityVerificationSession.id,
      identityVerificationSession.secretHash,
      identityVerificationSession.verifyingAction,
      ...(server.authMethods.passkey
        ? [identityVerificationSession.passkeyVerificationChallenge]
        : []),
      identityVerificationSession.verifyingActionId
    ]
  }
}

export async function getIdentityVerificationSession(
  server: Server,
  identityVerificationSessionId: string
): Promise<IdentityVerificationSession> {
  const codes = createCodeQuery("identity_verification", server.emailAddress, server.phoneNumber)

  const row = await server.database.queryOne(
    `SELECT verification.session_id, verification.secret_hash, verification.identifier, verification.target_id, ${server.authMethods.passkey ? "verification.passkey_verification_challenge" : "NULL AS passkey_verification_challenge"}, verification.created_at, ${codes.columns},
CASE WHEN EXISTS (SELECT 1 FROM verification AS user_password WHERE user_password.target_id = verification.id AND user_password.action = 'identity_verification_user_password' AND user_password.identity_verified = 1) THEN 1 ELSE 0 END AS user_password_verified,
verification.user_id, ${server.twoFactor ? "user.two_factor_enabled" : "0 AS two_factor_enabled"}, ${server.twoFactor && server.passkeyOnlyTables ? "user.passkey_only" : "0 AS passkey_only"}
FROM verification
${server.twoFactor ? "INNER JOIN user ON verification.user_id = user.id" : ""}
${codes.joins}
WHERE verification.id = ? AND verification.action = 'identity_verification' AND verification.expires_at > ?`,
    [identityVerificationSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const verifyingAction = row.string(2) as VerifyingAction

  const passkeyRequired =
    Boolean(row.number(14)) ||
    verifyingAction === identityVerificationSessionVerifyingActionPasskeyOnlyUpdate

  const identityVerificationSession: IdentityVerificationSession = {
    id: identityVerificationSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    verifyingAction,
    verifyingActionId: row.string(3),
    passkeyVerificationChallenge: row.bytesNullable(4),
    userPasswordVerified: Boolean(row.number(11)),
    twoFactorMethods:
      row.number(13) && !passkeyRequired
        ? await getUserAvailableTwoFactorMethods(server, row.string(12))
        : [],
    emailCodeHash: row.bytesNullable(6),
    emailCodeSalt: row.bytesNullable(7),
    phoneCodeHash: row.bytesNullable(8),
    phoneCodeSalt: row.bytesNullable(9),
    phoneCodeCreatedAt: row.get(10) === null ? null : fromUnixSeconds(row.number(10)),
    createdAt: fromUnixSeconds(row.number(5))
  }

  return identityVerificationSession
}

function createIdentityVerificationSessionUserEmailAddressQuery(server: SharedServer): string {
  return `SELECT ${server.emailAddressColumn ? "user.email_address" : "NULL AS email_address"} FROM verification
INNER JOIN user ON verification.user_id = user.id
WHERE verification.id = ? AND verification.action = 'identity_verification'`
}

export async function getIdentityVerificationSessionUserEmailAddress(
  server: SharedServer,
  identityVerificationSessionId: string
): Promise<string> {
  const row = await server.database.queryOne(
    createIdentityVerificationSessionUserEmailAddressQuery(server),
    [identityVerificationSessionId]
  )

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
      createVerificationUserLockStatement(identityVerificationSessionId),
      {
        statement: createIdentityVerificationSessionUserEmailAddressQuery(server),
        params: [identityVerificationSessionId]
      },
      createCodeInsertStatement(
        identityVerificationSessionId,
        "identity_verification",
        "email_code",
        emailCodeHash,
        emailCodeSalt,
        "AND EXISTS (SELECT 1 FROM user WHERE user.id = verification.user_id AND user.email_address IS NOT NULL)"
      )
    ])
  } catch (error) {
    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  const [row] = results[1] ?? []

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
  await revokeIdentityVerificationSessionCode(server, identityVerificationSessionId, "email_code")
}

export async function revokeIdentityVerificationSessionCode(
  server: Server,
  identityVerificationSessionId: string,
  type: "email_code" | "phone_code"
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement: "SELECT id FROM verification WHERE id = ? AND action = 'identity_verification'",
      params: [identityVerificationSessionId]
    },
    {
      statement: `DELETE FROM verification WHERE target_id = ? AND action = 'identity_verification_${type}'`,
      params: [identityVerificationSessionId]
    }
  ])

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function setIdentityVerificationSessionUserPasswordAsVerified(
  server: Server,
  identityVerificationSessionId: string
): Promise<void> {
  await insertRelatedVerification(server, identityVerificationSessionId, {
    statement: `INSERT INTO verification (id, action, target_id, user_id, session_id, identity_verified, created_at, expires_at)
SELECT ?, 'identity_verification_user_password', id, user_id, session_id, 1, ?, expires_at FROM verification
WHERE id = ? AND action = 'identity_verification'
ON CONFLICT (id) DO UPDATE SET identity_verified = 1
RETURNING id`,
    params: [
      `${identityVerificationSessionId}_identity_verification_user_password`,
      toUnixSeconds(new Date()),
      identityVerificationSessionId
    ]
  })
}

// Only the change it was started for is marked, and it can't be used again.
export async function completeIdentityVerification(
  server: Server,
  identityVerificationSessionId: string,
  verifyingAction: VerifyingAction
): Promise<void> {
  let results: Rows[]

  try {
    results = await server.database.transaction([
      createVerificationUserLockStatement(identityVerificationSessionId),
      {
        statement: `UPDATE verification SET identity_verified = 1
WHERE id = (SELECT target_id FROM verification AS identity WHERE identity.id = ? AND identity.action = 'identity_verification' AND identity.identifier = ?)
AND ${createUserActionCondition(verifyingAction)}
RETURNING id`,
        params: [identityVerificationSessionId, verifyingAction]
      },
      createVerificationDeletionStatement(
        `verification.id = ? AND verification.action = 'identity_verification' AND verification.identifier = ?
AND EXISTS (SELECT 1 FROM verification AS target WHERE target.id = verification.target_id)`,
        [identityVerificationSessionId, verifyingAction]
      )
    ])
  } catch (error) {
    throw new Error(
      `failed to complete identity verification for '${verifyingAction}': ${String(error)}`
    )
  }

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}
