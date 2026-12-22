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
import {
  createActionCondition,
  createPhoneNumberVerificationCodeInsertStatement,
  createVerificationDeletionStatement,
  createVerificationExpiration,
  deleteVerification
} from "./verification"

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
      "INSERT INTO verification (id, action, target_id, secret_hash, identifier, code, created_at, expires_at) VALUES (?, 'signup', ?, ?, ?, ?, ?, ?)",
      [
        signupSession.id,
        signupSession.targetUserId,
        signupSession.secretHash,
        signupSession.emailAddress,
        signupSession.emailAddressVerificationCode,
        toUnixSeconds(signupSession.createdAt),
        toUnixSeconds(createVerificationExpiration(signupSession.createdAt))
      ]
    )
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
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
    await server.database.transaction([
      {
        statement:
          "INSERT INTO verification (id, action, target_id, secret_hash, identifier, created_at, expires_at) VALUES (?, 'phone_number_signup', ?, ?, ?, ?, ?)",
        params: [
          signupSession.id,
          signupSession.targetUserId,
          signupSession.secretHash,
          signupSession.phoneNumber,
          toUnixSeconds(signupSession.createdAt),
          toUnixSeconds(createVerificationExpiration(signupSession.createdAt))
        ]
      },
      createPhoneNumberVerificationCodeInsertStatement(
        signupSession.id,
        "phone_number_signup",
        signupSession.phoneNumberVerificationCode,
        signupSession.phoneNumberVerificationCodeCreatedAt
      )
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to insert into verification table: ${String(error)}`)
  }

  return { signupSession, signupSessionSecret: secret }
}

function createSignupActionCondition(server: Server): string {
  return createActionCondition([
    ...(server.emailAddress ? ["signup" as const] : []),
    ...(server.phoneNumber ? ["phone_number_signup" as const] : [])
  ])
}

export async function getSignupSession(
  server: Server,
  signupSessionId: string
): Promise<SignupSession> {
  const passkeyColumns = server.authMethods.passkey
    ? "verification.webauthn_credential_id, verification.cose_public_key, verification.webauthn_authenticator_id"
    : "NULL AS webauthn_credential_id, NULL AS cose_public_key, NULL AS webauthn_authenticator_id"

  const row = await server.database.queryOne(
    `SELECT verification.secret_hash, verification.target_id, verification.created_at, verification.action, verification.identifier, verification.code, verification.identity_verified, ${passkeyColumns}, phone_code.code AS phone_code, phone_code.created_at AS phone_code_created_at FROM verification
LEFT JOIN verification AS phone_code ON phone_code.target_id = verification.id AND phone_code.action = 'phone_number_verification_code'
WHERE verification.id = ? AND ${createSignupActionCondition(server)} AND verification.expires_at > ?`,
    [signupSessionId, toUnixSeconds(new Date())]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const phoneNumberSignup = row.string(3) === "phone_number_signup"
  const verified = Boolean(row.number(6))

  const signupSession: SignupSession = {
    id: signupSessionId,
    secretHash: row.bytes(0),
    targetUserId: row.string(1),
    emailAddress: phoneNumberSignup ? null : row.string(4),
    emailAddressVerificationCode: row.stringNullable(5),
    emailAddressVerified: !phoneNumberSignup && verified,
    phoneNumber: phoneNumberSignup ? row.string(4) : null,
    phoneNumberVerificationCode: row.stringNullable(10),
    phoneNumberVerificationCodeCreatedAt:
      row.get(11) === null ? null : fromUnixSeconds(row.number(11)),
    phoneNumberVerified: phoneNumberSignup && verified,
    passkeyWebauthnCredentialId: row.bytesNullable(7),
    passkeyCOSEPublicKey: row.bytesNullable(8),
    passkeyWebauthnAuthenticatorId: row.bytesNullable(9),
    createdAt: fromUnixSeconds(row.number(2))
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
    "UPDATE verification SET identity_verified = 1 WHERE id = ? AND action = 'signup' AND identity_verified = 0 RETURNING id",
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

  const { statement, params } = createPhoneNumberVerificationCodeInsertStatement(
    signupSessionId,
    "phone_number_signup",
    phoneNumberVerificationCode,
    new Date(),
    "AND verification.identity_verified = 0"
  )

  const result = await server.database.query(statement, params)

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
    "UPDATE verification SET identity_verified = 1 WHERE id = ? AND action = 'phone_number_signup' AND identity_verified = 0 RETURNING id",
    [signupSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

// A user gets the email address or phone number that was verified.
function createSignupUserColumns(server: Server): {
  columns: string
  values: string
  returning: string
} {
  return {
    columns: [
      ...(server.emailAddressColumn ? ["email_address"] : []),
      ...(server.phoneNumber ? ["phone_number"] : [])
    ].join(", "),
    values: [
      ...(server.emailAddressColumn ? ["CASE WHEN action = 'signup' THEN identifier END"] : []),
      ...(server.phoneNumber
        ? ["CASE WHEN action = 'phone_number_signup' THEN identifier END"]
        : [])
    ].join(", "),
    returning: `${server.emailAddressColumn ? "email_address" : "NULL AS email_address"}, ${
      server.phoneNumber ? "phone_number" : "NULL AS phone_number"
    }`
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
    `UPDATE verification SET webauthn_credential_id = ?, cose_public_key = ?, webauthn_authenticator_id = ? WHERE id = ? AND ${createSignupActionCondition(server)} AND webauthn_credential_id IS NULL RETURNING id`,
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
  const { columns, values, returning } = createSignupUserColumns(server)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `INSERT INTO user (id, ${columns}, created_at${server.authMethods.password ? ", password_hash, password_salt" : ""})
SELECT target_id, ${values}, ?${server.authMethods.password ? ", ?, ?" : ""} FROM verification
WHERE id = ?
AND ${createSignupActionCondition(server)}
AND identity_verified = 1
${server.authMethods.passkey ? "AND webauthn_credential_id IS NULL" : ""}
RETURNING id, ${returning}`,
        params: [
          toUnixSeconds(now),
          ...(server.authMethods.password ? [userPasswordHash, userPasswordSalt] : []),
          signupSessionId
        ]
      },
      {
        statement: `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, user_agent${server.clientIPCountryHeader ? ", ip_country" : ""})
SELECT ?, user.id, ?, ?, ?, ?, ?, ?${server.clientIPCountryHeader ? ", ?" : ""} FROM user
INNER JOIN verification ON verification.target_id = user.id
WHERE verification.id = ?
AND ${createSignupActionCondition(server)}`,
        params: [
          authSessionId,
          authSessionSecretHash,
          toUnixSeconds(now),
          toUnixSeconds(now),
          toUnixSeconds(createAuthSessionExpiration(server, now)),
          server.ipAddress,
          server.userAgent,
          ...(server.clientIPCountryHeader ? [server.ipCountry] : []),
          signupSessionId
        ]
      },
      createVerificationDeletionStatement(
        `verification.id = ? AND ${createSignupActionCondition(server)} AND EXISTS (SELECT 1 FROM user WHERE user.id = verification.target_id)`,
        [signupSessionId]
      )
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
  const { columns, values, returning } = createSignupUserColumns(server)

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `INSERT INTO user (id, ${columns}, created_at)
SELECT target_id, ${values}, ? FROM verification
WHERE id = ?
AND ${createSignupActionCondition(server)}
AND identity_verified = 1
AND webauthn_credential_id IS NOT NULL
RETURNING id, ${returning}`,
        params: [toUnixSeconds(now), signupSessionId]
      },
      {
        statement: `INSERT INTO passkey (id, user_id, webauthn_credential_id, cose_public_key, webauthn_authenticator_id, name, created_at)
SELECT ?, user.id, verification.webauthn_credential_id, verification.cose_public_key, verification.webauthn_authenticator_id, ?, ? FROM verification
INNER JOIN user ON user.id = verification.target_id
WHERE verification.id = ?
AND ${createSignupActionCondition(server)}
RETURNING webauthn_credential_id, cose_public_key, webauthn_authenticator_id, name`,
        params: [passkeyId, passkeyName, toUnixSeconds(now), signupSessionId]
      },
      {
        statement: `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at, ip_address, user_agent${server.clientIPCountryHeader ? ", ip_country" : ""})
SELECT ?, user.id, ?, ?, ?, ?, ?, ?${server.clientIPCountryHeader ? ", ?" : ""} FROM user
INNER JOIN verification ON verification.target_id = user.id
WHERE verification.id = ?
AND ${createSignupActionCondition(server)}`,
        params: [
          authSessionId,
          authSessionSecretHash,
          toUnixSeconds(now),
          toUnixSeconds(now),
          toUnixSeconds(createAuthSessionExpiration(server, now)),
          server.ipAddress,
          server.userAgent,
          ...(server.clientIPCountryHeader ? [server.ipCountry] : []),
          signupSessionId
        ]
      },
      createVerificationDeletionStatement(
        `verification.id = ? AND ${createSignupActionCondition(server)} AND EXISTS (SELECT 1 FROM user WHERE user.id = verification.target_id)`,
        [signupSessionId]
      )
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
  await deleteVerification(server, signupSessionId, ["signup", "phone_number_signup"])
}
