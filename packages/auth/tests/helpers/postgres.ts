import { openAsBlob } from "node:fs"
import { PGlite, types } from "@electric-sql/pglite"
import { inject } from "vitest"

const unused: PGlite[] = []

// Starting Postgres takes longer than most tests, so the tests of a file reuse it.
export async function openPostgres(): Promise<{ client: PGlite; close: () => Promise<void> }> {
  const client =
    unused.pop() ??
    // Real drivers return bigint columns as strings.
    new PGlite({
      loadDataDir: await openAsBlob(inject("emptyPostgresFile")),
      parsers: { [types.INT8]: (value) => value }
    })

  let closed = false

  return {
    client,
    async close() {
      // Two tests would get the same database.
      if (closed) {
        throw new Error("Postgres is already closed")
      }

      closed = true
      await client.exec("ROLLBACK")
      await client.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public")
      await client.exec("DISCARD ALL")
      unused.push(client)
    }
  }
}
