import type { Row } from "@pilcrowjs/db-query";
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

function mapPasskey(row: Row): Passkey {
  return {
    id: row.string(0),
    userId: row.string(1),
    webauthnCredentialId: row.bytes(2),
    cosePublicKey: row.bytes(3),
    webauthnAuthenticatorId: row.bytes(4),
    name: row.string(5),
    createdAt: fromUnixSeconds(row.number(6)),
  };
}

const passkeyColumns =
  "id, userId, webauthnCredentialId, cosePublicKey, webauthnAuthenticatorId, name, createdAt";

export async function getPasskey(server: Server, passkeyId: string): Promise<Passkey> {
  const row = await server.database.queryOne(`SELECT ${passkeyColumns} FROM passkey WHERE id = ?`, [
    passkeyId,
  ]);
  if (row === null) {
    throw new ItemNotFoundError();
  }
  return mapPasskey(row);
}

export async function getPasskeyByWebauthnCredentialId(
  server: Server,
  webauthnCredentialId: Uint8Array,
): Promise<Passkey> {
  const row = await server.database.queryOne(
    `SELECT ${passkeyColumns} FROM passkey WHERE webauthnCredentialId = ?`,
    [webauthnCredentialId],
  );
  if (row === null) {
    throw new ItemNotFoundError();
  }
  return mapPasskey(row);
}

export async function getUserPasskeys(server: Server, userId: string): Promise<Passkey[]> {
  const rows = await server.database.query(
    `SELECT ${passkeyColumns} FROM passkey WHERE userId = ?`,
    [userId],
  );
  const passkeys: Passkey[] = [];
  for (const row of rows) {
    passkeys.push(mapPasskey(row));
  }
  return passkeys;
}

export async function getUserPasskeyWebauthnCredentialIds(
  server: Server,
  userId: string,
): Promise<Uint8Array[]> {
  const rows = await server.database.query(
    "SELECT webauthnCredentialId FROM passkey WHERE userId = ?",
    [userId],
  );
  const webauthnCredentialIds: Uint8Array[] = [];
  for (const row of rows) {
    webauthnCredentialIds.push(row.bytes(0));
  }
  return webauthnCredentialIds;
}

export async function checkPasskeyWebauthnCredentialIdAvailability(
  server: Server,
  webauthnCredentialId: Uint8Array,
): Promise<boolean> {
  const row = await server.database.queryOneOrThrow(
    "SELECT count(*) FROM passkey WHERE webauthnCredentialId = ?",
    [webauthnCredentialId],
  );
  return row.number(0) < 1;
}

export async function getUserPasskeyCount(server: Server, userId: string): Promise<number> {
  const row = await server.database.queryOneOrThrow(
    "SELECT count(*) FROM passkey WHERE userId = ?",
    [userId],
  );
  return row.number(0);
}
