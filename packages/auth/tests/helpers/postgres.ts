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

  // Using it after closing it would change the database of another test.
  const { proxy, revoke } = Proxy.revocable(client, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target)
      return typeof value === "function" ? value.bind(target) : value
    }
  })

  return {
    client: proxy,
    async close() {
      const exec = proxy.exec.bind(client)
      revoke()
      await exec("ROLLBACK")
      await exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public")
      await exec("DISCARD ALL")
      unused.push(client)
    }
  }
}
