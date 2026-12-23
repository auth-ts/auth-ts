import type { Rows } from "@pilcrowjs/db-query"
import { sessionTokenCookieNames } from "./action_definitions"
import { constantTimeCompare } from "./crypto"
import { isConstraintError } from "./database"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStatement,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionPasskeyRegistration
} from "./identity_verification"
import type { Passkey } from "./passkey"
import { generateItemId } from "./random"
import type { Server } from "./server"
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import {
  createUserVerificationInsertStatement,
  createVerificationDeletionStatement,
  createVerificationUserLockStatement,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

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

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionPasskeyRegistration,
      passkeyRegistrationSession.id,
      now
    )

  await insertUserVerification(server, authSessionId, [
    createUserVerificationInsertStatement({
      id: passkeyRegistrationSession.id,
      action: "passkey_registration",
      authSessionId,
      secretHash: passkeyRegistrationSession.secretHash,
      createdAt: now
    }),
    createIdentityVerificationSessionInsertStatement(server, identityVerificationSession)
  ])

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
    "SELECT session_id, secret_hash, identity_verified, cose_public_key, webauthn_credential_id, webauthn_authenticator_id, created_at FROM verification WHERE id = ? AND action = 'passkey_registration' AND expires_at > ?",
    [passkeyRegistrationSessionId, toUnixSeconds(new Date())]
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
    `UPDATE verification
SET cose_public_key = ?, webauthn_credential_id = ?, webauthn_authenticator_id = ?
WHERE id = ? AND action = 'passkey_registration' AND cose_public_key IS NULL AND webauthn_credential_id IS NULL AND webauthn_authenticator_id IS NULL RETURNING id`,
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
      // On Postgres, two at the same moment could otherwise both count the same passkeys.
      createVerificationUserLockStatement(passkeyRegistrationSessionId),
      {
        statement: `SELECT count(*) AS count FROM passkey
WHERE user_id = (SELECT user_id FROM verification WHERE id = ? AND action = 'passkey_registration')`,
        params: [passkeyRegistrationSessionId]
      },
      {
        statement: `INSERT INTO passkey (id, user_id, webauthn_credential_id, cose_public_key, webauthn_authenticator_id, name, created_at)
SELECT ?, verification.user_id, verification.webauthn_credential_id, verification.cose_public_key, verification.webauthn_authenticator_id, ?, ? FROM verification
WHERE verification.id = ?
AND verification.action = 'passkey_registration'
AND verification.webauthn_credential_id IS NOT NULL
AND verification.cose_public_key IS NOT NULL
AND verification.webauthn_authenticator_id IS NOT NULL
AND verification.identity_verified = 1
AND (SELECT count(*) FROM passkey WHERE passkey.user_id = verification.user_id) < ?
RETURNING user_id, webauthn_credential_id, cose_public_key, webauthn_authenticator_id, name`,
        params: [
          passkeyId,
          passkeyName,
          toUnixSeconds(now),
          passkeyRegistrationSessionId,
          maxPasskeyCountLimit
        ]
      },
      createVerificationDeletionStatement(
        "verification.id = ? AND verification.action = 'passkey_registration' AND EXISTS (SELECT 1 FROM passkey WHERE id = ?)",
        [passkeyRegistrationSessionId, passkeyId]
      )
    ])
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError()
    }

    throw new Error(`failed to complete passkey registration: ${String(error)}`)
  }

  const [passkeyCountRow] = results[1] ?? []
  const [row] = results[2] ?? []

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
  await deleteUserVerification(server, passkeyRegistrationSessionId, "passkey_registration")
}
