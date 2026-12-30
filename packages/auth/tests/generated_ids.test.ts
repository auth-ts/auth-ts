import { afterAll, beforeAll, describe } from "vitest"
import { type IdOption } from "../src/ids"
import { createText, testIds } from "./helpers/id_tests"
import { createD1Database } from "./helpers/d1"
import {
  createDrizzleD1Database,
  createDrizzleNodeSQLiteDatabase,
  createDrizzlePostgresDatabase,
  createDrizzleSQLiteProxyDatabase,
  createDrizzleStablePostgresDatabase,
  createDrizzleStableSQLiteProxyDatabase,
  createSQLiteDatabase,
  type SchemaConfig,
  type TestDatabase
} from "./helpers/databases"
import { createDocumentDatabase } from "./helpers/document_database"
import {
  createMongoDatabase,
  type MongoServer,
  startMongo,
  startMongoTimeout
} from "./helpers/mongo_database"
import {
  createSurrealDatabase,
  hasSurreal,
  startSurreal,
  type SurrealServer
} from "./helpers/surreal_database"

const everything: SchemaConfig = {
  authMethods: { password: true, passkey: true, signinCode: true, oauth: true },
  passkeyOnly: true,
  twoFactor: true,
  twoFactorTOTP: true,
  emailAddress: true,
  phoneNumber: true,
  username: true,
  ipCountry: true,
  rateLimitsInDatabase: true
}

let mongo: MongoServer | null = null
let surreal: SurrealServer | null = null

beforeAll(async () => {
  mongo = await startMongo()
  surreal = hasSurreal ? await startSurreal() : null
}, startMongoTimeout)

afterAll(async () => {
  await mongo?.stop()
  surreal?.process.kill()
})

const sqlDatabases = {
  SQLite: createSQLiteDatabase,
  "Cloudflare D1": createD1Database,
  "Drizzle 1.0 on node:sqlite": createDrizzleNodeSQLiteDatabase,
  "Drizzle 1.0 on the SQLite proxy": createDrizzleSQLiteProxyDatabase,
  "Drizzle 0.45 on the SQLite proxy": createDrizzleStableSQLiteProxyDatabase,
  "Drizzle on Cloudflare D1": createDrizzleD1Database,
  "Drizzle 1.0 on Postgres": createDrizzlePostgresDatabase,
  "Drizzle 0.45 on Postgres": createDrizzleStablePostgresDatabase
}

type Open = (id: IdOption) => Promise<TestDatabase>

const openers: Record<string, Open> = {
  ...Object.fromEntries(
    Object.entries(sqlDatabases).map(([name, open]) => [
      name,
      (id: IdOption) => open({ ...everything, id })
    ])
  ),
  "documents in memory": (id) => createDocumentDatabase({ id }),
  MongoDB: (id) => createMongoDatabase(mongo!, id),
  ...(hasSurreal && { SurrealDB: (id: IdOption) => createSurrealDatabase(surreal!, id) })
}

const cases = Object.entries(openers).flatMap(([name, open]) => {
  // The other databases have nothing that counts up, or that makes UUIDs.
  const generated: ("integer" | "uuid")[] = /Postgres/.test(name)
    ? ["integer", "uuid"]
    : /Mongo|Surreal/.test(name)
      ? []
      : ["integer"]

  return [
    ...generated.map((ids) => ({ name, open, ids, id: ids as IdOption })),
    { name, open, ids: "text" as const, id: createText as IdOption }
  ]
})

describe.each(cases)("$name, IDs: $ids", ({ open, ids, id }) => {
  testIds(open, ids, id)
})
