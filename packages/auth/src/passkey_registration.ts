import { constantTimeCompare } from "./crypto";
import { isConstraintError, toBytes, toNullableBytes } from "./database";
import { ItemConflictError, ItemNotFoundError } from "./errors";
import type { IdentityVerificationSession } from "./identity_verification";
import { identityVerificationSessionVerifyingActionPasskeyRegistration } from "./identity_verification";
import type { Passkey } from "./passkey";
import { generateItemId } from "./random";
import type { Server } from "./server";
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session";
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time";
import { generateChallenge } from "./webauthn";

export interface PasskeyRegistrationSession {
  id: string;
  authSessionId: string;
  secretHash: Uint8Array;
  identityVerified: boolean;
  passkeyCOSEPublicKey: Uint8Array | null;
  passkeyWebauthnCredentialId: Uint8Array | null;
  passkeyWebauthnAuthenticatorId: Uint8Array | null;
  createdAt: Date;
}

export function comparePasskeyRegistrationSessionSecretAgainstHash(
  passkeyRegistrationSession: PasskeyRegistrationSession,
  secret: Uint8Array,
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), passkeyRegistrationSession.secretHash);
}

export async function createPasskeyRegistrationSession(
  server: Server,
  authSessionId: string,
): Promise<[PasskeyRegistrationSession, Uint8Array, IdentityVerificationSession, Uint8Array]> {
  const now = getCurrentTimeSecondPrecision();

  const passkeyRegistrationSessionSecret = generateSessionSecret();
  const passkeyRegistrationSession: PasskeyRegistrationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(passkeyRegistrationSessionSecret),
    identityVerified: false,
    passkeyCOSEPublicKey: null,
    passkeyWebauthnCredentialId: null,
    passkeyWebauthnAuthenticatorId: null,
    createdAt: now,
  };

  const identityVerificationSessionSecret = generateSessionSecret();
  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionPasskeyRegistration,
    verifyingActionId: passkeyRegistrationSession.id,
    passkeyVerificationChallenge: generateChallenge(),
    emailCodeHash: null,
    emailCodeSalt: null,
    createdAt: now,
  };

  try {
    await server.database.batch([
      server.database
        .prepare(
          "INSERT INTO passkey_registration_session (id, authSessionId, secretHash, createdAt) VALUES (?, ?, ?, ?)",
        )
        .bind(
          passkeyRegistrationSession.id,
          passkeyRegistrationSession.authSessionId,
          passkeyRegistrationSession.secretHash,
          toUnixSeconds(passkeyRegistrationSession.createdAt),
        ),
      server.database
        .prepare(
          "INSERT INTO identity_verification_session (id, authSessionId, secretHash, verifyingAction, verifyingActionId, passkeyVerificationChallenge, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          identityVerificationSession.id,
          identityVerificationSession.authSessionId,
          identityVerificationSession.secretHash,
          identityVerificationSession.verifyingAction,
          identityVerificationSession.verifyingActionId,
          identityVerificationSession.passkeyVerificationChallenge,
          toUnixSeconds(identityVerificationSession.createdAt),
        ),
    ]);
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError();
    }
    throw new Error(`failed to create passkey registration session: ${String(error)}`);
  }

  return [
    passkeyRegistrationSession,
    passkeyRegistrationSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret,
  ];
}

export async function getPasskeyRegistrationSession(
  server: Server,
  passkeyRegistrationSessionId: string,
): Promise<PasskeyRegistrationSession> {
  const { results } = await server.database
    .prepare(
      "SELECT authSessionId, secretHash, identityVerified, passkeyCosePublicKey, passkeyWebauthnCredentialId, passkeyWebauthnAuthenticatorId, createdAt FROM passkey_registration_session WHERE id = ?",
    )
    .bind(passkeyRegistrationSessionId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  const passkeyRegistrationSession: PasskeyRegistrationSession = {
    id: passkeyRegistrationSessionId,
    authSessionId: row.authSessionId as string,
    secretHash: toBytes(row.secretHash),
    identityVerified: row.identityVerified === 1,
    passkeyCOSEPublicKey: toNullableBytes(row.passkeyCosePublicKey),
    passkeyWebauthnCredentialId: toNullableBytes(row.passkeyWebauthnCredentialId),
    passkeyWebauthnAuthenticatorId: toNullableBytes(row.passkeyWebauthnAuthenticatorId),
    createdAt: fromUnixSeconds(row.createdAt as number),
  };

  if (Date.now() - passkeyRegistrationSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError();
  }

  return passkeyRegistrationSession;
}

export class InvalidPasskeyRegistrationSessionTokenError extends Error {
  constructor() {
    super("invalid passkey registration session token");
  }
}

export async function validatePasskeyRegistrationSessionToken(
  server: Server,
  passkeyRegistrationSessionToken: string,
): Promise<PasskeyRegistrationSession> {
  let passkeyRegistrationSessionId: string;
  let passkeyRegistrationSessionSecret: Uint8Array;
  try {
    [passkeyRegistrationSessionId, passkeyRegistrationSessionSecret] = parseSessionToken(
      passkeyRegistrationSessionToken,
    );
  } catch {
    throw new InvalidPasskeyRegistrationSessionTokenError();
  }

  let passkeyRegistrationSession: PasskeyRegistrationSession;
  try {
    passkeyRegistrationSession = await getPasskeyRegistrationSession(
      server,
      passkeyRegistrationSessionId,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPasskeyRegistrationSessionTokenError();
    }
    throw new Error(`failed to get passkey registration session: ${String(error)}`);
  }

  if (
    !comparePasskeyRegistrationSessionSecretAgainstHash(
      passkeyRegistrationSession,
      passkeyRegistrationSessionSecret,
    )
  ) {
    throw new InvalidPasskeyRegistrationSessionTokenError();
  }

  return passkeyRegistrationSession;
}

export const passkeyRegistrationSessionTokenCookieName = "passkey_registration_session_token";

export async function validateRequestPasskeyRegistrationSessionToken(
  server: Server,
  request: Request,
): Promise<[PasskeyRegistrationSession, string]> {
  const passkeyRegistrationSessionToken = getCookie(
    request,
    passkeyRegistrationSessionTokenCookieName,
  );
  if (passkeyRegistrationSessionToken === null) {
    throw new InvalidPasskeyRegistrationSessionTokenError();
  }
  const passkeyRegistrationSession = await validatePasskeyRegistrationSessionToken(
    server,
    passkeyRegistrationSessionToken,
  );
  return [passkeyRegistrationSession, passkeyRegistrationSessionToken];
}

export async function setPasskeyRegistrationSessionPasskeyWebauthnCredential(
  server: Server,
  passkeyRegistrationSessionId: string,
  webauthnCredentialId: Uint8Array,
  cosePublicKey: Uint8Array,
  webauthnAuthenticatorId: Uint8Array,
): Promise<void> {
  const result = await server.database
    .prepare(
      `UPDATE passkey_registration_session
SET passkeyCosePublicKey = ?, passkeyWebauthnCredentialId = ?, passkeyWebauthnAuthenticatorId = ?
WHERE id = ? AND passkeyCosePublicKey IS NULL AND passkeyWebauthnCredentialId IS NULL AND passkeyWebauthnAuthenticatorId IS NULL`,
    )
    .bind(
      cosePublicKey,
      webauthnCredentialId,
      webauthnAuthenticatorId,
      passkeyRegistrationSessionId,
    )
    .run();
  if (result.meta.changes < 1) {
    throw new ItemNotFoundError();
  }
}

export const maxPasskeyCountLimit = 10;

export async function completePasskeyRegistration(
  server: Server,
  passkeyRegistrationSessionId: string,
  passkeyName: string,
): Promise<Passkey> {
  const now = getCurrentTimeSecondPrecision();

  const passkeyId = generateItemId();

  let results: { results: Record<string, unknown>[] }[];
  try {
    results = await server.database.batch([
      server.database
        .prepare(
          `SELECT count(*) AS count FROM passkey
WHERE userId = (
SELECT auth_session.userId FROM passkey_registration_session
INNER JOIN auth_session ON passkey_registration_session.authSessionId = auth_session.id
WHERE passkey_registration_session.id = ?
)`,
        )
        .bind(passkeyRegistrationSessionId),
      server.database
        .prepare(
          `INSERT INTO passkey (id, userId, webauthnCredentialId, cosePublicKey, webauthnAuthenticatorId, name, createdAt)
SELECT ?, auth_session.userId, passkey_registration_session.passkeyWebauthnCredentialId, passkey_registration_session.passkeyCosePublicKey, passkey_registration_session.passkeyWebauthnAuthenticatorId, ?, ? FROM passkey_registration_session
INNER JOIN auth_session ON passkey_registration_session.authSessionId = auth_session.id
WHERE passkey_registration_session.id = ?
AND passkey_registration_session.passkeyWebauthnCredentialId IS NOT NULL
AND passkey_registration_session.passkeyCosePublicKey IS NOT NULL
AND passkey_registration_session.passkeyWebauthnAuthenticatorId IS NOT NULL
AND passkey_registration_session.identityVerified = 1
AND (SELECT count(*) FROM passkey WHERE passkey.userId = auth_session.userId) < ?
RETURNING userId, webauthnCredentialId, cosePublicKey, webauthnAuthenticatorId, name`,
        )
        .bind(
          passkeyId,
          passkeyName,
          toUnixSeconds(now),
          passkeyRegistrationSessionId,
          maxPasskeyCountLimit,
        ),
      server.database
        .prepare(
          "DELETE FROM passkey_registration_session WHERE id = ? AND EXISTS (SELECT 1 FROM passkey WHERE id = ?)",
        )
        .bind(passkeyRegistrationSessionId, passkeyId),
    ]);
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError();
    }
    throw new Error(`failed to complete passkey registration: ${String(error)}`);
  }

  const passkeyCount = results[0]?.results[0]?.count as number;
  const row = results[1]?.results[0];
  if (row === undefined) {
    if (passkeyCount >= maxPasskeyCountLimit) {
      throw new ItemConflictError();
    }
    throw new ItemNotFoundError();
  }

  return {
    id: passkeyId,
    userId: row.userId as string,
    webauthnCredentialId: toBytes(row.webauthnCredentialId),
    cosePublicKey: toBytes(row.cosePublicKey),
    webauthnAuthenticatorId: toBytes(row.webauthnAuthenticatorId),
    name: row.name as string,
    createdAt: now,
  };
}

export async function deletePasskeyRegistrationSession(
  server: Server,
  passkeyRegistrationSessionId: string,
): Promise<void> {
  const results = await server.database.batch([
    server.database
      .prepare(
        "DELETE FROM identity_verification_session WHERE verifyingAction = 'passkey_registration' AND verifyingActionId = ? AND EXISTS (SELECT 1 FROM passkey_registration_session WHERE id = ?)",
      )
      .bind(passkeyRegistrationSessionId, passkeyRegistrationSessionId),
    server.database
      .prepare("DELETE FROM passkey_registration_session WHERE id = ? RETURNING id")
      .bind(passkeyRegistrationSessionId),
  ]);
  if (results[1]?.results[0] === undefined) {
    throw new ItemNotFoundError();
  }
}
