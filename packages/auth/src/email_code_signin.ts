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

export interface EmailCodeSigninSession {
  id: string;
  userId: string;
  secretHash: Uint8Array;
  emailCodeHash: Uint8Array;
  emailCodeSalt: Uint8Array;
  createdAt: Date;
}

export function compareEmailCodeSigninSessionSecretAgainstHash(
  emailCodeSigninSession: EmailCodeSigninSession,
  secret: Uint8Array,
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), emailCodeSigninSession.secretHash);
}

export async function createEmailCodeSigninSessionFromUserEmailAddress(
  server: Server,
  userEmailAddress: string,
): Promise<[EmailCodeSigninSession, Uint8Array, string]> {
  const now = getCurrentTimeSecondPrecision();

  const id = generateItemId();
  const secret = generateSessionSecret();
  const secretHash = hashSessionSecret(secret);

  const emailCode = generateEmailCode();
  const emailCodeSalt = generateHashingSalt();
  const emailCodeHash = await hashWithSalt(emailCode, emailCodeSalt);

  let results: Record<string, unknown>[];
  try {
    ({ results } = await server.database
      .prepare(
        `INSERT INTO email_code_signin_session (id, userId, secretHash, emailCodeHash, emailCodeSalt, createdAt)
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
    throw new Error(`failed to insert into email_code_signin_session table: ${String(error)}`);
  }
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }

  const emailCodeSigninSession: EmailCodeSigninSession = {
    id,
    userId: row.userId as string,
    secretHash,
    emailCodeHash,
    emailCodeSalt,
    createdAt: now,
  };

  return [emailCodeSigninSession, secret, emailCode];
}

export async function getEmailCodeSigninSession(
  server: Server,
  emailCodeSigninSessionId: string,
): Promise<EmailCodeSigninSession> {
  const { results } = await server.database
    .prepare(
      "SELECT userId, secretHash, emailCodeHash, emailCodeSalt, createdAt FROM email_code_signin_session WHERE id = ?",
    )
    .bind(emailCodeSigninSessionId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  const emailCodeSigninSession: EmailCodeSigninSession = {
    id: emailCodeSigninSessionId,
    userId: row.userId as string,
    secretHash: toBytes(row.secretHash),
    emailCodeHash: toBytes(row.emailCodeHash),
    emailCodeSalt: toBytes(row.emailCodeSalt),
    createdAt: fromUnixSeconds(row.createdAt as number),
  };

  if (Date.now() - emailCodeSigninSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError();
  }

  return emailCodeSigninSession;
}

export async function getEmailCodeSigninSessionUserEmailAddress(
  server: Server,
  emailCodeSigninSessionId: string,
): Promise<string> {
  const { results } = await server.database
    .prepare(
      "SELECT user.emailAddress FROM email_code_signin_session INNER JOIN user ON email_code_signin_session.userId = user.id WHERE email_code_signin_session.id = ?",
    )
    .bind(emailCodeSigninSessionId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  return row.emailAddress as string;
}

export class InvalidEmailCodeSigninSessionTokenError extends Error {
  constructor() {
    super("invalid email code signin session token");
  }
}

export async function validateEmailCodeSigninSessionToken(
  server: Server,
  emailCodeSigninSessionToken: string,
): Promise<EmailCodeSigninSession> {
  let emailCodeSigninSessionId: string;
  let emailCodeSigninSessionSecret: Uint8Array;
  try {
    [emailCodeSigninSessionId, emailCodeSigninSessionSecret] = parseSessionToken(
      emailCodeSigninSessionToken,
    );
  } catch {
    throw new InvalidEmailCodeSigninSessionTokenError();
  }

  let emailCodeSigninSession: EmailCodeSigninSession;
  try {
    emailCodeSigninSession = await getEmailCodeSigninSession(server, emailCodeSigninSessionId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidEmailCodeSigninSessionTokenError();
    }
    throw new Error(`failed to get email code signin session: ${String(error)}`);
  }

  if (
    !compareEmailCodeSigninSessionSecretAgainstHash(
      emailCodeSigninSession,
      emailCodeSigninSessionSecret,
    )
  ) {
    throw new InvalidEmailCodeSigninSessionTokenError();
  }

  return emailCodeSigninSession;
}

export const emailCodeSigninSessionTokenCookieName = "email_code_signin_session_token";

export async function validateRequestEmailCodeSigninSessionToken(
  server: Server,
  request: Request,
): Promise<[EmailCodeSigninSession, string]> {
  const emailCodeSigninSessionToken = getCookie(request, emailCodeSigninSessionTokenCookieName);
  if (emailCodeSigninSessionToken === null) {
    throw new InvalidEmailCodeSigninSessionTokenError();
  }
  const emailCodeSigninSession = await validateEmailCodeSigninSessionToken(
    server,
    emailCodeSigninSessionToken,
  );
  return [emailCodeSigninSession, emailCodeSigninSessionToken];
}

export async function completeEmailCodeSigninSession(
  server: Server,
  emailCodeSigninSessionId: string,
): Promise<[AuthSession, Uint8Array]> {
  const now = getCurrentTimeSecondPrecision();

  const authSessionId = generateItemId();
  const authSessionSecret = generateSessionSecret();
  const authSessionSecretHash = hashSessionSecret(authSessionSecret);

  let results: { results: Record<string, unknown>[] }[];
  try {
    results = await server.database.batch([
      server.database
        .prepare(
          `INSERT INTO auth_session (id, userId, secretHash, tokenLastVerifiedAt, createdAt)
SELECT ?, userId, ?, ?, ? FROM email_code_signin_session WHERE id = ?
RETURNING userId`,
        )
        .bind(
          authSessionId,
          authSessionSecretHash,
          toUnixSeconds(now),
          toUnixSeconds(now),
          emailCodeSigninSessionId,
        ),
      server.database
        .prepare("DELETE FROM email_code_signin_session WHERE id = ?")
        .bind(emailCodeSigninSessionId),
    ]);
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError();
    }
    throw new Error(`failed to complete email code signin session: ${String(error)}`);
  }

  const row = results[0]?.results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }

  const authSession: AuthSession = {
    id: authSessionId,
    userId: row.userId as string,
    secretHash: authSessionSecretHash,
    tokenLastVerifiedAt: now,
    createdAt: now,
  };

  return [authSession, authSessionSecret];
}

export async function deleteEmailCodeSigninSession(
  server: Server,
  emailCodeSigninSessionId: string,
): Promise<void> {
  const result = await server.database
    .prepare("DELETE FROM email_code_signin_session WHERE id = ?")
    .bind(emailCodeSigninSessionId)
    .run();
  if (result.meta.changes < 1) {
    throw new ItemNotFoundError();
  }
}
