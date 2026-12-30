import { MongoClient } from "mongodb"
import { MongoMemoryReplSet } from "mongodb-memory-server-core"
import {
  createCollections,
  mongodbAdapter,
  type MongoDBAdapterOptions
} from "../../src/adapters/mongodb"
import { toCamelCase } from "../../src/database_names"
import type { DatabaseAdapter } from "../../src/adapters"
import type { IdOption } from "../../src/ids"
import { tables } from "../../src/schema"
import { createDocumentTestDatabase, defaultTextId, type TestDatabase } from "./databases"

export interface MongoServer {
  uri: string
  client: MongoClient
  clear(): Promise<void>
  stop(): Promise<void>
}

// The first run downloads MongoDB.
export const startMongoTimeout: number = 5 * 60 * 1000

// A real server in a temporary folder. Only a replica set has transactions.
export async function startMongo(members = 1): Promise<MongoServer> {
  const server = await MongoMemoryReplSet.create({
    replSet: {
      count: members,
      storageEngine: "wiredTiger",
      // Lets a test make commands fail.
      args: ["--setParameter", "enableTestCommands=1"]
    }
  })

  // Some tests make the driver wait for its next health check, which is 10 seconds by default.
  const uri = `${server.getUri("test")}&heartbeatFrequencyMS=500`
  const client = new MongoClient(uri)

  async function stop(): Promise<void> {
    try {
      await client.close()
    } finally {
      await server.stop()
    }
  }

  try {
    await createCollections(client)
  } catch (error) {
    await stop()
    throw error
  }

  return {
    uri,
    client,
    stop,
    async clear() {
      for (const { name } of tables) {
        await client.db().collection(toCamelCase(name)).deleteMany()
      }
    }
  }
}

export function createMongoAdapter(client: MongoClient, id?: IdOption): DatabaseAdapter {
  return mongodbAdapter(client, { id: id as MongoDBAdapterOptions["id"] })
}

// Every test uses the same database, because creating the indexes takes longer than most tests.
export async function createMongoDatabase(
  { client, clear }: MongoServer,
  id: IdOption | undefined = defaultTextId
): Promise<TestDatabase> {
  await clear()

  if (id !== undefined) {
    await createCollections(client, { id: id as MongoDBAdapterOptions["id"] })
  }

  return createDocumentTestDatabase(createMongoAdapter(client, id), async () => {})
}
