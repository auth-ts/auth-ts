import { openAsBlob } from "node:fs"
import { cp, rm } from "node:fs/promises"
import { DatabaseSync } from "node:sqlite"
import { join } from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { describe, expect, inject, test } from "vitest"
import type { Dialect } from "../src/database_names"
import { foundNothing } from "./helpers/cli"
import {
  authTables,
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
  const blob = dialect === "sqlite" ? "X'01'" : "'\\x01'"

  return `INSERT INTO "user" (id, email_address, created_at, updated_at) VALUES ('ada', 'ada@example.com', 1, 1), ('bob', 'bob@example.com', 1, 1);
INSERT INTO passkey (id, user_id, webauthn_credential_id, webauthn_authenticator_id, cose_public_key, name, created_at) VALUES ('key', 'ada', ${blob}, ${blob}, ${blob}, 'Laptop', 1);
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

describe.each(databases)("on $name", ({ dialect, tables, create }) => {
  async function createWithPasskeys(): Promise<{
    database: MigratedDatabase
    before: Awaited<ReturnType<typeof readEverything>>
  }> {
    const database = await create()
    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).code).toBe(0)
    await database.run(await runDrizzleKit(directory, dialect, "auth"))
    await database.run(getRows(dialect))
    const before = await readEverything(database, tables)

    expect(Object.keys(before)).toEqual(
      [...authTables, "device_notes", "notes", "passkey"].toSorted()
    )

    expect(before).toMatchObject(allRows)
    return { database, before }
  }

  test("removing passkeys only deletes them and what refers to them when asked", async () => {
    const { database, before } = await createWithPasskeys()

    try {
      const schema = await read("auth-schema.ts")
      await write("auth.ts", withoutPasskeys(dialect))
      const { code, output } = await run()
      expect(code).toBe(1)
      expect(output).toContain("To keep it, add passkey back, with enabled: false")
      expect(await read("auth-schema.ts")).toBe(schema)

      // What the error says changes nothing.
      await write("auth.ts", withPasskeys("{ enabled: false }", dialect))
      expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
      expect(await read("auth-schema.ts")).toBe(schema)
      expect(await runDrizzleKit(directory, dialect, "nothing")).toBe("")
      expect(await readEverything(database, tables)).toEqual(before)

      await write("auth.ts", withoutPasskeys(dialect))
      expect(await run("--allow-removal")).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
      const removal = await runDrizzleKit(directory, dialect, "removal")
      expect(removal).toMatch(/DROP TABLE .passkey./)

      if (dialect === "postgresql") {
        await expect(database.run(removal)).rejects.toThrow("other objects depend on it")
        expect(await readEverything(database, tables)).toEqual(before)
        await database.run("ALTER TABLE device_notes DROP CONSTRAINT device_notes_passkey_id_fkey")
      }

      await database.run(removal)
      const after = await readEverything(database, tables)
      expect(Object.keys(after)).toEqual([...authTables, "device_notes", "notes"].toSorted())
      expect(after.notes).toEqual(before.notes)
      // SQLite deletes the rows of a table before it drops it.
      expect(after.device_notes).toEqual(dialect === "sqlite" ? [] : before.device_notes)
      expect(after.user).toEqual(before.user)

      expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
      expect(await runDrizzleKit(directory, dialect, "nothing")).toBe("")
    } finally {
      await database.close()
    }
  })

  // The documented check in CI compares with a copy of the schema that was deployed.
  test.each(["missing", "old"])(
    "with a schema that is %s, only the deployed one shows what the migration deletes",
    async (state) => {
      const { database, before } = await createWithPasskeys()

      try {
        const deployed = await read("auth-schema.ts")
        await write("deployed/auth-schema.ts", deployed)

        const compareWithDeployed = async () => {
          await cp(join(directory, "deployed"), join(directory, "copy"), { recursive: true })
          return await run("--output", "copy/auth-schema.ts")
        }

        expect(await compareWithDeployed()).toEqual({
          code: 0,
          output: "Wrote copy/auth-schema.ts"
        })

        await write("auth.ts", withoutPasskeys(dialect))
        await rm(join(directory, "auth-schema.ts"))

        // Writes the one from before the passkeys.
        if (state === "old") {
          await run()
        }

        expect(await run()).toEqual({
          code: 0,
          output: `Wrote auth-schema.ts${state === "missing" ? foundNothing : ""}`
        })

        const schema = await read("auth-schema.ts")
        const { code, output } = await compareWithDeployed()
        expect(code).toBe(1)
        expect(output).toContain("Your config no longer needs passkey,")
        expect(await read("deployed/auth-schema.ts")).toBe(deployed)
        expect(await read("auth-schema.ts")).toBe(schema)

        // Nothing else stops it.
        const removal = await runDrizzleKit(directory, dialect, "removal")
        expect(removal).toMatch(/DROP TABLE .passkey./)
        await database.run("DROP TABLE device_notes")
        await database.run(removal)
        const after = await readEverything(database, tables)
        expect(Object.keys(after)).toEqual([...authTables, "notes"].toSorted())
        expect(after.user).toEqual(before.user)
      } finally {
        await database.close()
      }
    }
  )
})
