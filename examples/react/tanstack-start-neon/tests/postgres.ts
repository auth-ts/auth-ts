import { readFileSync } from "node:fs"
import { join } from "node:path"
import { PGlite } from "@electric-sql/pglite"
import {
  generateDrizzleJson,
  generateMigration
} from "drizzle-kit/api-postgres"
import { drizzle } from "drizzle-orm/pglite"
import * as schema from "../src/db/schema"

const client = new PGlite()
await client.exec(`
  create role authenticated;
  create schema auth;
  grant usage on schema auth to authenticated;
  create function auth.user_id() returns text as $$
    select nullif(current_setting('test.userId', true), '')
  $$ language sql;
  create function auth.uid() returns uuid as $$
    select cast(auth.user_id() as uuid)
  $$ language sql;
`)

for (const statement of await generateMigration(
  await generateDrizzleJson({}),
  await generateDrizzleJson(schema as Record<string, unknown>)
)) {
  await client.exec(statement)
}
for (const file of ["privileges.sql", "triggers.sql"]) {
  await client.exec(
    readFileSync(join(import.meta.dirname, "../src/db", file), "utf8")
  )
}

// drizzle(client) would start a second database
export const db = Object.assign(drizzle({ client }), {
  // neon-http's batch: one transaction
  async batch(queries: PromiseLike<unknown>[]) {
    await client.exec("begin")
    try {
      const results = []
      for (const query of queries) results.push(await query)
      await client.exec("commit")

      return results
    } catch (error) {
      await client.exec("rollback")
      throw error
    }
  }
})
