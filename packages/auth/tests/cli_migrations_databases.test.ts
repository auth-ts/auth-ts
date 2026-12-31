import { openAsBlob } from "node:fs"
import { rm } from "node:fs/promises"
import { DatabaseSync } from "node:sqlite"
import { PGlite } from "@electric-sql/pglite"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest"
import type { Dialect } from "../src/database_names"
import {
  authTables,
  createDirectory,
  directory,
  read,
  run,
  withoutPasskeys,
  withPasskeys,
  write
} from "./helpers/cli_migrations"
import { runD1Batch } from "./helpers/d1"
import { runDrizzleKit } from "./helpers/migrations"

interface MigratedDatabase {
  run(statements: string): Promise<unknown>
  query(statement: string): Promise<Record<string, unknown>[]>
  close(): Promise<void>
}

const sqliteTables =
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name"

const databases: {
  name: string
  dialect: Dialect
  tables: string
  create: () => Promise<MigratedDatabase>
}[] = [
  {
    name: "SQLite",
    dialect: "sqlite",
    tables: sqliteTables,
    async create() {
      const client = new DatabaseSync(":memory:")

      return {
        run: async (statements) => client.exec(`BEGIN;\n${statements}\n;COMMIT;`),
        query: async (statement) =>
          client
            .prepare(statement)
            .all()
            .map((row) => ({ ...row })),
        close: async () => client.close()
      }
    }
  },
  {
    name: "Postgres",
    dialect: "postgresql",
    tables:
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1",
    async create() {
      const client = new PGlite({ loadDataDir: await openAsBlob(inject("emptyPostgresFile")) })

      return {
        run: (statements) => client.transaction((transaction) => transaction.exec(statements)),
        query: async (statement) => (await client.query<Record<string, unknown>>(statement)).rows,
        close: () => client.close()
      }
    }
  },
  {
    name: "D1",
    dialect: "sqlite",
    tables: sqliteTables,
    async create() {
      const miniflare = new Miniflare(
        convertV4MiniflareOptions({
          cf: false,
          compatibilityDate: "2026-11-01",
          host: "127.0.0.1",
          port: 0,
          modules: true,
          script: "export default { fetch: () => new Response() }",
          d1Databases: ["DB"]
        })
      )

      const d1 = await miniflare.getD1Database("DB")

      return {
        run: (statements) =>
          runD1Batch(d1, statements.replaceAll("--> statement-breakpoint", "").split(";")),
        query: async (statement) =>
          (await d1.prepare(statement).all<Record<string, unknown>>()).results,
        close: () => miniflare.dispose()
      }
    }
  }
]

function getRows(dialect: Dialect): string {
  const [blob, time] = dialect === "sqlite" ? ["X'01'", "1"] : ["'\\x01'", "TO_TIMESTAMP(1)"]

  return `INSERT INTO "user" (id, email_address, created_at, updated_at) VALUES ('ada', 'ada@example.com', ${time}, ${time}), ('bob', 'bob@example.com', ${time}, ${time});
INSERT INTO passkey (id, user_id, webauthn_credential_id, webauthn_authenticator_id, cose_public_key, backup_eligible, sign_count, name, created_at) VALUES ('key', 'ada', ${blob}, ${blob}, ${blob}, FALSE, 0, 'Laptop', ${time});
CREATE TABLE notes (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE, body TEXT NOT NULL);
CREATE TABLE device_notes (id TEXT PRIMARY KEY, passkey_id TEXT NOT NULL REFERENCES passkey(id) ON DELETE CASCADE, body TEXT NOT NULL);
INSERT INTO notes VALUES ('note1', 'ada', 'one'), ('note2', 'bob', 'two');
INSERT INTO device_notes VALUES ('device1', 'key', 'mine')`
}

// The tables have to be there too, so a dropped one can't pass for an empty one.
async function readEverything(
  database: MigratedDatabase,
  tables: string
): Promise<Record<string, Record<string, unknown>[]>> {
  const names = (await database.query(tables)).map(({ name }) => String(name))

  return Object.fromEntries(
    await Promise.all(
      names.map(
        async (name) => [name, await database.query(`SELECT * FROM "${name}" ORDER BY 1`)] as const
      )
    )
  )
}

const allRows = {
  user: [{ id: "ada" }, { id: "bob" }],
  passkey: [{ id: "key", user_id: "ada", name: "Laptop" }],
  notes: [{ id: "note1" }, { id: "note2" }],
  device_notes: [{ id: "device1", passkey_id: "key", body: "mine" }]
}

// What the CLI and drizzle-kit do as an app removes its passkeys.
interface Migrations {
  schema: string
  created: string
  refused: { result: Result; schema: string }
  disabled: { result: Result; schema: string; migration: string }
  removed: { result: Result; migration: string }
}

type Result = Awaited<ReturnType<typeof run>>

// As long as a test has. Hooks only have 10 seconds by default.
const hookTimeout = 20_000

describe.each(["sqlite", "postgresql"] as const)("with %s", (dialect) => {
  const migrations = {} as Migrations
  let app: string

  // These seven processes take most of the time, so databases with the same dialect share them. The
  // first ones take the longest, because nothing is cached yet, so they have their own time limit.
  beforeAll(async () => {
    app = await createDirectory()
    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).code).toBe(0)
    migrations.schema = await read("auth-schema.ts")
    migrations.created = await runDrizzleKit(directory, dialect, "auth")
  }, hookTimeout)

  beforeAll(async () => {
    await write("auth.ts", withoutPasskeys(dialect))
    migrations.refused = { result: await run(), schema: await read("auth-schema.ts") }

    await write("auth.ts", withPasskeys("{ enabled: false }", dialect))

    migrations.disabled = {
      result: await run(),
      schema: await read("auth-schema.ts"),
      migration: await runDrizzleKit(directory, dialect, "nothing")
    }

    await write("auth.ts", withoutPasskeys(dialect))

    migrations.removed = {
      result: await run("--allow-removal"),
      migration: await runDrizzleKit(directory, dialect, "removal")
    }
  }, hookTimeout)

  afterAll(() => rm(app, { recursive: true }))

  test.each(databases.filter((database) => database.dialect === dialect))(
    "removing passkeys only deletes them and what refers to them when asked on $name",
    async ({ tables, create }) => {
      const { schema, created, refused, disabled, removed } = migrations
      const database = await create()

      try {
        await database.run(created)
        await database.run(getRows(dialect))
        const before = await readEverything(database, tables)

        expect(Object.keys(before)).toEqual(
          [...authTables, "device_notes", "notes", "passkey"].toSorted()
        )

        expect(before).toMatchObject(allRows)
        expect(refused.result.code).toBe(1)

        expect(refused.result.output).toContain("To keep it, add passkey back, with enabled: false")

        expect(refused.schema).toBe(schema)

        // What the error says changes nothing.
        expect(disabled.result).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
        expect(disabled.schema).toBe(schema)
        expect(disabled.migration).toBe("")
        expect(await readEverything(database, tables)).toEqual(before)

        expect(removed.result).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
        expect(removed.migration).toMatch(/DROP TABLE .passkey./)

        if (dialect === "postgresql") {
          await expect(database.run(removed.migration)).rejects.toThrow(
            "other objects depend on it"
          )

          expect(await readEverything(database, tables)).toEqual(before)

          await database.run(
            "ALTER TABLE device_notes DROP CONSTRAINT device_notes_passkey_id_fkey"
          )
        }

        await database.run(removed.migration)
        const after = await readEverything(database, tables)
        expect(Object.keys(after)).toEqual([...authTables, "device_notes", "notes"].toSorted())
        expect(after.notes).toEqual(before.notes)
        // SQLite deletes the rows of a table before it drops it.
        expect(after.device_notes).toEqual(dialect === "sqlite" ? [] : before.device_notes)
        expect(after.user).toEqual(before.user)
      } finally {
        await database.close()
      }
    }
  )
})
