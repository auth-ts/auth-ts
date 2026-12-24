import { openAsBlob } from "node:fs"
import { cp, readdir, rename, rm } from "node:fs/promises"
import { DatabaseSync } from "node:sqlite"
import { join } from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { describe, expect, inject, test } from "vitest"
import type { Dialect } from "../src/database_names"
import {
  authTables,
  directory,
  expectCompared,
  read,
  run,
  withoutPasskeys,
  withPasskeys,
  write
} from "./helpers/cli_migrations"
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
          d1.batch(
            statements
              .replaceAll("--> statement-breakpoint", "")
              .split(";")
              .filter((statement) => statement.trim() !== "")
              .map((statement) => d1.prepare(statement))
          ),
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
  test("an old schema doesn't delete passkeys or what refers to them", async () => {
    const database = await create()

    try {
      await write("auth.ts", withoutPasskeys(dialect))
      expect((await run()).code).toBe(0)
      const oldSchema = await read("auth-schema.ts")
      await database.run(await runDrizzleKit(directory, dialect, "auth"))

      await write("auth.ts", withPasskeys("{}", dialect))
      expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
      const schema = await read("auth-schema.ts")
      await database.run(await runDrizzleKit(directory, dialect, "passkeys"))
      await database.run(getRows(dialect))
      const before = await readEverything(database, tables)

      expect(Object.keys(before)).toEqual(
        [...authTables, "device_notes", "notes", "passkey"].toSorted()
      )

      expect(before).toMatchObject(allRows)

      // Both files are from before the passkeys, but the migrations aren't.
      await write("auth.ts", withoutPasskeys(dialect))
      await write("auth-schema.ts", oldSchema)
      const { code, output } = await run()
      expect(code).toBe(1)

      expect(output).toMatch(
        /^migrations\/\d+_passkeys\/snapshot\.json has tables or columns that your config doesn't\. Your config no longer needs passkey,/
      )

      expect(output).toContain("To keep it, add passkey back, with enabled: false")
      expect(await read("auth-schema.ts")).toBe(oldSchema)

      // What the error says makes the newer file again, so there is nothing to migrate.
      await write("auth.ts", withPasskeys("{ enabled: false }", dialect))
      expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
      expect(await read("auth-schema.ts")).toBe(schema)
      expect(await runDrizzleKit(directory, dialect, "nothing")).toBe("")
      expect(await readEverything(database, tables)).toEqual(before)

      // On purpose.
      await write("auth.ts", withoutPasskeys(dialect))
      await write("auth-schema.ts", oldSchema)
      expect(await run("--allow-removal")).toEqual({ code: 0, output: "Wrote auth-schema.ts" })

      expect(await runDrizzleKit(directory, dialect, "removal")).toMatch(/DROP TABLE .passkey./)

      // The last migration agrees now.
      expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
      expect(await runDrizzleKit(directory, dialect, "nothing")).toBe("")
    } finally {
      await database.close()
    }
  })

  test("staging doesn't hide that production still has passkeys", async () => {
    const database = await create()

    try {
      await write("package.json", "{}")
      await write("staging.config.ts", 'export default { out: "./staging" }')

      await write(
        "production.config.ts",
        'const folder = "./production"\nexport default { out: folder }'
      )

      await write("auth.ts", withPasskeys("{}", dialect))
      expect((await run()).code).toBe(0)
      const schema = await read("auth-schema.ts")
      await database.run(await runDrizzleKit(directory, dialect, "auth"))
      await database.run(getRows(dialect))
      const before = await readEverything(database, tables)
      expect(before).toMatchObject(allRows)
      await cp(join(directory, "migrations"), join(directory, "production"), { recursive: true })

      // On purpose, but only staging has a migration for it.
      await write("auth.ts", withoutPasskeys(dialect))
      expect((await run("--allow-removal")).code).toBe(0)
      expect(await runDrizzleKit(directory, dialect, "removal")).toMatch(/DROP TABLE .passkey./)
      await rename(join(directory, "migrations"), join(directory, "staging"))

      const listFiles = () =>
        Promise.all([".", "production", "staging"].map((path) => readdir(join(directory, path))))

      const files = await listFiles()
      const withoutSchema = await read("auth-schema.ts")

      const { code, output } = await run()
      expect(code).toBe(1)
      expect(output).toMatch(/^production\/\d+_auth\/snapshot\.json has tables or columns/)
      expect(output).toContain("Your config no longer needs passkey,")
      expect(await read("auth-schema.ts")).toBe(withoutSchema)
      expect(await listFiles()).toEqual(files)

      // Keeps them.
      await write("auth.ts", withPasskeys("{ enabled: false }", dialect))
      expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
      expect(await read("auth-schema.ts")).toBe(schema)
      await rename(join(directory, "production"), join(directory, "migrations"))
      expect(await runDrizzleKit(directory, dialect, "nothing")).toBe("")
      expect(await readEverything(database, tables)).toEqual(before)

      // Removes them in production too.
      await write("auth.ts", withoutPasskeys(dialect))
      expect(await run("--allow-removal")).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
      expect(await runDrizzleKit(directory, dialect, "removal")).toMatch(/DROP TABLE .passkey./)
      expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
    } finally {
      await database.close()
    }
  })

  test("a missing schema doesn't delete passkeys or what refers to them", async () => {
    const database = await create()

    try {
      await write("auth.ts", withPasskeys("{}", dialect))
      expect((await run()).code).toBe(0)
      await database.run(await runDrizzleKit(directory, dialect, "auth"))

      await database.run(getRows(dialect))
      const before = await readEverything(database, tables)

      expect(Object.keys(before)).toEqual(
        [...authTables, "device_notes", "notes", "passkey"].toSorted()
      )

      expect(before).toMatchObject(allRows)

      await rename(join(directory, "auth-schema.ts"), join(directory, "auth-schema.backup"))
      await write("auth.ts", withoutPasskeys(dialect))
      const { code, output } = await run()
      expect(code).toBe(1)

      expect(output).toMatch(
        /^auth-schema\.ts doesn't exist, but migrations\/\d+_auth\/snapshot\.json has the tables from before\. Your config no longer needs passkey,/
      )

      expect(output).toContain("To keep it, add passkey back, with enabled: false")
      await expect(read("auth-schema.ts")).rejects.toThrow("ENOENT")

      // What the error says makes the same file again, so there is nothing to migrate.
      await write("auth.ts", withPasskeys("{ enabled: false }", dialect))
      await expectCompared(run())
      expect(await read("auth-schema.ts")).toBe(await read("auth-schema.backup"))
      expect(await runDrizzleKit(directory, dialect, "nothing")).toBe("")
      expect(await readEverything(database, tables)).toEqual(before)

      // On purpose.
      await rm(join(directory, "auth-schema.ts"))
      await write("auth.ts", withoutPasskeys(dialect))
      expect(await run("--allow-removal")).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
      const removal = await runDrizzleKit(directory, dialect, "removal")
      expect(removal).toMatch(/DROP TABLE .passkey./)

      if (dialect === "postgresql") {
        await expect(database.run(removal)).rejects.toThrow("other objects depend on it")
        expect(await readEverything(database, tables)).toEqual(before)
        await database.run("ALTER TABLE device_notes DROP CONSTRAINT device_notes_passkey_id_fkey")
        await database.run(removal)
      } else {
        await database.run(removal)
      }

      const after = await readEverything(database, tables)
      expect(Object.keys(after)).toEqual([...authTables, "device_notes", "notes"].toSorted())
      expect(after.notes).toEqual(before.notes)
      // SQLite deletes the rows of a table before it drops it.
      expect(after.device_notes).toEqual(dialect === "sqlite" ? [] : before.device_notes)
      expect(after.user).toEqual(before.user)

      // Without the file again, the last migration already agrees with the config.
      await rm(join(directory, "auth-schema.ts"))
      await expectCompared(run())
      expect(await runDrizzleKit(directory, dialect, "nothing")).toBe("")
    } finally {
      await database.close()
    }
  })
})
