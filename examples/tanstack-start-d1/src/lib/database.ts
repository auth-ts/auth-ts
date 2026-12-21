import type { DatabaseAdapter } from "@auth-ts/auth";
import schema from "@auth-ts/auth/schema.sql?raw";
import { env } from "cloudflare:workers";

let schemaApplied: Promise<unknown> | null = null;

function applySchema(): Promise<unknown> {
  schemaApplied ??= env.DB.batch(
    schema
      .split(";")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "")
      .map((statement) => env.DB.prepare(statement)),
  ).catch((error: unknown) => {
    schemaApplied = null;
    throw error;
  });
  return schemaApplied;
}

function toValue(value: unknown): unknown {
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (Array.isArray(value)) {
    return Uint8Array.from(value as number[]);
  }
  return value;
}

export const database: DatabaseAdapter = {
  async query(statement, params) {
    await applySchema();
    const rows = await env.DB.prepare(statement)
      .bind(...params)
      .raw();
    return rows.map((row) => row.map(toValue));
  },
  async execute(statement, params) {
    await applySchema();
    return await env.DB.prepare(statement)
      .bind(...params)
      .run();
  },
  async transaction(statements) {
    await applySchema();
    const results = await env.DB.batch(
      statements.map(({ statement, params }) => env.DB.prepare(statement).bind(...params)),
    );
    return results.map((result) =>
      (result.results as Record<string, unknown>[]).map((row) => Object.values(row).map(toValue)),
    );
  },
};
