import { drizzle } from "drizzle-orm/d1"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { drizzleAdapter } from "../../src/adapters/drizzle"
import {
  createSchemaSQL,
  createTestDatabase,
  type CreateTestDatabase,
  getDatabaseOptions
} from "./databases"

export type D1Database = Awaited<ReturnType<Miniflare["getD1Database"]>>

export interface D1 {
  databases: D1Database[]
  close: () => Promise<void>
}

// Empty databases on a local Cloudflare D1.
export async function openD1(count: number): Promise<D1> {
  const names = Array.from({ length: count }, (_, index) => `DB${index}`)

  const miniflare = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      compatibilityDate: "2026-11-01",
      host: "127.0.0.1",
      port: 0,
      modules: true,
      script: "export default { fetch: () => new Response() }",
      d1Databases: names
    })
  )

  return {
    databases: await Promise.all(names.map((name) => miniflare.getD1Database(name))),
    close: () => miniflare.dispose()
  }
}

// Runs the statements in one transaction. Miniflare drops a prepared statement when it's garbage
// collected here, even if a batch that uses it is still on its way, so this uses them afterwards too.
export async function runD1Batch(d1: D1Database, statements: string[]): Promise<void> {
  const prepared = statements
    .filter((statement) => statement.trim() !== "")
    .map((statement) => d1.prepare(statement))

  const results = await d1.batch(prepared)

  if (results.length !== prepared.length) {
    throw new Error("a statement has no result")
  }
}

type Statement = ReturnType<D1Database["prepare"]>

// Keeps every statement as long as the client, for the same reason as in `runD1Batch`.
export function keepStatements(d1: D1Database): {
  prepare(statement: string): Pick<Statement, "bind">
  batch: D1Database["batch"]
} {
  const kept: unknown[] = []

  return {
    prepare: (statement: string) => ({
      bind(...params: unknown[]) {
        const prepared = d1.prepare(statement)
        const bound = prepared.bind(...params)
        kept.push(prepared, bound)
        return bound
      }
    }),
    batch: (statements) => d1.batch(statements)
  }
}

export const createD1Database: CreateTestDatabase = async (config) => {
  const { databases, close } = await openD1(1)
  const d1 = databases[0]!
  await runD1Batch(d1, createSchemaSQL(config, "sqlite").split(";\n"))
  const client = keepStatements(d1)

  return createTestDatabase(
    "sqlite",
    config,
    drizzleAdapter(drizzle(client as unknown as D1Database), getDatabaseOptions(config)),
    async (statement) =>
      (await client.prepare(statement).bind().all()).results as Record<string, unknown>[],
    close
  )
}
