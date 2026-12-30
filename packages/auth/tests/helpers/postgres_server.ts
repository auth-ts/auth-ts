import { drizzle } from "drizzle-orm/postgres-js"
import postgres from "postgres"
import { drizzleAdapter } from "../../src/adapters/drizzle"
import { sqlAdapter, type SQLDriver } from "../../src/adapters/sql"
import type { DatabaseAdapter } from "../../src/database_adapter"
import {
  createSchemaSQL,
  createTestDatabase,
  getDatabaseOptions,
  type SchemaConfig,
  type TestDatabase
} from "./databases"

/**
 * A Postgres server where the user can create databases, such as postgresql://postgres@localhost/postgres.
 * The other tests use PGlite, which has one connection, so nothing there can wait for something else.
 */
export const postgresURL: string | undefined = process.env.AUTH_POSTGRES_URL

export interface PostgresServerDatabase extends TestDatabase {
  /** An adapter with a connection of its own. */
  connect(): DatabaseAdapter
  /** Keeps a transaction open while `run` uses other connections, and then saves it. */
  whileWriting(statement: string, run: () => Promise<void>): Promise<void>
  /** Resolves when this many connections wait for a lock. */
  waitForBlocked(count?: number): Promise<void>
}

const maxWait = 5000

function createPreparedDriver(client: postgres.Sql): SQLDriver {
  const run = async (
    client: postgres.Sql | postgres.TransactionSql,
    statement: string,
    params: unknown[]
  ) => [
    ...(await client
      .unsafe(statement, params as postgres.ParameterOrJSON<never>[], { prepare: true })
      .values())
  ]

  return {
    query: (statement, params) => run(client, statement, params),
    transaction: async (statements) =>
      (await client.begin("ISOLATION LEVEL REPEATABLE READ", async (transaction) => {
        const results: unknown[][][] = []

        for (const { statement, params } of statements) {
          results.push(await run(transaction, statement, params))
        }

        return results
      })) as unknown[][][]
  }
}

/**
 * Makes a new database on the server, and removes it again. With `usesPrepared`, each connection keeps
 * its prepared statements, and `connect` gives one of them.
 */
export async function createPostgresServerDatabase(
  config: SchemaConfig,
  usesPrepared = false
): Promise<PostgresServerDatabase> {
  const name = `auth_ts_test_${crypto.randomUUID().replaceAll("-", "")}`
  const admin = postgres(postgresURL!, { max: 1 })
  await admin.unsafe(`CREATE DATABASE ${name}`)
  const clients: postgres.Sql[] = []

  function open(max: number): postgres.Sql {
    // Waiting for a lock fails before the test times out, so that whileWriting can end its transaction.
    const connection = { lock_timeout: maxWait }
    const client = postgres(postgresURL!, { database: name, max, connection, onnotice: () => {} })
    clients.push(client)
    return client
  }

  const client = open(5)
  await client.unsafe(createSchemaSQL(config, "postgresql"))
  const options = getDatabaseOptions(config)

  const createAdapter = (client: postgres.Sql) =>
    usesPrepared
      ? sqlAdapter(createPreparedDriver(client), { ...options, dialect: "postgresql" })
      : drizzleAdapter(drizzle({ client }), options)

  return {
    ...createTestDatabase(
      "postgresql",
      config,
      createAdapter(client),
      async (statement) => [...(await client.unsafe(statement))],
      async () => {
        await Promise.all(clients.map((client) => client.end()))
        await admin.unsafe(`DROP DATABASE ${name}`)
        await admin.end()
      }
    ),
    connect: () => createAdapter(open(1)),
    async whileWriting(statement, run) {
      await open(1).begin(async (transaction) => {
        await transaction.unsafe(statement)
        await run()
      })
    },
    async waitForBlocked(count = 1) {
      const deadline = Date.now() + maxWait

      for (;;) {
        const [row] = await admin`
          SELECT count(*)::int AS count FROM pg_stat_activity
          WHERE datname = ${name} AND wait_event_type = 'Lock'`

        if (row!.count >= count) {
          return
        }

        if (Date.now() > deadline) {
          throw new Error(`${row!.count} connections wait for a lock, instead of ${count}`)
        }

        await new Promise((resolve) => setTimeout(resolve, 5))
      }
    }
  }
}
