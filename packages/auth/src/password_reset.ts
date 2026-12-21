import type { AuthSession } from "./auth_session";
import { constantTimeCompare } from "./crypto";
import { isConstraintError, toBytes } from "./database";
import { generateEmailCode } from "./email_code";
import { ItemConflictError, ItemNotFoundError } from "./errors";
import { generateHashingSalt, hashWithSalt } from "./hashing";
import { generateItemId } from "./random";
import type { Server } from "./server";
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session";
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time";
import { hashUserPassword } from "./user";

export interface PasswordResetSession {
  id: string;
  userId: string;
  secretHash: Uint8Array;
  emailCodeHash: Uint8Array;
  emailCodeSalt: Uint8Array;
  userIdentityVerified: boolean;
  createdAt: Date;
}

export function comparePasswordResetSessionSecretAgainstHash(
  passwordResetSession: PasswordResetSession,
  secret: Uint8Array,
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), passwordResetSession.secretHash);
}

export function hashPasswordResetEmailCode(
  emailCode: string,
  salt: Uint8Array,
): Promise<Uint8Array> {
  return hashWithSalt(emailCode, salt);
}

export async function createPasswordResetFromUserEmailAddress(
  server: Server,
  userEmailAddress: string,
): Promise<[PasswordResetSession, Uint8Array, string]> {
  const now = getCurrentTimeSecondPrecision();

  const id = generateItemId();
  const secret = generateSessionSecret();
  const secretHash = hashSessionSecret(secret);

  const emailCode = generateEmailCode();
  const emailCodeSalt = generateHashingSalt();
  const emailCodeHash = await hashPasswordResetEmailCode(emailCode, emailCodeSalt);

  let results: Record<string, unknown>[];
  try {
    ({ results } = await server.database
      .prepare(
        `INSERT INTO password_reset_session (id, userId, secretHash, emailCodeHash, emailCodeSalt, createdAt)
SELECT ?, user.id, ?, ?, ?, ? FROM user
WHERE user.emailAddress = ?
RETURNING userId`,
      )
      .bind(id, secretHash, emailCodeHash, emailCodeSalt, toUnixSeconds(now), userEmailAddress)
      .all());
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError();
    }
    throw new Error(`failed to insert into password_reset_session table: ${String(error)}`);
  }
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }

  const passwordResetSession: PasswordResetSession = {
    id,
    userId: row.userId as string,
    secretHash,
    emailCodeHash,
    emailCodeSalt,
    userIdentityVerified: false,
    createdAt: now,
  };

  return [passwordResetSession, secret, emailCode];
}

export async function getPasswordReset(
  server: Server,
  passwordResetSessionId: string,
): Promise<PasswordResetSession> {
  const { results } = await server.database
    .prepare(
      "SELECT userId, secretHash, emailCodeHash, emailCodeSalt, userIdentityVerified, createdAt FROM password_reset_session WHERE id = ?",
    )
    .bind(passwordResetSessionId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  const passwordResetSession: PasswordResetSession = {
    id: passwordResetSessionId,
    userId: row.userId as string,
    secretHash: toBytes(row.secretHash),
    emailCodeHash: toBytes(row.emailCodeHash),
    emailCodeSalt: toBytes(row.emailCodeSalt),
    userIdentityVerified: row.userIdentityVerified === 1,
    createdAt: fromUnixSeconds(row.createdAt as number),
  };

  if (Date.now() - passwordResetSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError();
  }

  return passwordResetSession;
}

export async function getPasswordResetUserEmailAddress(
  server: Server,
  passwordResetSessionId: string,
): Promise<string> {
  const { results } = await server.database
    .prepare(
      "SELECT user.emailAddress FROM password_reset_session INNER JOIN user ON password_reset_session.userId = user.id WHERE password_reset_session.id = ?",
    )
    .bind(passwordResetSessionId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  return row.emailAddress as string;
}

export class InvalidPasswordResetTokenError extends Error {
  constructor() {
    super("invalid password reset session token");
  }
}

export async function validatePasswordResetToken(
  server: Server,
  passwordResetSessionToken: string,
): Promise<PasswordResetSession> {
  let passwordResetSessionId: string;
  let passwordResetSessionSecret: Uint8Array;
  try {
    [passwordResetSessionId, passwordResetSessionSecret] =
      parseSessionToken(passwordResetSessionToken);
  } catch {
    throw new InvalidPasswordResetTokenError();
  }

  let passwordResetSession: PasswordResetSession;
  try {
    passwordResetSession = await getPasswordReset(server, passwordResetSessionId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPasswordResetTokenError();
    }
    throw new Error(`failed to get password reset session: ${String(error)}`);
  }

  if (
    !comparePasswordResetSessionSecretAgainstHash(passwordResetSession, passwordResetSessionSecret)
  ) {
    throw new InvalidPasswordResetTokenError();
  }

  return passwordResetSession;
}

export const passwordResetSessionTokenCookieName = "password_reset_session_token";

export async function validateRequestPasswordResetToken(
  server: Server,
  request: Request,
): Promise<[PasswordResetSession, string]> {
  const passwordResetSessionToken = getCookie(request, passwordResetSessionTokenCookieName);
  if (passwordResetSessionToken === null) {
    throw new InvalidPasswordResetTokenError();
  }
  const passwordResetSession = await validatePasswordResetToken(server, passwordResetSessionToken);
  return [passwordResetSession, passwordResetSessionToken];
}

export async function setPasswordResetSessionAsUserIdentityVerified(
  server: Server,
  passwordResetSessionId: string,
): Promise<void> {
  await server.database
    .prepare(
      "UPDATE password_reset_session SET userIdentityVerified = 1 WHERE id = ? AND userIdentityVerified = 0",
    )
    .bind(passwordResetSessionId)
    .run();
}

export async function completePasswordReset(
  server: Server,
  passwordResetSessionId: string,
  newUserPassword: string,
): Promise<[AuthSession, Uint8Array]> {
  const now = getCurrentTimeSecondPrecision();

  const newUserPasswordSalt = generateHashingSalt();
  const newUserPasswordHash = await hashUserPassword(newUserPassword, newUserPasswordSalt);

  const authSessionId = generateItemId();
  const authSessionSecret = generateSessionSecret();
  const authSessionSecretHash = hashSessionSecret(authSessionSecret);

  let results: { results: Record<string, unknown>[] }[];
  try {
    results = await server.database.batch([
      server.database
        .prepare(
          `UPDATE user SET passwordHash = ?, passwordSalt = ? FROM password_reset_session
WHERE user.id = password_reset_session.userId
AND password_reset_session.id = ?
AND password_reset_session.userIdentityVerified = 1
RETURNING id`,
        )
        .bind(newUserPasswordHash, newUserPasswordSalt, passwordResetSessionId),
      server.database
        .prepare(
          `INSERT INTO auth_session (id, userId, secretHash, tokenLastVerifiedAt, createdAt)
SELECT ?, userId, ?, ?, ? FROM password_reset_session
WHERE id = ?
AND userIdentityVerified = 1`,
        )
        .bind(
          authSessionId,
          authSessionSecretHash,
          toUnixSeconds(now),
          toUnixSeconds(now),
          passwordResetSessionId,
        ),
    ]);
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError();
    }
    throw new Error(`failed to complete password reset: ${String(error)}`);
  }

  const row = results[0]?.results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }

  const authSession: AuthSession = {
    id: authSessionId,
    userId: row.id as string,
    secretHash: authSessionSecretHash,
    tokenLastVerifiedAt: now,
    createdAt: now,
  };

  return [authSession, authSessionSecret];
}

export async function deletePasswordResetSession(
  server: Server,
  passwordResetSessionId: string,
): Promise<void> {
  const result = await server.database
    .prepare("DELETE FROM password_reset_session WHERE id = ?")
    .bind(passwordResetSessionId)
    .run();
  if (result.meta.changes < 1) {
    throw new ItemNotFoundError();
  }
}
