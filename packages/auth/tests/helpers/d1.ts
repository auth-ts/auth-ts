import { convertV4MiniflareOptions, Miniflare } from "miniflare"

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
