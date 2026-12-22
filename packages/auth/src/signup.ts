import type { Row, Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { type AuthSession, createAuthSessionExpiration } from "./auth_session"
import { constantTimeCompare, constantTimeCompareStrings } from "./crypto"
import { isConstraintError } from "./database"
import { generateEmailAddressVerificationCode } from "./email_address_verification"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import { generateHashingSalt } from "./hashing"
import type { Passkey } from "./passkey"
import { generatePhoneCode } from "./phone_code"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import type { User } from "./user"
import {
  checkUserEmailAddressAvailability,
  checkUserPhoneNumberAvailability,
  hashUserPassword
} from "./user"

export interface SignupInfo {
  /** Not verified yet when sign-up starts. */
  emailAddress: string | null
  /** Not verified yet when sign-up starts. */
  phoneNumber: string | null
  /** The key in `oauth`, such as `google`. */
  provider: string | null
  providerUserId: string | null
  /** The body has already been read. */
  request: Request
}

export type AllowSignup = boolean | ((info: SignupInfo) => boolean | Promise<boolean>)

export async function isSignupAllowed(
  server: Server,
  {
    emailAddress = null,
    phoneNumber = null,
    provider = null,
    providerUserId = null
  }: Partial<Omit<SignupInfo, "request">>
): Promise<boolean> {
  const { allowSignup, request } = server

  return typeof allowSignup === "function"
    ? await allowSignup({ emailAddress, phoneNumber, provider, providerUserId, request })
    : allowSignup
}

export interface SignupSession {
  id: string
  secretHash: Uint8Array
  targetUserId: string
  // A signup has either an email address or a phone number.
  emailAddress: string | null
  emailAddressVerificationCode: string | null
  emailAddressVerified: boolean
  phoneNumber: string | null
  phoneNumberVerificationCode: string | null
  phoneNumberVerificationCodeCreatedAt: Date | null
  phoneNumberVerified: boolean
  passkeyWebauthnCredentialId: Uint8Array | null
  passkeyCOSEPublicKey: Uint8Array | null
  passkeyWebauthnAuthenticatorId: Uint8Array | null
  createdAt: Date
}

function compareSecretAgainstHash(signupSession: SignupSession, secret: Uint8Array): boolean {
  return constantTimeCompare(hashSessionSecret(secret), signupSession.secretHash)
}

export function compareEmailAddressVerificationCode(
  signupSession: SignupSession,
  emailAddressVerificationCode: string
): boolean {
  if (signupSession.emailAddressVerificationCode === null) {
    return false
  }

  return constantTimeCompareStrings(
    emailAddressVerificationCode,
    signupSession.emailAddressVerificationCode
  )
}

export function comparePhoneNumberVerificationCode(
  signupSession: SignupSession,
  phoneNumberVerificationCode: string
): boolean {
  if (signupSession.phoneNumberVerificationCode === null) {
    return false
  }

  return constantTimeCompareStrings(
    phoneNumberVerificationCode,
    signupSession.phoneNumberVerificationCode
  )
}

export async function createSignupSession(
  server: Server,
  emailAddress: string
): Promise<{
  signupSession: SignupSession & { emailAddress: string; emailAddressVerificationCode: string }
  signupSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const signupSession = {
    id,
    secretHash,
    targetUserId: generateItemId(),
    emailAddress,
    emailAddressVerificationCode: generateEmailAddressVerificationCode(),
    emailAddressVerified: false,
    phoneNumber: null,
    phoneNumberVerificationCode: null,
    phoneNumberVerificationCodeCreatedAt: null,
    phoneNumberVerified: false,
    passkeyWebauthnCredentialId: null,
    passkeyCOSEPublicKey: null,
    passkeyWebauthnAuthenticatorId: null,
    createdAt: now
  }

  try {
    await server.database.execute(
      "INSERT INTO signup_session (id, secret_hash, target_user_id, email_address, email_address_verification_code, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [
        signupSession.id,
        signupSession.secretHash,
        signupSession.targetUserId,
        signupSession.emailAddress,
        signupSession.emailAddressVerificationCode,
        toUnixSeconds(signupSession.createdAt)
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

export async function createPhoneNumberSignupSession(
  server: Server,
  phoneNumber: string
): Promise<{
  signupSession: SignupSession & { phoneNumber: string; phoneNumberVerificationCode: string }
  signupSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const id = generateItemId()
  const secret = generateSessionSecret()
  const secretHash = hashSessionSecret(secret)

  const signupSession = {
    id,
    secretHash,
    targetUserId: generateItemId(),
    emailAddress: null,
    emailAddressVerificationCode: null,
    emailAddressVerified: false,
    phoneNumber,
    phoneNumberVerificationCode: generatePhoneCode(),
    phoneNumberVerificationCodeCreatedAt: now,
    phoneNumberVerified: false,
    passkeyWebauthnCredentialId: null,
    passkeyCOSEPublicKey: null,
    passkeyWebauthnAuthenticatorId: null,
    createdAt: now
  }

  try {
    await server.database.execute(
      "INSERT INTO signup_session (id, secret_hash, target_user_id, phone_number, phone_number_verification_code, phone_number_verification_code_created_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [
        signupSession.id,
        signupSession.secretHash,
        signupSession.targetUserId,
        signupSession.phoneNumber,
        signupSession.phoneNumberVerificationCode,
        toUnixSeconds(signupSession.phoneNumberVerificationCodeCreatedAt),
        toUnixSeconds(signupSession.createdAt)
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

// Columns only exist for the options that are on.
function getOptionalSignupSessionColumns(server: Server): string {
  return [
    server.emailAddress
      ? "email_address, email_address_verification_code, email_address_verified"
      : "NULL AS email_address, NULL AS email_address_verification_code, 0 AS email_address_verified",
    server.phoneNumber
      ? "phone_number, phone_number_verification_code, phone_number_verification_code_created_at, phone_number_verified"
      : "NULL AS phone_number, NULL AS phone_number_verification_code, NULL AS phone_number_verification_code_created_at, 0 AS phone_number_verified",
    server.authMethods.passkey
      ? "passkey_webauthn_credential_id, passkey_cose_public_key, passkey_webauthn_authenticator_id"
      : "NULL AS passkey_webauthn_credential_id, NULL AS passkey_cose_public_key, NULL AS passkey_webauthn_authenticator_id"
  ].join(", ")
}

export async function getSignupSession(
  server: Server,
  signupSessionId: string
): Promise<SignupSession> {
  const row = await server.database.queryOne(
    `SELECT secret_hash, target_user_id, created_at, ${getOptionalSignupSessionColumns(server)} FROM signup_session WHERE id = ?`,
    [signupSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const signupSession: SignupSession = {
    id: signupSessionId,
    secretHash: row.bytes(0),
    targetUserId: row.string(1),
    emailAddress: row.stringNullable(3),
    emailAddressVerificationCode: row.stringNullable(4),
    emailAddressVerified: Boolean(row.number(5)),
    phoneNumber: row.stringNullable(6),
    phoneNumberVerificationCode: row.stringNullable(7),
    phoneNumberVerificationCodeCreatedAt:
      row.get(8) === null ? null : fromUnixSeconds(row.number(8)),
    phoneNumberVerified: Boolean(row.number(9)),
    passkeyWebauthnCredentialId: row.bytesNullable(10),
    passkeyCOSEPublicKey: row.bytesNullable(11),
    passkeyWebauthnAuthenticatorId: row.bytesNullable(12),
    createdAt: fromUnixSeconds(row.number(2))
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

export async function replaceSignupSessionPhoneNumberVerificationCode(
  server: Server,
  signupSessionId: string
): Promise<string> {
  const phoneNumberVerificationCode = generatePhoneCode()

  const result = await server.database.query(
    "UPDATE signup_session SET phone_number_verification_code = ?, phone_number_verification_code_created_at = ? WHERE id = ? AND phone_number_verified = 0 RETURNING id",
    [phoneNumberVerificationCode, toUnixSeconds(new Date()), signupSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return phoneNumberVerificationCode
}

export async function setSignupSessionAsPhoneNumberVerified(
  server: Server,
  signupSessionId: string
): Promise<void> {
  const result = await server.database.query(
    "UPDATE signup_session SET phone_number_verified = 1 WHERE id = ? AND phone_number_verified = 0 RETURNING id",
    [signupSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

// The identifiers a user gets from the signup, and whether one of them is verified.
function createSignupSessionIdentifierQuery(server: Server): {
  columns: string
  returnedColumns: string
  verified: string
} {
  const columns = [
    ...(server.emailAddress ? ["email_address"] : []),
    ...(server.phoneNumber ? ["phone_number"] : [])
  ]

  return {
    columns: columns.join(", "),
    returnedColumns: [
      server.emailAddress ? "email_address" : "NULL AS email_address",
      server.phoneNumber ? "phone_number" : "NULL AS phone_number"
    ].join(", "),
    verified: `(${columns.map((column) => `${column}_verified = 1`).join(" OR ")})`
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

export async function checkSignupSessionIdentifierAvailability(
  server: Server,
  signupSession: SignupSession
): Promise<boolean> {
  const { emailAddress, phoneNumber } = signupSession

  return (
    (emailAddress === null || (await checkUserEmailAddressAvailability(server, emailAddress))) &&
    (phoneNumber === null || (await checkUserPhoneNumberAvailability(server, phoneNumber)))
  )
}

export async function completeSignupWithoutPasskeyRegistration(
  server: Server,
  signupSessionId: string,
  userPassword: string | null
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
  const { columns, returnedColumns, verified } = createSignupSessionIdentifierQuery(server)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `INSERT INTO user (id, ${columns}, created_at${server.authMethods.password ? ", password_hash, password_salt" : ""})
SELECT target_user_id, ${columns}, ?${server.authMethods.password ? ", ?, ?" : ""} FROM signup_session
WHERE id = ?
AND ${verified}
${server.authMethods.passkey ? "AND passkey_webauthn_credential_id IS NULL" : ""}
RETURNING id, ${returnedColumns}`,
        params: [
          toUnixSeconds(now),
          ...(server.authMethods.password ? [userPasswordHash, userPasswordSalt] : []),
          signupSessionId
        ]
      },
      {
        statement: `INSERT INTO auth_session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, ip_country, user_agent)
SELECT ?, user.id, ?, ?, ?, ?, ?, ?, ? FROM user
INNER JOIN signup_session ON signup_session.target_user_id = user.id
WHERE signup_session.id = ?`,
        params: [
          authSessionId,
          authSessionSecretHash,
          toUnixSeconds(now),
          toUnixSeconds(now),
          toUnixSeconds(createAuthSessionExpiration(server, now)),
          server.ipAddress,
          server.ipCountry,
          server.userAgent,
          signupSessionId
        ]
      },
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
    emailAddress: userRow.stringNullable(1),
    phoneNumber: userRow.stringNullable(2),
    username: null,
    displayUsername: null,
    name: null,
    image: null,
    passwordHash: userPasswordHash,
    passwordSalt: userPasswordSalt,
    passkeyOnly: false,
    twoFactorMethod: null,
    createdAt: now
  }

  const authSession: AuthSession = {
    id: authSessionId,
    userId: user.id,
    secretHash: authSessionSecretHash,
    createdAt: now,
    updatedAt: now,
    expiresAt: createAuthSessionExpiration(server, now),
    ipAddress: server.ipAddress,
    ipCountry: server.ipCountry,
    userAgent: server.userAgent
  }

  return { user, authSession, authSessionSecret }
}

export async function completeSignupWithPasskeyRegistration(
  server: Server,
  signupSessionId: string,
  passkeyName: string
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
  const { columns, returnedColumns, verified } = createSignupSessionIdentifierQuery(server)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `INSERT INTO user (id, ${columns}, created_at)
SELECT target_user_id, ${columns}, ? FROM signup_session
WHERE id = ?
AND ${verified}
AND passkey_webauthn_credential_id IS NOT NULL
RETURNING id, ${returnedColumns}`,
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
        statement: `INSERT INTO auth_session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, ip_country, user_agent)
SELECT ?, user.id, ?, ?, ?, ?, ?, ?, ? FROM user
INNER JOIN signup_session ON signup_session.target_user_id = user.id
WHERE signup_session.id = ?`,
        params: [
          authSessionId,
          authSessionSecretHash,
          toUnixSeconds(now),
          toUnixSeconds(now),
          toUnixSeconds(createAuthSessionExpiration(server, now)),
          server.ipAddress,
          server.ipCountry,
          server.userAgent,
          signupSessionId
        ]
      },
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
    emailAddress: userRow.stringNullable(1),
    phoneNumber: userRow.stringNullable(2),
    username: null,
    displayUsername: null,
    name: null,
    image: null,
    passwordHash: null,
    passwordSalt: null,
    passkeyOnly: false,
    twoFactorMethod: null,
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
    updatedAt: now,
    expiresAt: createAuthSessionExpiration(server, now),
    ipAddress: server.ipAddress,
    ipCountry: server.ipCountry,
    userAgent: server.userAgent
  }

  return { user, passkey, authSession, authSessionSecret }
}

export async function deleteSignupSession(server: Server, signupSessionId: string): Promise<void> {
  const result = await server.database.query(
    "DELETE FROM signup_session WHERE id = ? RETURNING id",
    [signupSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}
