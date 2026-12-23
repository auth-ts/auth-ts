import { openAsBlob } from "node:fs"
import { PGlite, types } from "@electric-sql/pglite"
import { inject } from "vitest"

const unused: PGlite[] = []

// Starting Postgres takes longer than most tests, so the tests of a file reuse it.
// Closing it only empties the public schema, so tests can't use others.
export async function openPostgres(): Promise<{ client: PGlite; close: () => Promise<void> }> {
  const client =
    unused.pop() ??
    // Real drivers return bigint columns as strings.
    new PGlite({
      loadDataDir: await openAsBlob(inject("emptyPostgresFile")),
      parsers: { [types.INT8]: (value) => value }
    })

  let closed = false

  // Using it after closing it would change the database of another test.
  function checkOpen(): void {
    if (closed) {
      throw new Error("Postgres is closed")
    }
  }

  return {
    client: new Proxy(client, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target)

        if (typeof value !== "function") {
          return value
        }

        return (...parameters: unknown[]): unknown => {
          checkOpen()
          return value.apply(target, parameters)
        }
      }
    }),
    async close() {
      checkOpen()
      closed = true
      await client.exec("ROLLBACK")
      await client.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public")
      await client.exec("DISCARD ALL")
      unused.push(client)
    }
  }
}
