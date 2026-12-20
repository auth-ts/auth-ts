import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { Miniflare } from "miniflare"

const shared = globalThis as { testDatabase?: Promise<D1Database> }

async function migrate() {
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: "test",
          compatibilityDate: "2026-08-21",
          manifest: {
            mainModule: "index.js",
            modules: {
              "index.js": {
                type: "esm",
                contents: "export default { fetch: () => new Response() }"
              }
            }
          },
          env: { DB: { type: "d1", id: crypto.randomUUID() } }
        }
      }
    ]
  })
  const database = await miniflare.getD1Database("DB")
  const migrations = join(import.meta.dirname, "../drizzle")
  for (const migration of readdirSync(migrations).sort()) {
    const sql = readFileSync(
      join(migrations, migration, "migration.sql"),
      "utf8"
    )
    for (const statement of sql.split("--> statement-breakpoint")) {
      await database.prepare(statement).run()
    }
  }

  return database as unknown as D1Database
}

// One workerd per file; browsers start empty
shared.testDatabase ??= migrate()
const DB = await shared.testDatabase
await DB.batch(
  [
    "todos",
    "verifications",
    "passkeys",
    "identities",
    "sessions",
    "rateLimits",
    "users"
  ].map((table) => DB.prepare(`delete from "${table}"`))
)

export const env = { DB }
// Awaits what the worker would defer.
export const waitUntil = <T>(promise: Promise<T>) => promise
