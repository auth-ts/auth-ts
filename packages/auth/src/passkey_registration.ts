import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import type { IdentityVerificationSession } from "./identity_verification"
import { identityVerificationSessionVerifyingActionPasskeyRegistration } from "./identity_verification"
import type { Passkey } from "./passkey"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { generateChallenge } from "./webauthn/parse"

export interface PasskeyRegistrationSession {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  identityVerified: boolean
  passkeyCOSEPublicKey: Uint8Array | null
  passkeyWebauthnCredentialId: Uint8Array | null
  passkeyWebauthnAuthenticatorId: Uint8Array | null
  createdAt: Date
}

function compareSecretAgainstHash(
  passkeyRegistrationSession: PasskeyRegistrationSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), passkeyRegistrationSession.secretHash)
}

export async function createPasskeyRegistrationSession(
  server: Server,
  authSessionId: string
): Promise<{
  passkeyRegistrationSession: PasskeyRegistrationSession
  passkeyRegistrationSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const passkeyRegistrationSessionSecret = generateSessionSecret()

  const passkeyRegistrationSession: PasskeyRegistrationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(passkeyRegistrationSessionSecret),
    identityVerified: false,
    passkeyCOSEPublicKey: null,
    passkeyWebauthnCredentialId: null,
    passkeyWebauthnAuthenticatorId: null,
    createdAt: now
  }

  const identityVerificationSessionSecret = generateSessionSecret()

  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionPasskeyRegistration,
    verifyingActionId: passkeyRegistrationSession.id,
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
          "INSERT INTO passkey_registration_session (id, auth_session_id, secret_hash, created_at) VALUES (?, ?, ?, ?)",
        params: [
          passkeyRegistrationSession.id,
          passkeyRegistrationSession.authSessionId,
          passkeyRegistrationSession.secretHash,
          toUnixSeconds(passkeyRegistrationSession.createdAt)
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

    throw new Error(`failed to create passkey registration session: ${String(error)}`)
  }

  return {
    passkeyRegistrationSession,
    passkeyRegistrationSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getPasskeyRegistrationSession(
  server: Server,
  passkeyRegistrationSessionId: string
): Promise<PasskeyRegistrationSession> {
  const row = await server.database.queryOne(
    "SELECT auth_session_id, secret_hash, identity_verified, passkey_cose_public_key, passkey_webauthn_credential_id, passkey_webauthn_authenticator_id, created_at FROM passkey_registration_session WHERE id = ?",
    [passkeyRegistrationSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const passkeyRegistrationSession: PasskeyRegistrationSession = {
    id: passkeyRegistrationSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    identityVerified: Boolean(row.number(2)),
    passkeyCOSEPublicKey: row.bytesNullable(3),
    passkeyWebauthnCredentialId: row.bytesNullable(4),
    passkeyWebauthnAuthenticatorId: row.bytesNullable(5),
    createdAt: fromUnixSeconds(row.number(6))
  }

  if (Date.now() - passkeyRegistrationSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError()
  }

  return passkeyRegistrationSession
}

export class InvalidPasskeyRegistrationSessionTokenError extends Error {
  constructor() {
    super("invalid passkey registration session token")
  }
}

export async function validatePasskeyRegistrationSessionToken(
  server: Server,
  passkeyRegistrationSessionToken: string
): Promise<PasskeyRegistrationSession> {
  let passkeyRegistrationSessionId: string
  let passkeyRegistrationSessionSecret: Uint8Array

  try {
    ;({ sessionId: passkeyRegistrationSessionId, sessionSecret: passkeyRegistrationSessionSecret } =
      parseSessionToken(passkeyRegistrationSessionToken))
  } catch {
    throw new InvalidPasskeyRegistrationSessionTokenError()
  }

  let passkeyRegistrationSession: PasskeyRegistrationSession

  try {
    passkeyRegistrationSession = await getPasskeyRegistrationSession(
      server,
      passkeyRegistrationSessionId
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPasskeyRegistrationSessionTokenError()
    }

    throw new Error(`failed to get passkey registration session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(passkeyRegistrationSession, passkeyRegistrationSessionSecret)) {
    throw new InvalidPasskeyRegistrationSessionTokenError()
  }

  return passkeyRegistrationSession
}

export const passkeyRegistrationSessionTokenCookieName: string =
  sessionTokenCookieNames.passkeyRegistrationSessionToken

export async function validateRequestPasskeyRegistrationSessionToken(
  server: Server,
  request: Request
): Promise<{
  passkeyRegistrationSession: PasskeyRegistrationSession
  passkeyRegistrationSessionToken: string
}> {
  const passkeyRegistrationSessionToken = getCookie(
    request,
    passkeyRegistrationSessionTokenCookieName
  )

  if (passkeyRegistrationSessionToken === null) {
    throw new InvalidPasskeyRegistrationSessionTokenError()
  }

  const passkeyRegistrationSession = await validatePasskeyRegistrationSessionToken(
    server,
    passkeyRegistrationSessionToken
  )

  return { passkeyRegistrationSession, passkeyRegistrationSessionToken }
}

export async function setPasskeyRegistrationSessionPasskeyWebauthnCredential(
  server: Server,
  passkeyRegistrationSessionId: string,
  webauthnCredentialId: Uint8Array,
  cosePublicKey: Uint8Array,
  webauthnAuthenticatorId: Uint8Array
): Promise<void> {
  const result = await server.database.query(
    `UPDATE passkey_registration_session
SET passkey_cose_public_key = ?, passkey_webauthn_credential_id = ?, passkey_webauthn_authenticator_id = ?
WHERE id = ? AND passkey_cose_public_key IS NULL AND passkey_webauthn_credential_id IS NULL AND passkey_webauthn_authenticator_id IS NULL RETURNING id`,
    [cosePublicKey, webauthnCredentialId, webauthnAuthenticatorId, passkeyRegistrationSessionId]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export const maxPasskeyCountLimit = 10

export async function completePasskeyRegistration(
  server: Server,
  passkeyRegistrationSessionId: string,
  passkeyName: string
): Promise<Passkey> {
  const now = getCurrentTimeSecondPrecision()

  const passkeyId = generateItemId()

  let results: Rows[]

  try {
    results = await server.database.transaction([
      {
        statement: `SELECT count(*) AS count FROM passkey
WHERE user_id = (
SELECT auth_session.user_id FROM passkey_registration_session
INNER JOIN auth_session ON passkey_registration_session.auth_session_id = auth_session.id
WHERE passkey_registration_session.id = ?
)`,
        params: [passkeyRegistrationSessionId]
      },
      {
        statement: `INSERT INTO passkey (id, user_id, webauthn_credential_id, cose_public_key, webauthn_authenticator_id, name, created_at)
SELECT ?, auth_session.user_id, passkey_registration_session.passkey_webauthn_credential_id, passkey_registration_session.passkey_cose_public_key, passkey_registration_session.passkey_webauthn_authenticator_id, ?, ? FROM passkey_registration_session
INNER JOIN auth_session ON passkey_registration_session.auth_session_id = auth_session.id
WHERE passkey_registration_session.id = ?
AND passkey_registration_session.passkey_webauthn_credential_id IS NOT NULL
AND passkey_registration_session.passkey_cose_public_key IS NOT NULL
AND passkey_registration_session.passkey_webauthn_authenticator_id IS NOT NULL
AND passkey_registration_session.identity_verified = 1
AND (SELECT count(*) FROM passkey WHERE passkey.user_id = auth_session.user_id) < ?
RETURNING user_id, webauthn_credential_id, cose_public_key, webauthn_authenticator_id, name`,
        params: [
          passkeyId,
          passkeyName,
          toUnixSeconds(now),
          passkeyRegistrationSessionId,
          maxPasskeyCountLimit
        ]
      },
      {
        statement:
          "DELETE FROM passkey_registration_session WHERE id = ? AND EXISTS (SELECT 1 FROM passkey WHERE id = ?)",
        params: [passkeyRegistrationSessionId, passkeyId]
      }
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete passkey registration: ${String(error)}`)
  }

  const [passkeyCountRow] = results[0] ?? []
  const [row] = results[1] ?? []

  if (row === undefined) {
    if (passkeyCountRow !== undefined && passkeyCountRow.number(0) >= maxPasskeyCountLimit) {
      throw new ItemConflictError()
    }

    throw new ItemNotFoundError()
  }

  return {
    id: passkeyId,
    userId: row.string(0),
    webauthnCredentialId: row.bytes(1),
    cosePublicKey: row.bytes(2),
    webauthnAuthenticatorId: row.bytes(3),
    name: row.string(4),
    createdAt: now
  }
}

export async function deletePasskeyRegistrationSession(
  server: Server,
  passkeyRegistrationSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement:
        "DELETE FROM identity_verification_session WHERE verifying_action = 'passkey_registration' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM passkey_registration_session WHERE id = ?)",
      params: [passkeyRegistrationSessionId, passkeyRegistrationSessionId]
    },
    {
      statement: "DELETE FROM passkey_registration_session WHERE id = ? RETURNING id",
      params: [passkeyRegistrationSessionId]
    }
  ])

  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError()
  }
}
