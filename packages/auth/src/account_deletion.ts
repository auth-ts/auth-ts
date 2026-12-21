import { constantTimeCompare } from "./crypto";
import { isConstraintError } from "./database";
import { ItemNotFoundError } from "./errors";
import type { IdentityVerificationSession } from "./identity_verification";
import { identityVerificationSessionVerifyingActionAccountDeletion } from "./identity_verification";
import { generateItemId } from "./random";
import type { Server } from "./server";
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session";
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time";
import { generateChallenge } from "./webauthn";

export interface AccountDeletionSession {
  id: string;
  authSessionId: string;
  secretHash: Uint8Array;
  identityVerified: boolean;
  createdAt: Date;
}

export function compareAccountDeletionSessionSecretAgainstHash(
  accountDeletionSession: AccountDeletionSession,
  secret: Uint8Array,
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), accountDeletionSession.secretHash);
}

export async function createAccountDeletionSession(
  server: Server,
  authSessionId: string,
): Promise<[AccountDeletionSession, Uint8Array, IdentityVerificationSession, Uint8Array]> {
  const now = getCurrentTimeSecondPrecision();

  const accountDeletionSessionSecret = generateSessionSecret();
  const accountDeletionSession: AccountDeletionSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(accountDeletionSessionSecret),
    identityVerified: false,
    createdAt: now,
  };

  const identityVerificationSessionSecret = generateSessionSecret();
  const identityVerificationSession: IdentityVerificationSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(identityVerificationSessionSecret),
    verifyingAction: identityVerificationSessionVerifyingActionAccountDeletion,
    verifyingActionId: accountDeletionSession.id,
    passkeyVerificationChallenge: generateChallenge(),
    emailCodeHash: null,
    emailCodeSalt: null,
    createdAt: now,
  };

  try {
    await server.database.transaction([
      {
        statement:
          "INSERT INTO account_deletion_session (id, authSessionId, secretHash, createdAt) VALUES (?, ?, ?, ?)",
        params: [
          accountDeletionSession.id,
          accountDeletionSession.authSessionId,
          accountDeletionSession.secretHash,
          toUnixSeconds(accountDeletionSession.createdAt),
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
    throw new Error(`failed to create account deletion session: ${String(error)}`);
  }

  return [
    accountDeletionSession,
    accountDeletionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret,
  ];
}

export async function getAccountDeletionSession(
  server: Server,
  accountDeletionSessionId: string,
): Promise<AccountDeletionSession> {
  const row = await server.database.queryOne(
    "SELECT authSessionId, secretHash, identityVerified, createdAt FROM account_deletion_session WHERE id = ?",
    [accountDeletionSessionId],
  );
  if (row === null) {
    throw new ItemNotFoundError();
  }
  const accountDeletionSession: AccountDeletionSession = {
    id: accountDeletionSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    identityVerified: Boolean(row.number(2)),
    createdAt: fromUnixSeconds(row.number(3)),
  };

  if (Date.now() - accountDeletionSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError();
  }

  return accountDeletionSession;
}

export class InvalidAccountDeletionSessionTokenError extends Error {
  constructor() {
    super("invalid account deletion session token");
  }
}

export async function validateAccountDeletionSessionToken(
  server: Server,
  accountDeletionSessionToken: string,
): Promise<AccountDeletionSession> {
  let accountDeletionSessionId: string;
  let accountDeletionSessionSecret: Uint8Array;
  try {
    [accountDeletionSessionId, accountDeletionSessionSecret] = parseSessionToken(
      accountDeletionSessionToken,
    );
  } catch {
    throw new InvalidAccountDeletionSessionTokenError();
  }

  let accountDeletionSession: AccountDeletionSession;
  try {
    accountDeletionSession = await getAccountDeletionSession(server, accountDeletionSessionId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidAccountDeletionSessionTokenError();
    }
    throw new Error(`failed to get account deletion session: ${String(error)}`);
  }

  if (
    !compareAccountDeletionSessionSecretAgainstHash(
      accountDeletionSession,
      accountDeletionSessionSecret,
    )
  ) {
    throw new InvalidAccountDeletionSessionTokenError();
  }

  return accountDeletionSession;
}

export const accountDeletionSessionTokenCookieName = "account_deletion_session_token";

export async function validateRequestAccountDeletionSessionToken(
  server: Server,
  request: Request,
): Promise<[AccountDeletionSession, string]> {
  const accountDeletionSessionToken = getCookie(request, accountDeletionSessionTokenCookieName);
  if (accountDeletionSessionToken === null) {
    throw new InvalidAccountDeletionSessionTokenError();
  }
  const accountDeletionSession = await validateAccountDeletionSessionToken(
    server,
    accountDeletionSessionToken,
  );
  return [accountDeletionSession, accountDeletionSessionToken];
}

export async function setAccountDeletionSessionAsIdentityVerified(
  server: Server,
  accountDeletionSessionId: string,
): Promise<void> {
  const result = await server.database.query(
    "UPDATE account_deletion_session SET identityVerified = 1 WHERE id = ? AND identityVerified = 0 RETURNING id",
    [accountDeletionSessionId],
  );
  if (result.count() < 1) {
    throw new ItemNotFoundError();
  }
}

export async function completeAccountDeletion(
  server: Server,
  accountDeletionSessionId: string,
): Promise<void> {
  const result = await server.database.query(
    `DELETE FROM user WHERE id IN (
SELECT auth_session.userId FROM account_deletion_session
INNER JOIN auth_session ON account_deletion_session.authSessionId = auth_session.id
WHERE account_deletion_session.id = ?
AND account_deletion_session.identityVerified = 1
) RETURNING id`,
    [accountDeletionSessionId],
  );
  if (result.count() < 1) {
    throw new ItemNotFoundError();
  }
}

export async function deleteAccountDeletionSession(
  server: Server,
  accountDeletionSessionId: string,
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement:
        "DELETE FROM identity_verification_session WHERE verifyingAction = 'account_deletion' AND verifyingActionId = ? AND EXISTS (SELECT 1 FROM account_deletion_session WHERE id = ?)",
      params: [accountDeletionSessionId, accountDeletionSessionId],
    },
    {
      statement: "DELETE FROM account_deletion_session WHERE id = ? RETURNING id",
      params: [accountDeletionSessionId],
    },
  ]);
  if (results[1] === undefined || results[1].count() < 1) {
    throw new ItemNotFoundError();
  }
}
