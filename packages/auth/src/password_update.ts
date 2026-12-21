import { constantTimeCompare } from "./crypto";
import { isConstraintError, toBytes } from "./database";
import { ItemConflictError, ItemNotFoundError } from "./errors";
import { generateHashingSalt } from "./hashing";
import { generateItemId } from "./random";
import type { Server } from "./server";
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session";
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time";
import { hashUserPassword } from "./user";

export interface PasswordUpdateSession {
  id: string;
  authSessionId: string;
  secretHash: Uint8Array;
  userIdentityVerified: boolean;
  createdAt: Date;
}

export function comparePasswordUpdateSessionSecretAgainstHash(
  passwordUpdateSession: PasswordUpdateSession,
  secret: Uint8Array,
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), passwordUpdateSession.secretHash);
}

export async function createPasswordUpdateSession(
  server: Server,
  authSessionId: string,
): Promise<[PasswordUpdateSession, Uint8Array]> {
  const now = getCurrentTimeSecondPrecision();

  const id = generateItemId();
  const secret = generateSessionSecret();
  const secretHash = hashSessionSecret(secret);

  const passwordUpdateSession: PasswordUpdateSession = {
    id,
    authSessionId,
    secretHash,
    userIdentityVerified: false,
    createdAt: now,
  };

  try {
    await server.database
      .prepare(
        "INSERT INTO password_update_session (id, authSessionId, secretHash, createdAt) VALUES (?, ?, ?, ?)",
      )
      .bind(
        passwordUpdateSession.id,
        passwordUpdateSession.authSessionId,
        passwordUpdateSession.secretHash,
        toUnixSeconds(passwordUpdateSession.createdAt),
      )
      .run();
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError();
    }
    throw new Error(`failed to insert into password_update_session table: ${String(error)}`);
  }

  return [passwordUpdateSession, secret];
}

export async function getPasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string,
): Promise<PasswordUpdateSession> {
  const { results } = await server.database
    .prepare(
      "SELECT authSessionId, secretHash, userIdentityVerified, createdAt FROM password_update_session WHERE id = ?",
    )
    .bind(passwordUpdateSessionId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  const passwordUpdateSession: PasswordUpdateSession = {
    id: passwordUpdateSessionId,
    authSessionId: row.authSessionId as string,
    secretHash: toBytes(row.secretHash),
    userIdentityVerified: row.userIdentityVerified === 1,
    createdAt: fromUnixSeconds(row.createdAt as number),
  };

  if (Date.now() - passwordUpdateSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError();
  }

  return passwordUpdateSession;
}

export class InvalidPasswordUpdateSessionTokenError extends Error {
  constructor() {
    super("invalid password update session token");
  }
}

export async function validatePasswordUpdateSessionToken(
  server: Server,
  passwordUpdateSessionToken: string,
): Promise<PasswordUpdateSession> {
  let passwordUpdateSessionId: string;
  let passwordUpdateSessionSecret: Uint8Array;
  try {
    [passwordUpdateSessionId, passwordUpdateSessionSecret] = parseSessionToken(
      passwordUpdateSessionToken,
    );
  } catch {
    throw new InvalidPasswordUpdateSessionTokenError();
  }

  let passwordUpdateSession: PasswordUpdateSession;
  try {
    passwordUpdateSession = await getPasswordUpdateSession(server, passwordUpdateSessionId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPasswordUpdateSessionTokenError();
    }
    throw new Error(`failed to get password update session: ${String(error)}`);
  }

  if (
    !comparePasswordUpdateSessionSecretAgainstHash(
      passwordUpdateSession,
      passwordUpdateSessionSecret,
    )
  ) {
    throw new InvalidPasswordUpdateSessionTokenError();
  }

  return passwordUpdateSession;
}

export const passwordUpdateSessionTokenCookieName = "password_update_session_token";

export async function validateRequestPasswordUpdateSessionToken(
  server: Server,
  request: Request,
): Promise<[PasswordUpdateSession, string]> {
  const passwordUpdateSessionToken = getCookie(request, passwordUpdateSessionTokenCookieName);
  if (passwordUpdateSessionToken === null) {
    throw new InvalidPasswordUpdateSessionTokenError();
  }
  const passwordUpdateSession = await validatePasswordUpdateSessionToken(
    server,
    passwordUpdateSessionToken,
  );
  return [passwordUpdateSession, passwordUpdateSessionToken];
}

export async function setPasswordUpdateSessionAsUserIdentityVerified(
  server: Server,
  passwordUpdateSessionId: string,
): Promise<void> {
  await server.database
    .prepare(
      "UPDATE password_update_session SET userIdentityVerified = 1 WHERE id = ? AND userIdentityVerified = 0",
    )
    .bind(passwordUpdateSessionId)
    .run();
}

export async function completePasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string,
  newUserPassword: string,
): Promise<void> {
  const newUserPasswordSalt = generateHashingSalt();
  const newUserPasswordHash = await hashUserPassword(newUserPassword, newUserPasswordSalt);

  let results: { results: Record<string, unknown>[] }[];
  try {
    results = await server.database.batch([
      server.database
        .prepare(
          `UPDATE user SET passwordHash = ?, passwordSalt = ?
FROM auth_session
JOIN password_update_session ON password_update_session.authSessionId = auth_session.id
WHERE user.id = auth_session.userId
AND password_update_session.id = ?
AND password_update_session.userIdentityVerified = 1
RETURNING id`,
        )
        .bind(newUserPasswordHash, newUserPasswordSalt, passwordUpdateSessionId),
      server.database
        .prepare("DELETE FROM password_update_session WHERE id = ? AND userIdentityVerified = 1")
        .bind(passwordUpdateSessionId),
    ]);
  } catch (error) {
    throw new Error(`failed to complete password update: ${String(error)}`);
  }

  if (results[0]?.results[0] === undefined) {
    throw new ItemNotFoundError();
  }
}

export async function deletePasswordUpdateSession(
  server: Server,
  passwordUpdateSessionId: string,
): Promise<void> {
  const result = await server.database
    .prepare("DELETE FROM password_update_session WHERE id = ?")
    .bind(passwordUpdateSessionId)
    .run();
  if (result.meta.changes < 1) {
    throw new ItemNotFoundError();
  }
}
