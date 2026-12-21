import { constantTimeCompare } from "./crypto";
import type { DatabaseStatement } from "./database";
import { isConstraintError, toBytes, toNullableBytes } from "./database";
import { generateEmailCode } from "./email_code";
import { ItemConflictError, ItemNotFoundError } from "./errors";
import { generateHashingSalt, hashWithSalt } from "./hashing";
import { generateItemId } from "./random";
import type { Server } from "./server";
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session";
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time";
import { generateChallenge } from "./webauthn";

export interface IdentityVerificationSession {
  id: string;
  authSessionId: string;
  secretHash: Uint8Array;
  verifyingAction: string;
  verifyingActionId: string;
  passkeyVerificationChallenge: Uint8Array;
  emailCodeHash: Uint8Array | null;
  emailCodeSalt: Uint8Array | null;
  createdAt: Date;
}

export const identityVerificationSessionVerifyingActionEmailAddressUpdate = "email_address_update";
export const identityVerificationSessionVerifyingActionPasskeyRegistration = "passkey_registration";
export const identityVerificationSessionVerifyingActionPasskeyDeletion = "passkey_deletion";
export const identityVerificationSessionVerifyingActionAccountDeletion = "account_deletion";

const verifyingActionTableNames: Record<string, string> = {
  [identityVerificationSessionVerifyingActionEmailAddressUpdate]: "email_address_update_session",
  [identityVerificationSessionVerifyingActionPasskeyRegistration]: "passkey_registration_session",
  [identityVerificationSessionVerifyingActionPasskeyDeletion]: "passkey_deletion_session",
  [identityVerificationSessionVerifyingActionAccountDeletion]: "account_deletion_session",
};

export function compareIdentityVerificationSessionSecretAgainstHash(
  identityVerificationSession: IdentityVerificationSession,
  secret: Uint8Array,
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), identityVerificationSession.secretHash);
}

export function createIdentityVerificationSession(
  server: Server,
  authSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
): [IdentityVerificationSession, Uint8Array, DatabaseStatement] {
  const now = getCurrentTimeSecondPrecision();
  const secret = generateSessionSecret();
  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(secret),
    verifyingAction,
    verifyingActionId,
    passkeyVerificationChallenge: generateChallenge(),
    emailCodeHash: null,
    emailCodeSalt: null,
    createdAt: now,
  };
  const statement = server.database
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
    );
  return [identityVerificationSession, secret, statement];
}

export async function getIdentityVerificationSession(
  server: Server,
  identityVerificationSessionId: string,
): Promise<IdentityVerificationSession> {
  const { results } = await server.database
    .prepare(
      "SELECT authSessionId, secretHash, verifyingAction, verifyingActionId, passkeyVerificationChallenge, emailCodeHash, emailCodeSalt, createdAt FROM identity_verification_session WHERE id = ?",
    )
    .bind(identityVerificationSessionId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  const identityVerificationSession: IdentityVerificationSession = {
    id: identityVerificationSessionId,
    authSessionId: row.authSessionId as string,
    secretHash: toBytes(row.secretHash),
    verifyingAction: row.verifyingAction as string,
    verifyingActionId: row.verifyingActionId as string,
    passkeyVerificationChallenge: toBytes(row.passkeyVerificationChallenge),
    emailCodeHash: toNullableBytes(row.emailCodeHash),
    emailCodeSalt: toNullableBytes(row.emailCodeSalt),
    createdAt: fromUnixSeconds(row.createdAt as number),
  };

  if (Date.now() - identityVerificationSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError();
  }

  return identityVerificationSession;
}

const identityVerificationSessionUserEmailAddressQuery = `SELECT user.emailAddress FROM identity_verification_session
INNER JOIN auth_session ON identity_verification_session.authSessionId = auth_session.id
INNER JOIN user ON auth_session.userId = user.id
WHERE identity_verification_session.id = ?`;

export async function getIdentityVerificationSessionUserEmailAddress(
  server: Server,
  identityVerificationSessionId: string,
): Promise<string> {
  const { results } = await server.database
    .prepare(identityVerificationSessionUserEmailAddressQuery)
    .bind(identityVerificationSessionId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  return row.emailAddress as string;
}

export class InvalidIdentityVerificationSessionTokenError extends Error {
  constructor() {
    super("invalid identity verification session token");
  }
}

export async function validateIdentityVerificationSessionToken(
  server: Server,
  identityVerificationSessionToken: string,
): Promise<IdentityVerificationSession> {
  let identityVerificationSessionId: string;
  let identityVerificationSessionSecret: Uint8Array;
  try {
    [identityVerificationSessionId, identityVerificationSessionSecret] = parseSessionToken(
      identityVerificationSessionToken,
    );
  } catch {
    throw new InvalidIdentityVerificationSessionTokenError();
  }

  let identityVerificationSession: IdentityVerificationSession;
  try {
    identityVerificationSession = await getIdentityVerificationSession(
      server,
      identityVerificationSessionId,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidIdentityVerificationSessionTokenError();
    }
    throw new Error(`failed to get identity verification session: ${String(error)}`);
  }

  if (
    !compareIdentityVerificationSessionSecretAgainstHash(
      identityVerificationSession,
      identityVerificationSessionSecret,
    )
  ) {
    throw new InvalidIdentityVerificationSessionTokenError();
  }

  return identityVerificationSession;
}

export const identityVerificationSessionTokenCookieName = "identity_verification_session_token";

export async function validateRequestIdentityVerificationSessionToken(
  server: Server,
  request: Request,
): Promise<[IdentityVerificationSession, string]> {
  const identityVerificationSessionToken = getCookie(
    request,
    identityVerificationSessionTokenCookieName,
  );
  if (identityVerificationSessionToken === null) {
    throw new InvalidIdentityVerificationSessionTokenError();
  }
  const identityVerificationSession = await validateIdentityVerificationSessionToken(
    server,
    identityVerificationSessionToken,
  );
  return [identityVerificationSession, identityVerificationSessionToken];
}

export function hashEmailCode(emailCode: string, salt: Uint8Array): Promise<Uint8Array> {
  return hashWithSalt(emailCode, salt);
}

export async function issueIdentityVerificationSessionEmailCode(
  server: Server,
  identityVerificationSessionId: string,
): Promise<[string, string]> {
  const emailCode = generateEmailCode();
  const emailCodeSalt = generateHashingSalt();
  const emailCodeHash = await hashEmailCode(emailCode, emailCodeSalt);

  let results: { results: Record<string, unknown>[] }[];
  try {
    results = await server.database.batch([
      server.database
        .prepare(identityVerificationSessionUserEmailAddressQuery)
        .bind(identityVerificationSessionId),
      server.database
        .prepare(
          `UPDATE identity_verification_session SET emailCodeHash = ?, emailCodeSalt = ?
WHERE id = ?
AND EXISTS (SELECT 1 FROM auth_session INNER JOIN user ON auth_session.userId = user.id WHERE auth_session.id = identity_verification_session.authSessionId)`,
        )
        .bind(emailCodeHash, emailCodeSalt, identityVerificationSessionId),
    ]);
  } catch (error) {
    throw new Error(`failed to update identity_verification_session table: ${String(error)}`);
  }

  const row = results[0]?.results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }

  return [emailCode, row.emailAddress as string];
}

export async function revokeIdentityVerificationSessionEmailCode(
  server: Server,
  identityVerificationSessionId: string,
): Promise<void> {
  const result = await server.database
    .prepare(
      "UPDATE identity_verification_session SET emailCodeHash = NULL, emailCodeSalt = NULL WHERE id = ?",
    )
    .bind(identityVerificationSessionId)
    .run();
  if (result.meta.changes < 1) {
    throw new ItemNotFoundError();
  }
}

export async function completeIdentityVerification(
  server: Server,
  identityVerificationSessionId: string,
  verifyingAction: string,
): Promise<void> {
  const tableName = Object.hasOwn(verifyingActionTableNames, verifyingAction)
    ? verifyingActionTableNames[verifyingAction]
    : undefined;
  if (tableName === undefined) {
    throw new Error(`unknown identity verification session verifying action '${verifyingAction}'`);
  }

  let results: { results: Record<string, unknown>[] }[];
  try {
    results = await server.database.batch([
      server.database
        .prepare(
          `UPDATE ${tableName} SET identityVerified = 1 FROM identity_verification_session
WHERE ${tableName}.id = identity_verification_session.verifyingActionId
AND identity_verification_session.id = ?
AND identity_verification_session.verifyingAction = ?
RETURNING ${tableName}.id`,
        )
        .bind(identityVerificationSessionId, verifyingAction),
      server.database
        .prepare(
          `DELETE FROM identity_verification_session
WHERE id = ?
AND verifyingAction = ?
AND EXISTS (SELECT 1 FROM ${tableName} WHERE ${tableName}.id = identity_verification_session.verifyingActionId)`,
        )
        .bind(identityVerificationSessionId, verifyingAction),
    ]);
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError();
    }
    throw new Error(
      `failed to complete identity verification for ${verifyingAction}: ${String(error)}`,
    );
  }

  if (results[0] === undefined || results[0].results.length < 1) {
    throw new ItemNotFoundError();
  }
}
