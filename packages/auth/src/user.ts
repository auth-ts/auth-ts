import { sha1 } from "./crypto";
import { encodeHexLowerCase } from "@oslojs/encoding";
import type { Row } from "@pilcrowjs/db-query";
import { ItemNotFoundError } from "./errors";
import { hashWithSalt } from "./hashing";
import { fromUnixSeconds } from "./time";
import type { Server } from "./server";

export interface User {
  id: string;
  emailAddress: string;
  passwordHash: Uint8Array | null;
  passwordSalt: Uint8Array | null;
  createdAt: Date;
}

export function hashUserPassword(
  server: Server,
  password: string,
  salt: Uint8Array,
): Promise<Uint8Array> {
  return hashWithSalt(server, password, salt);
}

export async function verifyUserPasswordStrength(password: string): Promise<boolean> {
  const passwordHash = encodeHexLowerCase(sha1(new TextEncoder().encode(password)));
  const hashPrefix = passwordHash.slice(0, 5);
  const url = `https://api.pwnedpasswords.com/range/${hashPrefix}`;
  let response: Response;
  try {
    response = await fetch(url);
  } catch (error) {
    throw new Error(`failed to send post request to ${url}: ${String(error)}`);
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`received status code ${response.status} from ${url}`);
  }
  const text = await response.text();
  for (const line of text.split("\n")) {
    const hashSuffix = line.slice(0, 35).toLowerCase();
    if (passwordHash === hashPrefix + hashSuffix) {
      return false;
    }
  }
  return true;
}

export function verifyUserPasswordPattern(password: string): boolean {
  if (password.length < 10 || password.length > 100) {
    return false;
  }
  for (const char of password) {
    if (char < " " || char > "~") {
      return false;
    }
  }
  if (password[0] === " " || password[password.length - 1] === " ") {
    return false;
  }
  return true;
}

export async function checkUserEmailAddressAvailability(
  server: Server,
  emailAddress: string,
): Promise<boolean> {
  const row = await server.database.queryOne("SELECT id FROM user WHERE emailAddress = ?", [
    emailAddress,
  ]);
  return row === null;
}

function mapUser(row: Row): User {
  return {
    id: row.string(0),
    emailAddress: row.string(1),
    passwordHash: row.bytesNullable(2),
    passwordSalt: row.bytesNullable(3),
    createdAt: fromUnixSeconds(row.number(4)),
  };
}

export async function getUser(server: Server, userId: string): Promise<User> {
  const row = await server.database.queryOne(
    "SELECT id, emailAddress, passwordHash, passwordSalt, createdAt FROM user WHERE id = ?",
    [userId],
  );
  if (row === null) {
    throw new ItemNotFoundError();
  }
  return mapUser(row);
}

export async function getUserByEmailAddress(server: Server, emailAddress: string): Promise<User> {
  const row = await server.database.queryOne(
    "SELECT id, emailAddress, passwordHash, passwordSalt, createdAt FROM user WHERE emailAddress = ?",
    [emailAddress],
  );
  if (row === null) {
    throw new ItemNotFoundError();
  }
  return mapUser(row);
}
