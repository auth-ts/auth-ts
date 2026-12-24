import { MongoClient } from "mongodb"
import { MongoMemoryReplSet } from "mongodb-memory-server-core"
import { indexes, push } from "../../../../examples/tanstack-start-mongodb/scripts/push"
import {
  MongoDatabase,
  runSteps
} from "../../../../examples/tanstack-start-mongodb/src/lib/mongodb"
import type { DatabaseAdapter } from "../../src/index"
import { createDocumentTestDatabase, type TestDatabase } from "./databases"

export interface MongoServer {
  client: MongoClient
  clear(): Promise<void>
  stop(): Promise<void>
}

// The first run downloads MongoDB.
export const startMongoTimeout: number = 5 * 60 * 1000

// A real server in a temporary folder. Only a replica set has transactions.
export async function startMongo(): Promise<MongoServer> {
  const server = await MongoMemoryReplSet.create({
    // Lets a test make commands fail.
    replSet: { storageEngine: "wiredTiger", args: ["--setParameter", "enableTestCommands=1"] }
  })

  const client = new MongoClient(server.getUri("test"))
  await push(client.db())

  return {
    client,
    async clear() {
      for (const name of Object.keys(indexes)) {
        await client.db().collection(name).deleteMany()
      }
    },
    async stop() {
      await client.close()
      await server.stop()
    }
  }
}

export function createMongoAdapter(client: MongoClient): DatabaseAdapter {
  return new MongoDatabase((steps) => runSteps(client, steps))
}

// Every test uses the same database, because creating the indexes takes longer than most tests.
export async function createMongoDatabase({ client, clear }: MongoServer): Promise<TestDatabase> {
  await clear()
  return createDocumentTestDatabase(createMongoAdapter(client), async () => {})
}
