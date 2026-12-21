import type { AuthSession } from "./auth_session";
import { constantTimeCompare, constantTimeCompareStrings } from "./crypto";
import { isConstraintError, toBytes, toNullableBytes } from "./database";
import { generateEmailAddressVerificationCode } from "./email_address_verification";
import { ItemConflictError, ItemNotFoundError } from "./errors";
import { generateHashingSalt } from "./hashing";
import type { Passkey } from "./passkey";
import { generateItemId } from "./random";
import type { Server } from "./server";
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session";
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time";
import type { User } from "./user";
import { hashUserPassword } from "./user";

export interface SignupSession {
  id: string;
  secretHash: Uint8Array;
  targetUserId: string;
  emailAddress: string;
  emailAddressVerificationCode: string;
  emailAddressVerified: boolean;
  passkeyWebauthnCredentialId: Uint8Array | null;
  passkeyCOSEPublicKey: Uint8Array | null;
  passkeyWebauthnAuthenticatorId: Uint8Array | null;
  createdAt: Date;
}

export function compareSignupSessionSecretAgainstHash(
  signupSession: SignupSession,
  secret: Uint8Array,
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), signupSession.secretHash);
}

export function compareSignupSessionEmailAddressVerificationCode(
  signupSession: SignupSession,
  emailAddressVerificationCode: string,
): boolean {
  return constantTimeCompareStrings(
    emailAddressVerificationCode,
    signupSession.emailAddressVerificationCode,
  );
}

export async function createSignupSession(
  server: Server,
  emailAddress: string,
): Promise<[SignupSession, Uint8Array]> {
  const now = getCurrentTimeSecondPrecision();

  const id = generateItemId();
  const secret = generateSessionSecret();
  const secretHash = hashSessionSecret(secret);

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
    createdAt: now,
  };

  try {
    await server.database
      .prepare(
        "INSERT INTO signup_session (id, secretHash, targetUserId, emailAddress, emailAddressVerificationCode, createdAt) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind(
        signupSession.id,
        signupSession.secretHash,
        signupSession.targetUserId,
        signupSession.emailAddress,
        signupSession.emailAddressVerificationCode,
        toUnixSeconds(signupSession.createdAt),
      )
      .run();
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError();
    }
    throw new Error(`failed to insert into signup_session table: ${String(error)}`);
  }

  return [signupSession, secret];
}

export async function getSignupSession(
  server: Server,
  signupSessionId: string,
): Promise<SignupSession> {
  const { results } = await server.database
    .prepare(
      "SELECT secretHash, targetUserId, emailAddress, emailAddressVerificationCode, emailAddressVerified, passkeyWebauthnCredentialId, passkeyCosePublicKey, passkeyWebauthnAuthenticatorId, createdAt FROM signup_session WHERE id = ?",
    )
    .bind(signupSessionId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  const signupSession: SignupSession = {
    id: signupSessionId,
    secretHash: toBytes(row.secretHash),
    targetUserId: row.targetUserId as string,
    emailAddress: row.emailAddress as string,
    emailAddressVerificationCode: row.emailAddressVerificationCode as string,
    emailAddressVerified: row.emailAddressVerified === 1,
    passkeyWebauthnCredentialId: toNullableBytes(row.passkeyWebauthnCredentialId),
    passkeyCOSEPublicKey: toNullableBytes(row.passkeyCosePublicKey),
    passkeyWebauthnAuthenticatorId: toNullableBytes(row.passkeyWebauthnAuthenticatorId),
    createdAt: fromUnixSeconds(row.createdAt as number),
  };

  if (Date.now() - signupSession.createdAt.getTime() >= 24 * 60 * 60 * 1000) {
    throw new ItemNotFoundError();
  }

  return signupSession;
}

export class InvalidSignupSessionTokenError extends Error {
  constructor() {
    super("invalid signup session token");
  }
}

export async function validateSignupSessionToken(
  server: Server,
  signupSessionToken: string,
): Promise<SignupSession> {
  let signupSessionId: string;
  let signupSessionSecret: Uint8Array;
  try {
    [signupSessionId, signupSessionSecret] = parseSessionToken(signupSessionToken);
  } catch {
    throw new InvalidSignupSessionTokenError();
  }

  let signupSession: SignupSession;
  try {
    signupSession = await getSignupSession(server, signupSessionId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidSignupSessionTokenError();
    }
    throw new Error(`failed to get signup session: ${String(error)}`);
  }

  if (!compareSignupSessionSecretAgainstHash(signupSession, signupSessionSecret)) {
    throw new InvalidSignupSessionTokenError();
  }

  return signupSession;
}

export const signupSessionTokenCookieName = "signup_session_token";

export async function validateRequestSignupSessionToken(
  server: Server,
  request: Request,
): Promise<[SignupSession, string]> {
  const signupSessionToken = getCookie(request, signupSessionTokenCookieName);
  if (signupSessionToken === null) {
    throw new InvalidSignupSessionTokenError();
  }
  const signupSession = await validateSignupSessionToken(server, signupSessionToken);
  return [signupSession, signupSessionToken];
}

export async function setSignupSessionAsEmailAddressVerified(
  server: Server,
  signupSessionId: string,
): Promise<void> {
  const result = await server.database
    .prepare(
      "UPDATE signup_session SET emailAddressVerified = 1 WHERE id = ? AND emailAddressVerified = 0",
    )
    .bind(signupSessionId)
    .run();
  if (result.meta.changes < 1) {
    throw new ItemNotFoundError();
  }
}

export async function setSignupSessionPasskeyWebauthnCredential(
  server: Server,
  signupSessionId: string,
  passkeyWebauthnCredentialId: Uint8Array,
  passkeyCOSEPublicKey: Uint8Array,
  passkeyWebauthnAuthenticatorId: Uint8Array,
): Promise<void> {
  const result = await server.database
    .prepare(
      "UPDATE signup_session SET passkeyWebauthnCredentialId = ?, passkeyCosePublicKey = ?, passkeyWebauthnAuthenticatorId = ? WHERE id = ? AND passkeyWebauthnCredentialId IS NULL",
    )
    .bind(
      passkeyWebauthnCredentialId,
      passkeyCOSEPublicKey,
      passkeyWebauthnAuthenticatorId,
      signupSessionId,
    )
    .run();
  if (result.meta.changes < 1) {
    throw new ItemNotFoundError();
  }
}

export async function completeSignupWithoutPasskeyRegistration(
  server: Server,
  signupSessionId: string,
  userPassword: string | null,
): Promise<[User, AuthSession, Uint8Array]> {
  const now = getCurrentTimeSecondPrecision();

  let userPasswordHash: Uint8Array | null = null;
  let userPasswordSalt: Uint8Array | null = null;
  if (userPassword !== null) {
    userPasswordSalt = generateHashingSalt();
    userPasswordHash = await hashUserPassword(userPassword, userPasswordSalt);
  }

  const authSessionId = generateItemId();
  const authSessionSecret = generateSessionSecret();
  const authSessionSecretHash = hashSessionSecret(authSessionSecret);

  let results: { results: Record<string, unknown>[] }[];
  try {
    results = await server.database.batch([
      server.database
        .prepare(
          `INSERT INTO user (id, emailAddress, passwordHash, passwordSalt, createdAt)
SELECT targetUserId, emailAddress, ?, ?, ? FROM signup_session
WHERE id = ?
AND emailAddressVerified = 1
AND passkeyWebauthnCredentialId IS NULL
RETURNING id, emailAddress`,
        )
        .bind(userPasswordHash, userPasswordSalt, toUnixSeconds(now), signupSessionId),
      server.database
        .prepare(
          `INSERT INTO auth_session (id, userId, secretHash, tokenLastVerifiedAt, createdAt)
SELECT ?, user.id, ?, ?, ? FROM user
INNER JOIN signup_session ON signup_session.targetUserId = user.id
WHERE signup_session.id = ?`,
        )
        .bind(
          authSessionId,
          authSessionSecretHash,
          toUnixSeconds(now),
          toUnixSeconds(now),
          signupSessionId,
        ),
      server.database
        .prepare(
          "DELETE FROM signup_session WHERE id = ? AND EXISTS (SELECT 1 FROM user WHERE user.id = signup_session.targetUserId)",
        )
        .bind(signupSessionId),
    ]);
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError();
    }
    throw new Error(`failed to complete signup: ${String(error)}`);
  }

  const row = results[0]?.results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }

  const user: User = {
    id: row.id as string,
    emailAddress: row.emailAddress as string,
    passwordHash: userPasswordHash,
    passwordSalt: userPasswordSalt,
    createdAt: now,
  };
  const authSession: AuthSession = {
    id: authSessionId,
    userId: user.id,
    secretHash: authSessionSecretHash,
    tokenLastVerifiedAt: now,
    createdAt: now,
  };

  return [user, authSession, authSessionSecret];
}

export async function completeSignupWithPasskeyRegistration(
  server: Server,
  signupSessionId: string,
  passkeyName: string,
): Promise<[User, Passkey, AuthSession, Uint8Array]> {
  const now = getCurrentTimeSecondPrecision();

  const passkeyId = generateItemId();

  const authSessionId = generateItemId();
  const authSessionSecret = generateSessionSecret();
  const authSessionSecretHash = hashSessionSecret(authSessionSecret);

  let results: { results: Record<string, unknown>[] }[];
  try {
    results = await server.database.batch([
      server.database
        .prepare(
          `INSERT INTO user (id, emailAddress, createdAt)
SELECT targetUserId, emailAddress, ? FROM signup_session
WHERE id = ?
AND emailAddressVerified = 1
AND passkeyWebauthnCredentialId IS NOT NULL
RETURNING id, emailAddress`,
        )
        .bind(toUnixSeconds(now), signupSessionId),
      server.database
        .prepare(
          `INSERT INTO passkey (id, userId, webauthnCredentialId, cosePublicKey, webauthnAuthenticatorId, name, createdAt)
SELECT ?, user.id, signup_session.passkeyWebauthnCredentialId, signup_session.passkeyCosePublicKey, signup_session.passkeyWebauthnAuthenticatorId, ?, ? FROM signup_session
INNER JOIN user ON user.id = signup_session.targetUserId
WHERE signup_session.id = ?
RETURNING webauthnCredentialId, cosePublicKey, webauthnAuthenticatorId, name`,
        )
        .bind(passkeyId, passkeyName, toUnixSeconds(now), signupSessionId),
      server.database
        .prepare(
          `INSERT INTO auth_session (id, userId, secretHash, tokenLastVerifiedAt, createdAt)
SELECT ?, user.id, ?, ?, ? FROM user
INNER JOIN signup_session ON signup_session.targetUserId = user.id
WHERE signup_session.id = ?`,
        )
        .bind(
          authSessionId,
          authSessionSecretHash,
          toUnixSeconds(now),
          toUnixSeconds(now),
          signupSessionId,
        ),
      server.database
        .prepare(
          "DELETE FROM signup_session WHERE id = ? AND EXISTS (SELECT 1 FROM user WHERE user.id = signup_session.targetUserId)",
        )
        .bind(signupSessionId),
    ]);
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError();
    }
    throw new Error(`failed to complete signup with passkey registration: ${String(error)}`);
  }

  const userRow = results[0]?.results[0];
  const passkeyRow = results[1]?.results[0];
  if (userRow === undefined || passkeyRow === undefined) {
    throw new ItemNotFoundError();
  }

  const user: User = {
    id: userRow.id as string,
    emailAddress: userRow.emailAddress as string,
    passwordHash: null,
    passwordSalt: null,
    createdAt: now,
  };
  const passkey: Passkey = {
    id: passkeyId,
    userId: user.id,
    webauthnCredentialId: toBytes(passkeyRow.webauthnCredentialId),
    cosePublicKey: toBytes(passkeyRow.cosePublicKey),
    webauthnAuthenticatorId: toBytes(passkeyRow.webauthnAuthenticatorId),
    name: passkeyRow.name as string,
    createdAt: now,
  };
  const authSession: AuthSession = {
    id: authSessionId,
    userId: user.id,
    secretHash: authSessionSecretHash,
    tokenLastVerifiedAt: now,
    createdAt: now,
  };

  return [user, passkey, authSession, authSessionSecret];
}

export async function deleteSignupSession(server: Server, signupSessionId: string): Promise<void> {
  const result = await server.database
    .prepare("DELETE FROM signup_session WHERE id = ?")
    .bind(signupSessionId)
    .run();
  if (result.meta.changes < 1) {
    throw new ItemNotFoundError();
  }
}
