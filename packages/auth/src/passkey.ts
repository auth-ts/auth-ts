import { toBytes } from "./database";
import { ItemNotFoundError } from "./errors";
import type { Server } from "./server";
import { fromUnixSeconds } from "./time";

export interface Passkey {
  id: string;
  userId: string;
  webauthnCredentialId: Uint8Array;
  cosePublicKey: Uint8Array;
  webauthnAuthenticatorId: Uint8Array;
  name: string;
  createdAt: Date;
}

export function verifyPasskeyNamePattern(passkeyName: string): boolean {
  if (passkeyName.length < 1 || passkeyName.length > 50) {
    return false;
  }
  for (const char of passkeyName) {
    if (char < " " || char > "~") {
      return false;
    }
    if (char === '"') {
      return false;
    }
  }
  if (passkeyName[0] === " " || passkeyName[passkeyName.length - 1] === " ") {
    return false;
  }
  return true;
}

function mapPasskey(row: Record<string, unknown>): Passkey {
  return {
    id: row.id as string,
    userId: row.userId as string,
    webauthnCredentialId: toBytes(row.webauthnCredentialId),
    cosePublicKey: toBytes(row.cosePublicKey),
    webauthnAuthenticatorId: toBytes(row.webauthnAuthenticatorId),
    name: row.name as string,
    createdAt: fromUnixSeconds(row.createdAt as number),
  };
}

const passkeyColumns =
  "id, userId, webauthnCredentialId, cosePublicKey, webauthnAuthenticatorId, name, createdAt";

export async function getPasskey(server: Server, passkeyId: string): Promise<Passkey> {
  const { results } = await server.database
    .prepare(`SELECT ${passkeyColumns} FROM passkey WHERE id = ?`)
    .bind(passkeyId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  return mapPasskey(row);
}

export async function getPasskeyByWebauthnCredentialId(
  server: Server,
  webauthnCredentialId: Uint8Array,
): Promise<Passkey> {
  const { results } = await server.database
    .prepare(`SELECT ${passkeyColumns} FROM passkey WHERE webauthnCredentialId = ?`)
    .bind(webauthnCredentialId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  return mapPasskey(row);
}

export async function getUserPasskeys(server: Server, userId: string): Promise<Passkey[]> {
  const { results } = await server.database
    .prepare(`SELECT ${passkeyColumns} FROM passkey WHERE userId = ?`)
    .bind(userId)
    .all();
  return results.map(mapPasskey);
}

export async function getUserPasskeyWebauthnCredentialIds(
  server: Server,
  userId: string,
): Promise<Uint8Array[]> {
  const { results } = await server.database
    .prepare("SELECT webauthnCredentialId FROM passkey WHERE userId = ?")
    .bind(userId)
    .all();
  return results.map((row) => toBytes(row.webauthnCredentialId));
}

export async function checkPasskeyWebauthnCredentialIdAvailability(
  server: Server,
  webauthnCredentialId: Uint8Array,
): Promise<boolean> {
  const { results } = await server.database
    .prepare("SELECT count(*) AS count FROM passkey WHERE webauthnCredentialId = ?")
    .bind(webauthnCredentialId)
    .all();
  return (results[0]?.count as number) < 1;
}

export async function getUserPasskeyCount(server: Server, userId: string): Promise<number> {
  const { results } = await server.database
    .prepare("SELECT count(*) AS count FROM passkey WHERE userId = ?")
    .bind(userId)
    .all();
  return results[0]?.count as number;
}
