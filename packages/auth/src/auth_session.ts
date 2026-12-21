import { constantTimeCompare } from "./crypto";
import { toBytes } from "./database";
import { ItemNotFoundError } from "./errors";
import { verifyAccessToken } from "./jwt";
import type { Server } from "./server";
import {
  createSessionToken,
  generateSessionSecret,
  getCookie,
  hashSessionSecret,
  parseSessionToken,
  serializeCookie,
} from "./session";
import { generateItemId } from "./random";

export interface AuthSession {
  id: string;
  userId: string;
  secretHash: Uint8Array;
  tokenLastVerifiedAt: Date;
  createdAt: Date;
}

export const authSessionExpiresInSeconds: number = 60 * 60 * 24 * 10;

export const authSessionTokenCookieName = "auth_session_token";

export interface AuthSessionAndAuthSessionToken {
  authSession: AuthSession;
  authSessionToken: string;
}

export async function createAuthSession(
  server: Server,
  userId: string,
): Promise<AuthSessionAndAuthSessionToken> {
  const now = new Date();

  const id = generateItemId();
  const secret = generateSessionSecret();
  const secretHash = hashSessionSecret(secret);
  const token = createSessionToken(id, secret);

  const authSession: AuthSession = {
    id,
    userId,
    secretHash,
    tokenLastVerifiedAt: now,
    createdAt: now,
  };

  await server.database
    .prepare(
      "INSERT INTO auth_session (id, userId, secretHash, tokenLastVerifiedAt, createdAt) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(
      authSession.id,
      authSession.userId,
      authSession.secretHash,
      Math.floor(authSession.tokenLastVerifiedAt.getTime() / 1000),
      Math.floor(authSession.createdAt.getTime() / 1000),
    )
    .run();

  return { authSession, authSessionToken: token };
}

export async function getAuthSession(server: Server, authSessionId: string): Promise<AuthSession> {
  const { results } = await server.database
    .prepare(
      "SELECT userId, secretHash, tokenLastVerifiedAt, createdAt FROM auth_session WHERE id = ?",
    )
    .bind(authSessionId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  return {
    id: authSessionId,
    userId: row.userId as string,
    secretHash: toBytes(row.secretHash),
    tokenLastVerifiedAt: new Date((row.tokenLastVerifiedAt as number) * 1000),
    createdAt: new Date((row.createdAt as number) * 1000),
  };
}

export class InvalidAuthSessionTokenError extends Error {
  constructor() {
    super("invalid auth session token");
  }
}

export async function validateAuthSessionToken(
  server: Server,
  authSessionToken: string,
): Promise<AuthSession> {
  const now = new Date();

  let authSessionId: string;
  let authSessionSecret: Uint8Array;
  try {
    [authSessionId, authSessionSecret] = parseSessionToken(authSessionToken);
  } catch {
    throw new InvalidAuthSessionTokenError();
  }

  let authSession: AuthSession;
  try {
    authSession = await getAuthSession(server, authSessionId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidAuthSessionTokenError();
    }
    throw new Error(`failed to get auth session: ${String(error)}`);
  }

  if (
    now.getTime() - authSession.tokenLastVerifiedAt.getTime() >=
    authSessionExpiresInSeconds * 1000
  ) {
    throw new InvalidAuthSessionTokenError();
  }

  const secretValid = constantTimeCompare(
    hashSessionSecret(authSessionSecret),
    authSession.secretHash,
  );
  if (!secretValid) {
    throw new InvalidAuthSessionTokenError();
  }

  if (now.getTime() - authSession.tokenLastVerifiedAt.getTime() >= 60 * 60 * 1000) {
    authSession.tokenLastVerifiedAt = now;
    await server.database
      .prepare("UPDATE auth_session SET tokenLastVerifiedAt = ? WHERE id = ?")
      .bind(Math.floor(now.getTime() / 1000), authSession.id)
      .run();
  }

  return authSession;
}

export async function validateRequestAuthSessionToken(
  server: Server,
  request: Request,
): Promise<[AuthSession, string]> {
  const authSessionToken = getCookie(request, authSessionTokenCookieName);
  if (authSessionToken === null) {
    throw new InvalidAuthSessionTokenError();
  }
  const authSession = await validateAuthSessionToken(server, authSessionToken);
  return [authSession, authSessionToken];
}

export async function validateAuthSessionAccessToken(
  server: Server,
  accessToken: string,
): Promise<AuthSession> {
  const claims = await verifyAccessToken(server, accessToken);
  if (claims === null) {
    throw new InvalidAuthSessionTokenError();
  }

  let authSession: AuthSession;
  try {
    authSession = await getAuthSession(server, claims.sid);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidAuthSessionTokenError();
    }
    throw new Error(`failed to get auth session: ${String(error)}`);
  }
  if (authSession.userId !== claims.sub) {
    throw new InvalidAuthSessionTokenError();
  }
  if (
    Date.now() - authSession.tokenLastVerifiedAt.getTime() >=
    authSessionExpiresInSeconds * 1000
  ) {
    throw new InvalidAuthSessionTokenError();
  }
  return authSession;
}

export function createAuthSessionTokenCookie(server: Server, authSessionToken: string): string {
  return serializeCookie(authSessionTokenCookieName, authSessionToken, {
    maxAge: authSessionExpiresInSeconds,
    secure: server.https(),
    httpOnly: true,
  });
}

export function createBlankAuthSessionTokenCookie(server: Server): string {
  return serializeCookie(authSessionTokenCookieName, "", {
    maxAge: 0,
    secure: server.https(),
    httpOnly: true,
  });
}

export async function deleteAuthSession(server: Server, authSessionId: string): Promise<void> {
  const result = await server.database
    .prepare("DELETE FROM auth_session WHERE id = ?")
    .bind(authSessionId)
    .run();
  if (result.meta.changes < 1) {
    throw new ItemNotFoundError();
  }
}

export async function deleteUserAuthSessions(server: Server, userId: string): Promise<void> {
  await server.database.prepare("DELETE FROM auth_session WHERE userId = ?").bind(userId).run();
}
