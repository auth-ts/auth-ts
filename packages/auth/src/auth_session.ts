import { constantTimeCompare } from "./crypto";
import { ItemNotFoundError } from "./errors";
import type { Server } from "./server";
import {
  createSessionToken,
  generateSessionSecret,
  getCookie,
  hashSessionSecret,
  parseSessionToken,
  createBlankSessionTokenCookie,
} from "./session";
import { generateItemId } from "./random";

export interface AuthSession {
  id: string;
  userId: string;
  secretHash: Uint8Array;
  createdAt: Date;
}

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
    createdAt: now,
  };

  await server.database.execute(
    "INSERT INTO auth_session (id, userId, secretHash, createdAt) VALUES (?, ?, ?, ?)",
    [
      authSession.id,
      authSession.userId,
      authSession.secretHash,
      Math.floor(authSession.createdAt.getTime() / 1000),
    ],
  );

  return { authSession, authSessionToken: token };
}

export async function getAuthSession(server: Server, authSessionId: string): Promise<AuthSession> {
  const row = await server.database.queryOne(
    "SELECT userId, secretHash, createdAt FROM auth_session WHERE id = ?",
    [authSessionId],
  );
  if (row === null) {
    throw new ItemNotFoundError();
  }
  return {
    id: authSessionId,
    userId: row.string(0),
    secretHash: row.bytes(1),
    createdAt: new Date(row.number(2) * 1000),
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

  const secretValid = constantTimeCompare(
    hashSessionSecret(authSessionSecret),
    authSession.secretHash,
  );
  if (!secretValid) {
    throw new InvalidAuthSessionTokenError();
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

export function createBlankAuthSessionTokenCookie(server: Server): string {
  return createBlankSessionTokenCookie(authSessionTokenCookieName, server.https());
}

export async function deleteAuthSession(server: Server, authSessionId: string): Promise<void> {
  const result = await server.database.query("DELETE FROM auth_session WHERE id = ? RETURNING id", [
    authSessionId,
  ]);
  if (result.count() < 1) {
    throw new ItemNotFoundError();
  }
}

export async function deleteUserAuthSessions(server: Server, userId: string): Promise<void> {
  await server.database.execute("DELETE FROM auth_session WHERE userId = ?", [userId]);
}
