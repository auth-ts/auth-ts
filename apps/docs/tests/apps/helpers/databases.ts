import { randomUUID } from "node:crypto"
import { MongoMemoryReplSet } from "mongodb-memory-server-core"
import { Client } from "pg"
import { onTestFinished } from "vitest"

export const postgresURL = process.env.AUTH_POSTGRES_URL

// A skipped test would look like a passed one there.
if (process.env.CI && !postgresURL) throw new Error("Set AUTH_POSTGRES_URL")

/** An empty database on the server of `AUTH_POSTGRES_URL`. */
export async function createPostgresDatabase(): Promise<string> {
  const name = "app_" + randomUUID().replaceAll("-", "")

  async function run(statement: string): Promise<void> {
    const client = new Client({ connectionString: postgresURL })
    await client.connect()

    try {
      await client.query(statement)
    } finally {
      await client.end()
    }
  }

  await run(`CREATE DATABASE ${name}`)
  onTestFinished(() => run(`DROP DATABASE ${name} WITH (FORCE)`))
  const url = new URL(postgresURL!)
  url.pathname = name
  return url.href
}

/** A replica set of its own, as the instructions ask for. */
export async function startMongoDB(): Promise<string> {
  const server = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger" }
  })

  onTestFinished(() => server.stop().then(() => undefined))
  return server.getUri("auth")
}
