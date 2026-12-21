import type { AuthSession } from "./auth_session";
import { isConstraintError, toBytes } from "./database";
import { ItemConflictError, ItemNotFoundError } from "./errors";
import { generateItemId } from "./random";
import type { Server } from "./server";
import { generateSessionSecret, hashSessionSecret } from "./session";
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time";
import { generateChallenge } from "./webauthn";

export interface PasskeySigninAttempt {
  id: string;
  challenge: Uint8Array;
  createdAt: Date;
}

export async function createPasskeySigninAttempt(server: Server): Promise<PasskeySigninAttempt> {
  const now = getCurrentTimeSecondPrecision();

  const passkeySigninAttempt: PasskeySigninAttempt = {
    id: generateItemId(),
    challenge: generateChallenge(),
    createdAt: now,
  };

  try {
    await server.database
      .prepare("INSERT INTO passkey_signin_attempt (id, challenge, createdAt) VALUES (?, ?, ?)")
      .bind(
        passkeySigninAttempt.id,
        passkeySigninAttempt.challenge,
        toUnixSeconds(passkeySigninAttempt.createdAt),
      )
      .run();
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError();
    }
    throw new Error(`failed to insert into passkey_signin_attempt table: ${String(error)}`);
  }

  return passkeySigninAttempt;
}

export async function getPasskeySigninAttempt(
  server: Server,
  passkeySigninAttemptId: string,
): Promise<PasskeySigninAttempt> {
  const { results } = await server.database
    .prepare("SELECT challenge, createdAt FROM passkey_signin_attempt WHERE id = ?")
    .bind(passkeySigninAttemptId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  const passkeySigninAttempt: PasskeySigninAttempt = {
    id: passkeySigninAttemptId,
    challenge: toBytes(row.challenge),
    createdAt: fromUnixSeconds(row.createdAt as number),
  };

  if (Date.now() - passkeySigninAttempt.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError();
  }

  return passkeySigninAttempt;
}

export async function deletePasskeySigninAttempt(
  server: Server,
  passkeySigninAttemptId: string,
): Promise<void> {
  const result = await server.database
    .prepare("DELETE FROM passkey_signin_attempt WHERE id = ?")
    .bind(passkeySigninAttemptId)
    .run();
  if (result.meta.changes < 1) {
    throw new ItemNotFoundError();
  }
}

export async function completePasskeySignin(
  server: Server,
  passkeySigninAttemptId: string,
  userId: string,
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
SELECT ?, ?, ?, ?, ? FROM passkey_signin_attempt WHERE id = ?
RETURNING id`,
        )
        .bind(
          authSessionId,
          userId,
          authSessionSecretHash,
          toUnixSeconds(now),
          toUnixSeconds(now),
          passkeySigninAttemptId,
        ),
      server.database
        .prepare("DELETE FROM passkey_signin_attempt WHERE id = ?")
        .bind(passkeySigninAttemptId),
    ]);
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError();
    }
    throw new Error(`failed to complete passkey signin: ${String(error)}`);
  }

  if (results[0]?.results[0] === undefined) {
    throw new ItemNotFoundError();
  }

  const authSession: AuthSession = {
    id: authSessionId,
    userId,
    secretHash: authSessionSecretHash,
    tokenLastVerifiedAt: now,
    createdAt: now,
  };

  return [authSession, authSessionSecret];
}
