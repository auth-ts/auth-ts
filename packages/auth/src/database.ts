import { schemaSQLScript } from "./schema";

export interface Database {
  prepare(query: string): DatabaseStatement;
  batch<T = Record<string, unknown>>(statements: DatabaseStatement[]): Promise<{ results: T[] }[]>;
}

export interface DatabaseStatement {
  bind(...values: unknown[]): DatabaseStatement;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

export function isConstraintError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /UNIQUE constraint failed|FOREIGN KEY constraint failed/.test(error.message)
  );
}

export function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) {
    return value;
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (Array.isArray(value)) {
    return Uint8Array.from(value as number[]);
  }
  throw new Error("value is not binary data");
}

export function toNullableBytes(value: unknown): Uint8Array | null {
  if (value === null || value === undefined) {
    return null;
  }
  return toBytes(value);
}

export async function setUpDatabase(database: Database): Promise<void> {
  const statements = schemaSQLScript
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "")
    .map((statement) => database.prepare(statement));
  await database.batch(statements);
}

export async function cleanDatabase(database: Database): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const signupCreationThreshold = now - 60 * 60;
  const passkeySigninAttemptCreationThreshold = now - 60 * 60;

  await database.batch([
    database
      .prepare("DELETE FROM signup_session WHERE createdAt <= ?")
      .bind(signupCreationThreshold),
    database
      .prepare("DELETE FROM passkey_signin_attempt WHERE createdAt <= ?")
      .bind(passkeySigninAttemptCreationThreshold),
  ]);
}
