import { constantTimeCompare } from "./crypto";
import { isConstraintError } from "./database";
import { ItemNotFoundError } from "./errors";
import type { IdentityVerificationSession } from "./identity_verification";
import { identityVerificationSessionVerifyingActionPasskeyDeletion } from "./identity_verification";
import { generateItemId } from "./random";
import type { Server } from "./server";
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session";
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time";
import { generateChallenge } from "./webauthn";

export interface PasskeyDeletionSession {
  id: string;
  authSessionId: string;
  secretHash: Uint8Array;
  passkeyId: string;
  identityVerified: boolean;
  createdAt: Date;
}

export function comparePasskeyDeletionSessionSecretAgainstHash(
  passkeyDeletionSession: PasskeyDeletionSession,
  secret: Uint8Array,
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), passkeyDeletionSession.secretHash);
}

export async function createPasskeyDeletionSession(
  server: Server,
  authSessionId: string,
  passkeyId: string,
): Promise<[PasskeyDeletionSession, Uint8Array, IdentityVerificationSession, Uint8Array]> {
  const now = getCurrentTimeSecondPrecision();

  const passkeyDeletionSessionSecret = generateSessionSecret();
  const passkeyDeletionSession: PasskeyDeletionSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(passkeyDeletionSessionSecret),
    passkeyId,
    identityVerified: false,
    createdAt: now,
  };

  const identityVerificationSessionSecret = generateSessionSecret();
  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionPasskeyDeletion,
    verifyingActionId: passkeyDeletionSession.id,
    passkeyVerificationChallenge: generateChallenge(),
    emailCodeHash: null,
    emailCodeSalt: null,
    createdAt: now,
  };

  try {
    await server.database.transaction([
      {
        statement:
          "INSERT INTO passkey_deletion_session (id, authSessionId, secretHash, passkeyId, createdAt) VALUES (?, ?, ?, ?, ?)",
        params: [
          passkeyDeletionSession.id,
          passkeyDeletionSession.authSessionId,
          passkeyDeletionSession.secretHash,
          passkeyDeletionSession.passkeyId,
          toUnixSeconds(passkeyDeletionSession.createdAt),
        ],
      },
      {
        statement:
          "INSERT INTO identity_verification_session (id, authSessionId, secretHash, verifyingAction, verifyingActionId, passkeyVerificationChallenge, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
        params: [
          identityVerificationSession.id,
          identityVerificationSession.authSessionId,
          identityVerificationSession.secretHash,
          identityVerificationSession.verifyingAction,
          identityVerificationSession.verifyingActionId,
          identityVerificationSession.passkeyVerificationChallenge,
          toUnixSeconds(identityVerificationSession.createdAt),
        ],
      },
    ]);
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError();
    }
    throw new Error(`failed to create passkey deletion session: ${String(error)}`);
  }

  return [
    passkeyDeletionSession,
    passkeyDeletionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret,
  ];
}

export async function getPasskeyDeletionSession(
  server: Server,
  passkeyDeletionSessionId: string,
): Promise<PasskeyDeletionSession> {
  const row = await server.database.queryOne(
    "SELECT authSessionId, secretHash, passkeyId, identityVerified, createdAt FROM passkey_deletion_session WHERE id = ?",
    [passkeyDeletionSessionId],
  );
  if (row === null) {
    throw new ItemNotFoundError();
  }
  const passkeyDeletionSession: PasskeyDeletionSession = {
    id: passkeyDeletionSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    passkeyId: row.string(2),
    identityVerified: Boolean(row.number(3)),
    createdAt: fromUnixSeconds(row.number(4)),
  };

  if (Date.now() - passkeyDeletionSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError();
  }

  return passkeyDeletionSession;
}

export class InvalidPasskeyDeletionSessionTokenError extends Error {
  constructor() {
    super("invalid passkey deletion session token");
  }
}

export async function validatePasskeyDeletionSessionToken(
  server: Server,
  passkeyDeletionSessionToken: string,
): Promise<PasskeyDeletionSession> {
  let passkeyDeletionSessionId: string;
  let passkeyDeletionSessionSecret: Uint8Array;
  try {
    [passkeyDeletionSessionId, passkeyDeletionSessionSecret] = parseSessionToken(
      passkeyDeletionSessionToken,
    );
  } catch {
    throw new InvalidPasskeyDeletionSessionTokenError();
  }

  let passkeyDeletionSession: PasskeyDeletionSession;
  try {
    passkeyDeletionSession = await getPasskeyDeletionSession(server, passkeyDeletionSessionId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidPasskeyDeletionSessionTokenError();
    }
    throw new Error(`failed to get passkey deletion session: ${String(error)}`);
  }

  if (
    !comparePasskeyDeletionSessionSecretAgainstHash(
      passkeyDeletionSession,
      passkeyDeletionSessionSecret,
    )
  ) {
    throw new InvalidPasskeyDeletionSessionTokenError();
  }

  return passkeyDeletionSession;
}

export const passkeyDeletionSessionTokenCookieName = "passkey_deletion_session_token";

export async function validateRequestPasskeyDeletionSessionToken(
  server: Server,
  request: Request,
): Promise<[PasskeyDeletionSession, string]> {
  const passkeyDeletionSessionToken = getCookie(request, passkeyDeletionSessionTokenCookieName);
  if (passkeyDeletionSessionToken === null) {
    throw new InvalidPasskeyDeletionSessionTokenError();
  }
  const passkeyDeletionSession = await validatePasskeyDeletionSessionToken(
    server,
    passkeyDeletionSessionToken,
  );
  return [passkeyDeletionSession, passkeyDeletionSessionToken];
}

export async function completePasskeyDeletion(
  server: Server,
  passkeyDeletionSessionId: string,
): Promise<string> {
  const results = await server.database.transaction([
    {
      statement:
        "DELETE FROM passkey WHERE id = (SELECT passkeyId FROM passkey_deletion_session WHERE id = ?) RETURNING name",
      params: [passkeyDeletionSessionId],
    },
    {
      statement: "DELETE FROM passkey_deletion_session WHERE id = ?",
      params: [passkeyDeletionSessionId],
    },
  ]);
  const [row] = results[0] ?? [];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  return row.string(0);
}

export async function deletePasskeyDeletionSession(
  server: Server,
  passkeyDeletionSessionId: string,
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement:
        "DELETE FROM identity_verification_session WHERE verifyingAction = 'passkey_deletion' AND verifyingActionId = ? AND EXISTS (SELECT 1 FROM passkey_deletion_session WHERE id = ?)",
      params: [passkeyDeletionSessionId, passkeyDeletionSessionId],
    },
    {
      statement: "DELETE FROM passkey_deletion_session WHERE id = ? RETURNING id",
      params: [passkeyDeletionSessionId],
    },
  ]);
  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError();
  }
}
