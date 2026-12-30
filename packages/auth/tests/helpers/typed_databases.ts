import type { DatabaseAdapter } from "@auth-ts/auth/adapters"
import { drizzleAdapter } from "@auth-ts/auth/adapters/drizzle"
import { mongodbAdapter } from "@auth-ts/auth/adapters/mongodb"
import type { DrizzleD1Database } from "drizzle-orm/d1"
import type { MySql2Database } from "drizzle-orm/mysql2"
import type { NeonHttpDatabase } from "drizzle-orm/neon-http"
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite"
import type { PgliteDatabase } from "drizzle-orm/pglite"
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js"
import type { DrizzleD1Database as StableD1Database } from "drizzle-orm-stable/d1"
import type { MySql2Database as StableMySQLDatabase } from "drizzle-orm-stable/mysql2"
import type { NeonHttpDatabase as StableNeonDatabase } from "drizzle-orm-stable/neon-http"
import type { PostgresJsDatabase as StablePostgresDatabase } from "drizzle-orm-stable/postgres-js"
import type { MongoClient } from "mongodb"
import { createAuthClient } from "../../src/client"
import { createAuth } from "../../src/index"

// The other fixtures have to compile without these packages. These are the types that an app has.
const uuids = { type: "uuid", generate: () => crypto.randomUUID() } as const

const methods = {
  emailAddress: { sendCode: async (): Promise<void> => {} },
  signinCode: { emailAddress: true },
  passkey: true
} as const

const signin = {
  passkeySigninAttemptId: "a",
  webauthnCredentialId: "YQ==",
  webauthnAuthenticatorData: "YQ==",
  webauthnClientDataJSON: "YQ==",
  webauthnSignature: "YQ=="
}

const action = "verify_passkey_signin_webauthn_signature"

type SQLite = DrizzleD1Database | NodeSQLiteDatabase | StableD1Database

type Postgres =
  | NeonHttpDatabase
  | PgliteDatabase
  | PostgresJsDatabase
  | StableNeonDatabase
  | StablePostgresDatabase

export const onSQLite = async (db: SQLite): Promise<void> => {
  const integers = createAuth({ ...methods, database: drizzleAdapter(db, { id: "integer" }) })
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof integers>().sendAction(action, signin)

  // SQLite has no UUIDs, so auth.ts makes them.
  const text = createAuth({ ...methods, database: drizzleAdapter(db, { id: "uuid" }) })
  await createAuthClient<typeof text>().sendAction(action, signin)

  const named = createAuth({
    ...methods,
    database: drizzleAdapter(db, { plural: true, camelCase: true })
  })

  await createAuthClient<typeof named>().sendAction(action, signin)
}

export const onPostgres = async (db: Postgres): Promise<void> => {
  const random = createAuth({ ...methods, database: drizzleAdapter(db) })
  await createAuthClient<typeof random>().sendAction(action, signin)
  const native = createAuth({ ...methods, database: drizzleAdapter(db, { id: { user: "uuid" } }) })
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof native>().sendAction(action, signin)
  const own = createAuth({ ...methods, database: drizzleAdapter(db, { id: uuids }) })
  await createAuthClient<typeof own>().sendAction(action, signin)

  const sessions = createAuth({
    ...methods,
    database: drizzleAdapter(db, { id: { session: "uuid" } })
  })

  await createAuthClient<typeof sessions>().sendAction(action, signin)
}

export const onEither = async (db: SQLite | Postgres): Promise<void> => {
  const auth = createAuth({ ...methods, database: drizzleAdapter(db, { id: "uuid" }) })
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof auth>().sendAction(action, signin)
}

export const onMySQL = (db: MySql2Database, stable: StableMySQLDatabase): void => {
  // @ts-expect-error only SQLite and Postgres
  drizzleAdapter(db)
  // @ts-expect-error only SQLite and Postgres
  drizzleAdapter(stable)
}

export const onMongoDB = async (client: MongoClient): Promise<void> => {
  const random = createAuth({ ...methods, database: mongodbAdapter(client) })
  await createAuthClient<typeof random>().sendAction(action, signin)
  const text = createAuth({ ...methods, database: mongodbAdapter(client, { id: "uuid" }) })
  await createAuthClient<typeof text>().sendAction(action, signin)
  // @ts-expect-error MongoDB can't make integers
  mongodbAdapter(client, { id: "integer" })
  // @ts-expect-error MongoDB can't make integers
  mongodbAdapter(client, { id: { user: "integer" } })
}

/** Can be exported from a file of its own. */
export const adapter = (db: DrizzleD1Database): DatabaseAdapter => drizzleAdapter(db)
