import type { Row, Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionExpiration } from "./auth_session"
import { constantTimeCompare, constantTimeCompareStrings } from "./crypto"
import { type DatabaseStatement, isConstraintError } from "./database"
import { generateEmailAddressVerificationCode } from "./email_address_verification"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import type { Passkey } from "./passkey"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import type { User } from "./user"
import { hashUserPassword } from "./user"

export interface SignupSession {
  id: string
  secretHash: Uint8Array
  targetUserId: string
  emailAddress: string
  emailAddressVerificationCode: string
  emailAddressVerified: boolean
  passkeyWebauthnCredentialId: Uint8Array | null
  passkeyCOSEPublicKey: Uint8Array | null
  passkeyWebauthnAuthenticatorId: Uint8Array | null
  oauthSigninSessionId: string | null
  createdAt: Date
}

function compareSecretAgainstHash(signupSession: SignupSession, secret: Uint8Array): boolean {
  return constantTimeCompare(hashSessionSecret(secret), signupSession.secretHash)
}

export function compareEmailAddressVerificationCode(
  signupSession: SignupSession,
  emailAddressVerificationCode: string
): boolean {
  return constantTimeCompareStrings(
    emailAddressVerificationCode,
    signupSession.emailAddressVerificationCode
  )
}

export async function createSignupSession(
  server: Server,
  emailAddress: string,
  oauthSigninSessionId: string | null = null
): Promise<{ signupSession: SignupSession; signupSessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const signupSession: SignupSession = {
    id,
    secretHash,
    targetUserId: generateItemId(),
    emailAddress,
    emailAddressVerificationCode: generateEmailAddressVerificationCode(),
    emailAddressVerified: false,
    passkeyWebauthnCredentialId: null,
    passkeyCOSEPublicKey: null,
    passkeyWebauthnAuthenticatorId: null,
    oauthSigninSessionId,
    createdAt: now
  }

  try {
    await server.database.execute(
      `INSERT INTO signup_session (id, secret_hash, target_user_id, email_address, email_address_verification_code, created_at${server.authMethods.oauth ? ", oauth_signin_session_id" : ""}) VALUES (?, ?, ?, ?, ?, ?${server.authMethods.oauth ? ", ?" : ""})`,
      [
        signupSession.id,
        signupSession.secretHash,
        signupSession.targetUserId,
        signupSession.emailAddress,
        signupSession.emailAddressVerificationCode,
        toUnixSeconds(signupSession.createdAt),
        ...(server.authMethods.oauth ? [signupSession.oauthSigninSessionId] : [])
      ]
    )
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into signup_session table: ${String(error)}`)
  }

  return { signupSession, signupSessionSecret: secret }
}

export async function getSignupSession(
  server: Server,
  signupSessionId: string
): Promise<SignupSession> {
  const { passkey, oauth } = server.authMethods

  const row = await server.database.queryOne(
    `SELECT secret_hash, target_user_id, email_address, email_address_verification_code, email_address_verified, created_at${passkey ? ", passkey_webauthn_credential_id, passkey_cose_public_key, passkey_webauthn_authenticator_id" : ""}${oauth ? ", oauth_signin_session_id" : ""} FROM signup_session WHERE id = ?`,
    [signupSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const signupSession: SignupSession = {
    id: signupSessionId,
    secretHash: row.bytes(0),
    targetUserId: row.string(1),
    emailAddress: row.string(2),
    emailAddressVerificationCode: row.string(3),
    emailAddressVerified: Boolean(row.number(4)),
    passkeyWebauthnCredentialId: passkey ? row.bytesNullable(6) : null,
    passkeyCOSEPublicKey: passkey ? row.bytesNullable(7) : null,
    passkeyWebauthnAuthenticatorId: passkey ? row.bytesNullable(8) : null,
    oauthSigninSessionId: oauth ? row.stringNullable(passkey ? 9 : 6) : null,
    createdAt: fromUnixSeconds(row.number(5))
  }

  if (Date.now() - signupSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return signupSession
}

export class InvalidSignupSessionTokenError extends Error {
  constructor() {
    super("invalid signup session token")
  }
}

export async function validateSignupSessionToken(
  server: Server,
  signupSessionToken: string
): Promise<SignupSession> {
  let signupSessionId: string
  let signupSessionSecret: Uint8Array

  try {
    ;({ sessionId: signupSessionId, sessionSecret: signupSessionSecret } =
      parseSessionToken(signupSessionToken))
  } catch {
    throw new InvalidSignupSessionTokenError()
  }

  let signupSession: SignupSession

  try {
    signupSession = await getSignupSession(server, signupSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidSignupSessionTokenError()
    }

    throw new Error(`failed to get signup session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(signupSession, signupSessionSecret)) {
    throw new InvalidSignupSessionTokenError()
  }

  return signupSession
}

export const signupSessionTokenCookieName: string = sessionTokenCookieNames.signupSessionToken

export async function validateRequestSignupSessionToken(
  server: Server,
  request: Request
): Promise<{ signupSession: SignupSession; signupSessionToken: string }> {
  const signupSessionToken = getCookie(request, signupSessionTokenCookieName)

  if (signupSessionToken === null) {
    throw new InvalidSignupSessionTokenError()
  }

  const signupSession = await validateSignupSessionToken(server, signupSessionToken)
  return { signupSession, signupSessionToken }
}

export async function setSignupSessionAsEmailAddressVerified(
  server: Server,
  signupSessionId: string
): Promise<void> {
  const result = await server.database.query(
    "UPDATE signup_session SET email_address_verified = 1 WHERE id = ? AND email_address_verified = 0 RETURNING id",
    [signupSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function setSignupSessionPasskeyWebauthnCredential(
  server: Server,
  signupSessionId: string,
  passkeyWebauthnCredentialId: Uint8Array,
  passkeyCOSEPublicKey: Uint8Array,
  passkeyWebauthnAuthenticatorId: Uint8Array
): Promise<void> {
  const result = await server.database.query(
    "UPDATE signup_session SET passkey_webauthn_credential_id = ?, passkey_cose_public_key = ?, passkey_webauthn_authenticator_id = ? WHERE id = ? AND passkey_webauthn_credential_id IS NULL RETURNING id",
    [
      passkeyWebauthnCredentialId,
      passkeyCOSEPublicKey,
      passkeyWebauthnAuthenticatorId,
      signupSessionId
    ]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

// The name and image from the provider, for a sign-up that started with one.
function getUserNameAndImageValues(oauthSigninSessionId: string | null): string {
  return oauthSigninSessionId !== null
    ? `(SELECT oauth_signin_session.name FROM oauth_signin_session WHERE oauth_signin_session.id = signup_session.oauth_signin_session_id),
(SELECT oauth_signin_session.image FROM oauth_signin_session WHERE oauth_signin_session.id = signup_session.oauth_signin_session_id)`
    : "NULL, NULL"
}

function getOAuthAccountStatements(
  signupSessionId: string,
  oauthSigninSessionId: string | null,
  now: Date
): DatabaseStatement[] {
  if (oauthSigninSessionId === null) {
    return []
  }

  return [
    {
      statement: `INSERT INTO oauth_account (id, user_id, provider, provider_user_id, label, access_token, refresh_token, access_token_expires_at, created_at)
SELECT ?, user.id, oauth_signin_session.provider, oauth_signin_session.provider_user_id, oauth_signin_session.label, oauth_signin_session.access_token, oauth_signin_session.refresh_token, oauth_signin_session.access_token_expires_at, ? FROM signup_session
INNER JOIN user ON user.id = signup_session.target_user_id
INNER JOIN oauth_signin_session ON oauth_signin_session.id = signup_session.oauth_signin_session_id
WHERE signup_session.id = ?`,
      params: [generateItemId(), toUnixSeconds(now), signupSessionId]
    },
    {
      statement: `DELETE FROM oauth_signin_session WHERE id IN (
SELECT signup_session.oauth_signin_session_id FROM signup_session
INNER JOIN user ON user.id = signup_session.target_user_id
WHERE signup_session.id = ?
)`,
      params: [signupSessionId]
    }
  ]
}

export async function completeSignupWithoutPasskeyRegistration(
  server: Server,
  signupSessionId: string,
  userPassword: string | null,
  oauthSigninSessionId: string | null
): Promise<{ user: User; authSession: AuthSession; authSessionSecret: Uint8Array }> {
  const now = getCurrentTimeSecondPrecision()

  let userPasswordHash: Uint8Array | null = null
  let userPasswordSalt: Uint8Array | null = null

  if (userPassword !== null) {
    userPasswordSalt = generateHashingSalt()
    userPasswordHash = await hashUserPassword(server, userPassword, userPasswordSalt)
  }

  const authSessionId = generateItemId()
  const authSessionSecret = generateSessionSecret()
  const authSessionSecretHash = hashSessionSecret(authSessionSecret)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `INSERT INTO user (id, email_address, name, image, created_at${server.authMethods.password ? ", password_hash, password_salt" : ""})
SELECT target_user_id, email_address, ${getUserNameAndImageValues(oauthSigninSessionId)}, ?${server.authMethods.password ? ", ?, ?" : ""} FROM signup_session
WHERE id = ?
AND email_address_verified = 1
${server.authMethods.passkey ? "AND passkey_webauthn_credential_id IS NULL" : ""}
RETURNING id, email_address, name, image`,
        params: [
          toUnixSeconds(now),
          ...(server.authMethods.password ? [userPasswordHash, userPasswordSalt] : []),
          signupSessionId
        ]
      },
      {
        statement: `INSERT INTO auth_session (id, user_id, secret_hash, created_at, expires_at)
SELECT ?, user.id, ?, ?, ? FROM user
INNER JOIN signup_session ON signup_session.target_user_id = user.id
WHERE signup_session.id = ?`,
        params: [
          authSessionId,
          authSessionSecretHash,
          toUnixSeconds(now),
          toUnixSeconds(createAuthSessionExpiration(now)),
          signupSessionId
        ]
      },
      ...getOAuthAccountStatements(signupSessionId, oauthSigninSessionId, now),
      {
        statement:
          "DELETE FROM signup_session WHERE id = ? AND EXISTS (SELECT 1 FROM user WHERE user.id = signup_session.target_user_id)",
        params: [signupSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete signup: ${String(error)}`)
  }

  let userRow: Row | null = null

  for (const row of results[0] ?? []) {
    userRow = row
  }

  if (userRow === null) {
    throw new ItemNotFoundError()
  }

  const user: User = {
    id: userRow.string(0),
    emailAddress: userRow.string(1),
    name: userRow.stringNullable(2),
    image: userRow.stringNullable(3),
    passwordHash: userPasswordHash,
    passwordSalt: userPasswordSalt,
    createdAt: now
  }

  const authSession: AuthSession = {
    id: authSessionId,
    userId: user.id,
    secretHash: authSessionSecretHash,
    createdAt: now,
    expiresAt: createAuthSessionExpiration(now)
  }

  return { user, authSession, authSessionSecret }
}

export async function completeSignupWithPasskeyRegistration(
  server: Server,
  signupSessionId: string,
  passkeyName: string,
  oauthSigninSessionId: string | null
): Promise<{
  user: User
  passkey: Passkey
  authSession: AuthSession
  authSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const passkeyId = generateItemId()

  const authSessionId = generateItemId()
  const authSessionSecret = generateSessionSecret()
  const authSessionSecretHash = hashSessionSecret(authSessionSecret)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `INSERT INTO user (id, email_address, name, image, created_at)
SELECT target_user_id, email_address, ${getUserNameAndImageValues(oauthSigninSessionId)}, ? FROM signup_session
WHERE id = ?
AND email_address_verified = 1
AND passkey_webauthn_credential_id IS NOT NULL
RETURNING id, email_address, name, image`,
        params: [toUnixSeconds(now), signupSessionId]
      },
      {
        statement: `INSERT INTO passkey (id, user_id, webauthn_credential_id, cose_public_key, webauthn_authenticator_id, name, created_at)
SELECT ?, user.id, signup_session.passkey_webauthn_credential_id, signup_session.passkey_cose_public_key, signup_session.passkey_webauthn_authenticator_id, ?, ? FROM signup_session
INNER JOIN user ON user.id = signup_session.target_user_id
WHERE signup_session.id = ?
RETURNING webauthn_credential_id, cose_public_key, webauthn_authenticator_id, name`,
        params: [passkeyId, passkeyName, toUnixSeconds(now), signupSessionId]
      },
      {
        statement: `INSERT INTO auth_session (id, user_id, secret_hash, created_at, expires_at)
SELECT ?, user.id, ?, ?, ? FROM user
INNER JOIN signup_session ON signup_session.target_user_id = user.id
WHERE signup_session.id = ?`,
        params: [
          authSessionId,
          authSessionSecretHash,
          toUnixSeconds(now),
          toUnixSeconds(createAuthSessionExpiration(now)),
          signupSessionId
        ]
      },
      ...getOAuthAccountStatements(signupSessionId, oauthSigninSessionId, now),
      {
        statement:
          "DELETE FROM signup_session WHERE id = ? AND EXISTS (SELECT 1 FROM user WHERE user.id = signup_session.target_user_id)",
        params: [signupSessionId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete signup with passkey registration: ${String(error)}`)
  }

  let userRow: Row | null = null

  for (const row of results[0] ?? []) {
    userRow = row
  }

  let passkeyRow: Row | null = null

  for (const row of results[1] ?? []) {
    passkeyRow = row
  }

  if (userRow === null || passkeyRow === null) {
    throw new ItemNotFoundError()
  }

  const user: User = {
    id: userRow.string(0),
    emailAddress: userRow.string(1),
    name: userRow.stringNullable(2),
    image: userRow.stringNullable(3),
    passwordHash: null,
    passwordSalt: null,
    createdAt: now
  }

  const passkey: Passkey = {
    id: passkeyId,
    userId: user.id,
    webauthnCredentialId: passkeyRow.bytes(0),
    cosePublicKey: passkeyRow.bytes(1),
    webauthnAuthenticatorId: passkeyRow.bytes(2),
    name: passkeyRow.string(3),
    createdAt: now
  }

  const authSession: AuthSession = {
    id: authSessionId,
    userId: user.id,
    secretHash: authSessionSecretHash,
    createdAt: now,
    expiresAt: createAuthSessionExpiration(now)
  }

  return { user, passkey, authSession, authSessionSecret }
}

export async function deleteSignupSession(
  server: Server,
  signupSessionId: string,
  oauthSigninSessionId: string | null
): Promise<void> {
  const results = await server.database.transaction([
    ...(oauthSigninSessionId !== null
      ? [
          {
            statement:
              "DELETE FROM oauth_signin_session WHERE id IN (SELECT oauth_signin_session_id FROM signup_session WHERE id = ?)",
            params: [signupSessionId]
          }
        ]
      : []),
    {
      statement: "DELETE FROM signup_session WHERE id = ? RETURNING id",
      params: [signupSessionId]
    }
  ])

  const signupSessionRows = results.at(-1)

  if (signupSessionRows === undefined || signupSessionRows.count() < 1) {
    throw new ItemNotFoundError()
  }
}
