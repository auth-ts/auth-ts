import { openAsBlob } from "node:fs"
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile
} from "node:fs/promises"
import { DatabaseSync } from "node:sqlite"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { afterEach, beforeAll, beforeEach, describe, expect, inject, test } from "vitest"
import type { Dialect } from "../src/database_names"
import { config, foundNothing, runCLI } from "./helpers/cli"
import { linkDrizzle, runDrizzleKit } from "./helpers/migrations"

let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "auth-ts-"))
  await linkDrizzle(directory)
})

afterEach(async () => {
  await rm(directory, { recursive: true })
})

async function write(file: string, content: string): Promise<void> {
  await mkdir(dirname(join(directory, file)), { recursive: true })
  await writeFile(join(directory, file), content)
}

const read = (file: string) => readFile(join(directory, file), "utf8")
const run = (...parameters: string[]) => runCLI(directory, "generate", ...parameters)

const withPasskeys = (passkey = "{}", dialect: Dialect = "sqlite") =>
  withoutPasskeys(dialect).replace("rateLimit:", `passkey: ${passkey},\n  rateLimit:`)

const withoutPasskeys = (dialect: Dialect = "sqlite") =>
  config
    .replace("createAuthDatabase({", `createAuthDatabase({ dialect: "${dialect}",`)
    .replace(
      "CodeEmail: send\n  },",
      "CodeEmail: send,\n    sendIdentityVerificationEmailCode: send\n  },"
    )

async function expectCompared(result: ReturnType<typeof runCLI>): Promise<void> {
  const { code, output } = await result
  expect(code).toBe(0)

  expect(output).toMatch(
    /^Wrote auth-schema\.ts\nIt didn't exist, so your config was compared with migrations\/\w+\/snapshot\.json\./
  )
}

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

const authTables = ["session", "user", "verification"]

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

// Migrations with passkeys that drizzle-kit wrote, to put in different places.
const histories = {} as Record<Dialect, string>

beforeAll(async () => {
  const parent = await mkdtemp(join(tmpdir(), "auth-ts-"))

  await Promise.all(
    (["sqlite", "postgresql"] as const).map(async (dialect) => {
      const history = join(parent, dialect)
      await mkdir(history)
      await linkDrizzle(history)
      await writeFile(join(history, "auth.ts"), withPasskeys("{}", dialect))
      expect((await runCLI(history, "generate")).code).toBe(0)
      await runDrizzleKit(history, dialect, "auth")
      histories[dialect] = join(history, "migrations")
    })
  )

  return () => rm(parent, { recursive: true })
})

async function copyHistory(to: string, dialect: Dialect = "sqlite"): Promise<void> {
  await cp(histories[dialect], join(directory, to), { recursive: true })
}

async function readSnapshot(migrations: string) {
  const [folder] = await readdir(migrations)
  return JSON.parse(await readFile(join(migrations, folder!, "snapshot.json"), "utf8"))
}

// The ones of drizzle-kit 0.31, which Drizzle 0.45 uses.
async function writeStableHistory(migrations: string, dialect: Dialect): Promise<void> {
  const { ddl } = await readSnapshot(histories[dialect])
  const tables: Record<string, { name: string; schema?: string; columns: object }> = {}

  for (const { entityType, name } of ddl) {
    if (entityType === "tables") {
      const columns = ddl.filter(
        (entity: Record<string, unknown>) =>
          entity.entityType === "columns" && entity.table === name
      )

      tables[dialect === "sqlite" ? name : `public.${name}`] = {
        name,
        ...(dialect === "postgresql" && { schema: "" }),
        columns: Object.fromEntries(
          columns.map((column: { name: string }) => [column.name, { name: column.name }])
        )
      }
    }
  }

  const zero = "00000000-0000-0000-0000-000000000000"

  await write(
    `${migrations}/meta/0000_snapshot.json`,
    JSON.stringify({ version: "6", dialect, id: "first", prevId: zero, tables: {} })
  )

  await write(
    `${migrations}/meta/0001_snapshot.json`,
    JSON.stringify({ version: "6", dialect, id: "second", prevId: "first", tables })
  )
}

test.each<{ name: string; file: string; prepare: () => Promise<void>; parameters?: string[] }>([
  {
    name: "in another folder",
    file: "src/db/history/",
    prepare: () => copyHistory("src/db/history")
  },
  {
    name: "in a hidden folder that a renamed Drizzle config has",
    file: ".database/history/",
    async prepare() {
      await copyHistory(".database/history")

      await write(
        "config/drizzle-production.config.ts",
        'export default defineConfig({ dialect: "sqlite", out: "./.database/history" })'
      )
    }
  },
  {
    name: "in a folder relative to a Drizzle config in JSON",
    file: "build/history/",
    async prepare() {
      await copyHistory("build/history")
      await write("config/drizzle.config.json", '{ "out": "../build/history" }')
    }
  },
  {
    name: "in a linked folder",
    file: "drizzle/",
    async prepare() {
      await copyHistory(".database/history")
      await symlink(".database/history", join(directory, "drizzle"), "dir")
    }
  },
  {
    name: "in a hidden folder that a Drizzle config with any name has",
    file: ".database/history/",
    async prepare() {
      await copyHistory(".database/history")

      await write(
        "db.config.ts",
        'import { defineConfig } from "drizzle-kit"\nexport default defineConfig({ out: "./.database/history" })'
      )
    }
  },
  {
    name: "in a hidden folder of a config in .config",
    file: ".database/history/",
    async prepare() {
      await copyHistory(".database/history")
      await write(".config/drizzle.ts", 'export default { out: "./.database/history" }')
    }
  },
  {
    name: "in a hidden folder of a JSON config in .config",
    file: ".database/history/",
    async prepare() {
      await copyHistory(".database/history")
      await write(".config/production.json", '{ "out": "./.database/history" }')
    }
  },
  {
    name: "in a hidden folder that comes after comments",
    file: ".database/history/",
    async prepare() {
      await copyHistory(".database/history")

      await write(
        "production.ts",
        'export default {\n  out: // from "here"\r\n    // hidden\n    /* ** */ "./.database/history"\n}'
      )
    }
  },
  {
    name: "in a hidden folder of a config that gets the rest from another file",
    file: ".database/history/",
    async prepare() {
      await copyHistory(".database/history")

      await write(
        "production.ts",
        'import common from "./common"\nexport default { ...common, out: "./.database/history" }'
      )
    }
  },
  {
    name: "of Drizzle 0.45",
    file: "drizzle/meta/0001_snapshot.json",
    prepare: () => writeStableHistory("drizzle", "sqlite")
  },
  {
    name: "of an auth.ts that was renamed and moved",
    file: "migrations/",
    async prepare() {
      await copyHistory("migrations")
      await rename(join(directory, "auth.ts"), join(directory, "server.ts"))
      await write("src/authentication.ts", withoutPasskeys())
    },
    parameters: ["--config", "src/authentication.ts"]
  },
  {
    name: "without migrations, when only the schema moved",
    file: "src/lib/auth-schema.ts",
    async prepare() {
      await write("old/auth.ts", withPasskeys())
      const output = ["--config", "old/auth.ts", "--output", "src/lib/auth-schema.ts"]
      expect((await run(...output)).code).toBe(0)
      await rm(join(directory, "old"), { recursive: true })
    },
    parameters: ["--output", "src/db/auth-schema.ts"]
  },
  {
    name: "without migrations, when the schema was a module",
    file: "auth-schema.mts",
    async prepare() {
      await write("auth.ts", withPasskeys())
      expect((await run("--output", "auth-schema.mts")).code).toBe(0)
      await write("auth.ts", withoutPasskeys())
    }
  }
])("finds the tables $name", async ({ file, prepare, parameters = [] }) => {
  await write("auth.ts", withoutPasskeys())
  await prepare()
  const { code, output } = await run(...parameters)
  expect(code).toBe(1)
  expect(output).toContain(`doesn't exist, but ${file}`)
  expect(output).toContain("Your config no longer needs passkey,")
  expect((await run(...parameters, "--allow-removal")).code).toBe(0)
})

test("finds the tables of Drizzle 0.45 on Postgres", async () => {
  await write("auth.ts", withoutPasskeys("postgresql"))
  await writeStableHistory("drizzle", "postgresql")
  const { code, output } = await run()
  expect(code).toBe(1)
  expect(output).toContain("Your config no longer needs passkey,")
})

// After the first one, drizzle-kit only stores what changed.
test("follows later migrations on Postgres", async () => {
  const usePlural = (text: string) => text.replace("dialect:", "plural: true, dialect:")
  await copyHistory("migrations", "postgresql")

  await write(
    "app-schema.ts",
    `import { pgTable, text } from "drizzle-orm/pg-core"
export const customers = pgTable("customers", { id: text("id").primaryKey() })
`
  )

  await write("auth.ts", usePlural(withPasskeys("{}", "postgresql")))
  expect((await run("--allow-removal")).code).toBe(0)

  const hints = [
    ...[...authTables, "passkey"].map((name) => ({
      type: "rename",
      kind: "table",
      from: ["public", name],
      to: ["public", `${name}s`]
    })),
    { type: "create", kind: "table", entity: ["public", "customers"] },
    ...[...(await read("auth-schema.ts")).matchAll(/ndex\("(([a-z]+)_\w+)"/g)].map(
      ([, index, table]) => ({ type: "create", kind: "index", entity: ["public", table, index] })
    )
  ]

  const migration = await runDrizzleKit(
    directory,
    "postgresql",
    "plural",
    "./*-schema.ts",
    `--hints=${JSON.stringify(hints)}`
  )

  expect(migration).toContain('ALTER TABLE "passkey" RENAME TO "passkeys"')
  expect(migration).not.toContain("DROP TABLE")

  await rm(join(directory, "auth-schema.ts"))
  await write("auth.ts", usePlural(withoutPasskeys("postgresql")))
  const { code, output } = await run()
  expect(code).toBe(1)
  expect(output).toMatch(/migrations\/\d+_plural\/snapshot\.json/)
  expect(output).toContain("Your config no longer needs passkey,")
})

const notesSchema = (dialect: Dialect, ...names: string[]) => {
  const table = dialect === "sqlite" ? "sqliteTable" : "pgTable"

  return `import { ${table}, text } from "drizzle-orm/${dialect === "sqlite" ? "sqlite" : "pg"}-core"
${names.map((name) => `export const ${name} = ${table}("${name}", { id: text("id").primaryKey() })`).join("\n")}
`
}

// drizzle-kit allows this order, but the paths of the snapshots sort the other way around.
test("follows migrations whose names start the same on Postgres", async () => {
  await copyHistory("migrations", "postgresql")
  await write("auth.ts", withPasskeys("{}", "postgresql"))
  await run()
  await write("app-schema.ts", notesSchema("postgresql", "notes"))
  await runDrizzleKit(directory, "postgresql", "notes", "./*-schema.ts")
  const [first, second] = (await readdir(join(directory, "migrations"))).sort()

  await rename(
    join(directory, "migrations", second!),
    join(directory, "migrations", `${first}-notes`)
  )

  expect(await runDrizzleKit(directory, "postgresql", "nothing", "./*-schema.ts")).toBe("")

  await rm(join(directory, "auth-schema.ts"))
  await write("auth.ts", withoutPasskeys("postgresql"))
  const { code, output } = await run()
  expect(code).toBe(1)
  expect(output).toContain("Your config no longer needs passkey,")
})

test.each(["sqlite", "postgresql"] as const)(
  "agrees with branches that were merged on %s",
  async (dialect) => {
    const migrations = join(directory, "migrations")

    // What generate says without the file.
    const generateAgain = async () => {
      await rm(join(directory, "auth-schema.ts"))
      return await run()
    }

    await copyHistory("migrations", dialect)

    // One branch adds a table.
    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).code).toBe(0)
    await write("app-schema.ts", notesSchema(dialect, "notes"))
    await runDrizzleKit(directory, dialect, "notes", "./*-schema.ts")
    const [, notes] = (await readdir(migrations)).sort()
    await rename(join(migrations, notes!), join(directory, notes!))

    // The other one removes passkeys.
    await rm(join(directory, "app-schema.ts"))
    await write("auth.ts", withoutPasskeys(dialect))
    expect((await run("--allow-removal")).code).toBe(0)

    expect(await runDrizzleKit(directory, dialect, "removal", "./*-schema.ts")).toContain(
      "DROP TABLE"
    )

    // Not merged yet, so the tables of the first one are still there too. A migration on SQLite says
    // what there is and not what it changed, so one branch still has the passkeys.
    await rename(join(directory, notes!), join(migrations, notes!))
    await write("app-schema.ts", notesSchema(dialect, "notes", "posts"))
    const unmerged = await generateAgain()

    if (dialect === "sqlite") {
      expect(unmerged.code).toBe(1)
      expect(unmerged.output).toContain(`but migrations/${notes}/snapshot.json has the tables`)
    } else {
      await expectCompared(Promise.resolve(unmerged))
    }

    expect((await run("--allow-removal")).code).toBe(0)

    const merge = await runDrizzleKit(directory, dialect, "merge", "./*-schema.ts")
    expect(merge).toContain("posts")
    expect(merge).not.toContain("DROP TABLE")
    await expectCompared(generateAgain())

    // Something neither of them removed is still protected.
    await write(
      "auth.ts",
      withoutPasskeys(dialect).replace(
        /  password: .*\n/,
        "  signinCode: { sendSigninEmailCode: send },\n"
      )
    )

    const { code, output } = await generateAgain()
    expect(code).toBe(1)
    expect(output).toContain("Your config no longer needs password_hash, password_salt,")
  }
)

test.each(["sqlite", "postgresql"] as const)(
  "finds passkeys that came back when branches were merged on %s",
  async (dialect) => {
    const migrations = join(directory, "migrations")
    await copyHistory("migrations", dialect)

    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).code).toBe(0)
    await write("app-schema.ts", notesSchema(dialect, "notes"))
    await runDrizzleKit(directory, dialect, "notes", "./*-schema.ts")
    const [, notes] = (await readdir(migrations)).sort()
    await rename(join(migrations, notes!), join(directory, notes!))

    await rm(join(directory, "app-schema.ts"))
    await write("auth.ts", withoutPasskeys(dialect))
    expect((await run("--allow-removal")).code).toBe(0)
    await runDrizzleKit(directory, dialect, "removal", "./*-schema.ts")

    await rename(join(directory, notes!), join(migrations, notes!))
    await write("app-schema.ts", notesSchema(dialect, "notes"))
    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).code).toBe(0)

    expect(await runDrizzleKit(directory, dialect, "merge", "./*-schema.ts")).toMatch(
      /CREATE TABLE .passkey./
    )

    await rm(join(directory, "auth-schema.ts"))
    await write("auth.ts", withoutPasskeys(dialect))
    const { code, output } = await run()
    expect(code).toBe(1)
    expect(output).toMatch(/migrations\/\d+_merge\/snapshot\.json/)
    expect(output).toContain("Your config no longer needs passkey,")
  }
)

test("stops when a migration on Postgres is missing", async () => {
  await copyHistory("migrations", "postgresql")
  await write("auth.ts", withPasskeys("{}", "postgresql"))
  await run()
  await write("app-schema.ts", notesSchema("postgresql", "notes"))
  await runDrizzleKit(directory, "postgresql", "notes", "./*-schema.ts")
  const [first] = (await readdir(join(directory, "migrations"))).sort()
  await rm(join(directory, "migrations", first!), { recursive: true })
  await rm(join(directory, "auth-schema.ts"))
  await write("auth.ts", withoutPasskeys("postgresql"))
  const { code, output } = await run()
  expect(code).toBe(1)
  expect(output).toMatch(/_notes\/snapshot\.json continues from a migration that is missing/)
})

test("finds migrations outside the folder it runs in", async () => {
  await write("app/auth.ts", withoutPasskeys())
  await write("app/drizzle.config.ts", 'export default { out: "../database/migrations" }')
  await copyHistory("database/migrations")
  const app = join(directory, "app")
  const inApp = await runCLI(app, "generate")
  expect(inApp.code).toBe(1)
  expect(inApp.output).toContain("but ../database/migrations/")

  // The package that the schema goes to can have them too.
  await rm(join(app, "drizzle.config.ts"))
  await write("database/package.json", "{}")
  const toPackage = await runCLI(app, "generate", "--output", "../database/src/auth-schema.ts")
  expect(toPackage.code).toBe(1)
  expect(toPackage.output).toContain("but ../database/migrations/")
})

// drizzle-kit takes out from where it runs, which is the package here.
test("finds the migrations of an app next to another one", async () => {
  await write("apps/demo/auth.ts", withoutPasskeys())
  expect((await runCLI(join(directory, "apps/demo"), "generate")).code).toBe(0)

  await write("apps/web/package.json", "{}")
  await write("apps/web/src/auth.ts", withoutPasskeys())
  await write("apps/web/config/prod.ts", 'export default { out: "./.db/history" }')
  await copyHistory("apps/web/.db/history")

  for (const [folder, config] of [
    [".", "apps/web/src/auth.ts"],
    ["apps/web/src", "auth.ts"]
  ] as const) {
    const result = await runCLI(join(directory, folder), "generate", "--config", config)
    expect(result.code).toBe(1)
    expect(result.output).toContain(".db/history/")
    expect(result.output).toContain("Your config no longer needs passkey,")
  }
})

test("an old schema isn't enough when a Drizzle config has the migrations", async () => {
  await write("auth.ts", withoutPasskeys())
  await run()
  await write("db.config.ts", 'export default { out: "./.database/history" }')
  await copyHistory(".database/history")
  const schema = await read("auth-schema.ts")
  const { code, output } = await run()
  expect(code).toBe(1)
  expect(output).toMatch(/^\.database\/history\/\w+\/snapshot\.json has tables or columns/)
  expect(await read("auth-schema.ts")).toBe(schema)
})

test("an old schema doesn't hide that the names change", async () => {
  const plural = (config: string) => config.replace("dialect:", "plural: true, dialect:")
  await copyHistory("migrations")
  await write("auth.ts", plural(withPasskeys()))
  expect((await run("--allow-removal")).code).toBe(0)
  const { code, output } = await run()
  expect(code).toBe(1)
  expect(output).toMatch(/^migrations\/\w+\/snapshot\.json has tables or columns/)
  expect(output).toContain("change plural and camelCase in database back")

  expect(output).toContain(
    "If auth-schema.ts is an old version, restore the newest one or delete it"
  )

  // What the error says.
  await rm(join(directory, "auth-schema.ts"))
  expect((await run()).code).toBe(1)
  await write("auth.ts", withPasskeys())
  await expectCompared(run())
  expect(await runDrizzleKit(directory, "sqlite", "nothing")).toBe("")
})

describe.each(["sqlite", "postgresql"] as const)("with other migrations on %s", (dialect) => {
  test.each([
    ["drizzle.config.ts", '{ schema: "./auth-schema.ts", // out: "./legacy",\n}'],
    ["drizzle.test.config.ts", '{ out: "./legacy" }']
  ])("older ones in %s don't hide the newest", async (file, config) => {
    await write("package.json", "{}")
    await write("auth.ts", withoutPasskeys(dialect))
    expect((await run()).code).toBe(0)
    const oldSchema = await read("auth-schema.ts")
    await runDrizzleKit(directory, dialect, "auth")
    await cp(join(directory, "migrations"), join(directory, "legacy"), { recursive: true })
    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).code).toBe(0)
    await runDrizzleKit(directory, dialect, "passkeys")
    await rename(join(directory, "migrations"), join(directory, "drizzle"))
    await write(file, `export default ${config}`)

    await write("auth.ts", withoutPasskeys(dialect))
    await write("auth-schema.ts", oldSchema)
    const { code, output } = await run()
    expect(code).toBe(1)
    expect(output).toMatch(/^drizzle\/\d+_passkeys\/snapshot\.json has tables or columns/)
    expect(await read("auth-schema.ts")).toBe(oldSchema)
  })

  // Only the newer copy has the removal, so the next migration of the other one would do it too.
  test.each([
    {
      name: "both are configured",
      older: "production",
      newer: "staging",
      configs: {
        "drizzle.config.ts": 'export default { out: "./production" }',
        "drizzle.staging.config.ts": 'export default { out: "./staging" }'
      }
    },
    {
      name: "the folder is computed",
      older: "database/production",
      newer: "database/staging",
      configs: { "drizzle.config.ts": "export default { out: `./database/${process.env.STAGE}` }" }
    },
    {
      name: "only the newer one is a plain string",
      older: "production",
      newer: "staging",
      configs: {
        "production.config.ts": 'const folder = "./production"\nexport default { out: folder }',
        "staging.config.ts": 'export default { out: "./staging" }'
      }
    },
    {
      name: "the older one has its config in another folder",
      older: "database/production",
      newer: "staging",
      configs: {
        "database/drizzle.config.ts": 'export default { out: "./production" }',
        "drizzle.config.ts": 'export default { out: "./staging" }'
      }
    },
    {
      name: "the newer one was set aside",
      older: "drizzle",
      newer: "discarded",
      configs: { "drizzle.config.ts": "export default {}" }
    }
  ])("a newer copy doesn't hide migrations when $name", async ({ older, newer, configs }) => {
    await write("package.json", "{}")
    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).code).toBe(0)
    await runDrizzleKit(directory, dialect, "auth")
    await cp(join(directory, "migrations"), join(directory, older), { recursive: true })
    await write("auth.ts", withoutPasskeys(dialect))
    expect((await run("--allow-removal")).code).toBe(0)
    expect(await runDrizzleKit(directory, dialect, "removal")).toContain("DROP TABLE")
    await rename(join(directory, "migrations"), join(directory, newer))

    for (const [file, config] of Object.entries(configs)) {
      await write(file, config)
    }

    const { code, output } = await run()
    expect(code).toBe(1)
    expect(output).toMatch(new RegExp(`^${older}/\\d+_auth/snapshot\\.json has tables or columns`))
  })

  // It could also be the migrations of another database.
  test("a backup only stops updates that remove something it has", async () => {
    const withUsernames = (config: string) =>
      config.replace("rateLimit:", "username: {},\n  rateLimit:")

    await write("package.json", "{}")
    await write("drizzle.config.ts", 'export default { out: "./drizzle" }')
    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).code).toBe(0)
    await runDrizzleKit(directory, dialect, "auth")
    await write("backup/auth-schema.ts", await read("auth-schema.ts"))
    await cp(join(directory, "migrations"), join(directory, "backup/drizzle"), { recursive: true })
    await write("auth.ts", withUsernames(withPasskeys("{}", dialect)))
    expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
    await runDrizzleKit(directory, dialect, "usernames")

    await write("auth.ts", withUsernames(withoutPasskeys(dialect)))
    expect((await run("--allow-removal")).code).toBe(0)
    expect(await runDrizzleKit(directory, dialect, "removal")).toContain("DROP TABLE")
    await rename(join(directory, "migrations"), join(directory, "drizzle"))
    const { code, output } = await run()
    expect(code).toBe(1)
    expect(output).toMatch(/^backup\/drizzle\/\d+_auth\/snapshot\.json has tables or columns/)
    expect(output).toContain("If this app doesn't use the file, move it out of your package")

    // The other files in it don't matter.
    await rm(join(directory, "backup/drizzle"), { recursive: true })
    expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
  })
})

describe("with different things to lose", () => {
  const withUsernames = (config: string) =>
    config.replace("rateLimit:", "username: {},\n  rateLimit:")

  beforeEach(async () => {
    await write("package.json", "{}")
    await copyHistory("production")
    await write("auth.ts", withUsernames(withoutPasskeys()))
    expect((await run("--allow-removal")).code).toBe(0)
    await runDrizzleKit(directory, "sqlite", "usernames")
    await rename(join(directory, "migrations"), join(directory, "backup"))
  })

  // Otherwise someone could allow one of them and lose the other one too.
  test.each([
    { name: "an old schema", removed: true },
    { name: "a schema that still has one of them", removed: false }
  ])("names all of it with $name", async ({ removed }) => {
    await write("auth.ts", withoutPasskeys())

    if (removed) {
      expect((await run("--allow-removal")).code).toBe(0)
    }

    const { code, output } = await run()
    expect(code).toBe(1)
    expect(output).toMatch(/production\/\w+\/snapshot\.json has .* no longer needs passkey,/)
    expect(output).toMatch(/Your config no longer needs username, display_username,/)
    expect(output.includes("backup/")).toBe(removed)
    expect(output.includes("If auth-schema.ts is an old version")).toBe(removed)
    expect(output.split("\n").at(-1)).not.toContain("--allow-removal")
  })

  test("says the same thing about several files once", async () => {
    await copyHistory("staging")
    const { code, output } = await run()
    expect(code).toBe(1)

    expect(output).toMatch(
      /^production\/\w+\/snapshot\.json and staging\/\w+\/snapshot\.json have tables or columns/
    )

    expect(output.match(/no longer needs passkey/g)).toHaveLength(1)
  })
})

test("says what to do with migrations that aren't used anymore", async () => {
  const runInApp = () => runCLI(join(directory, "app"), "generate")
  await write("app/package.json", "{}")
  await write("app/auth.ts", withoutPasskeys())
  expect((await runInApp()).code).toBe(0)
  await copyHistory("app/old")
  const { code, output } = await runInApp()
  expect(code).toBe(1)
  expect(output).toMatch(/^old\/\w+\/snapshot\.json has tables or columns/)
  expect(output).toContain("If this app doesn't use the file, move it out of your package")
  await rename(join(directory, "app/old"), join(directory, "old"))
  expect(await runInApp()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
})

test("other packages don't stop an app that has no migrations", async () => {
  await write("package.json", "{}")
  await write("auth.ts", withoutPasskeys())
  expect((await run()).code).toBe(0)
  await write("apps/demo/package.json", "{}")
  await write("apps/demo/drizzle.config.ts", 'export default { out: "./drizzle" }')
  await copyHistory("apps/demo/drizzle")
  expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
})

test("says which file it compared with", async () => {
  await write("demo/auth.ts", withoutPasskeys())
  await runCLI(join(directory, "demo"), "generate")
  await write("web/auth.ts", withoutPasskeys())

  expect(await run("--config", "web/auth.ts")).toEqual({
    code: 0,
    output:
      "Wrote web/auth-schema.ts\nIt didn't exist, so your config was compared with demo/auth-schema.ts. If your database has other tables, read the next migration before you apply it."
  })
})

test("refuses other table names without the old schema", async () => {
  await write("auth.ts", withPasskeys().replace("dialect:", "plural: true, dialect:"))
  await copyHistory("migrations")
  const { code, output } = await run()
  expect(code).toBe(1)
  expect(output).toContain("change plural and camelCase in database back")
})

test("ignores migrations of other tables", async () => {
  await write("auth.ts", withoutPasskeys())

  await write(
    "app-schema.ts",
    `import { sqliteTable, text } from "drizzle-orm/sqlite-core"
export const customers = sqliteTable("customers", { id: text("id").primaryKey(), username: text("username"), phoneNumber: text("phone_number") })
export const passkey = sqliteTable("passkey", { id: text("id").primaryKey() })
export const verification = sqliteTable("verification", { id: text("id").primaryKey(), identifier: text("identifier") })
`
  )

  await runDrizzleKit(directory, "sqlite", "app", "./app-schema.ts")
  await write("fixtures/snapshot.json", "not JSON")
  await write("other/snapshot.json", "null")
  await write("stats/snapshot.json", '{ "tables": ["stats"] }')
  await write("report/snapshot.json", '{ "id": "a", "dialect": "mysql", "tables": ["stats"] }')

  for (const [index, content] of [
    '"tables": ["stats", null]',
    '"tables": null',
    '"tables": { "stats": { "columns": [null] } }',
    '"ddl": [null]',
    '"prevIds": "abc"'
  ].entries()) {
    await write(`report${index}/a/snapshot.json`, `{ "id": "a", "dialect": "sqlite", ${content} }`)
  }

  await symlink("loop", join(directory, "loop"))
  await symlink("loop.ts", join(directory, "loop.ts"))
  await mkdir(join(directory, "links"))
  await symlink("snapshot.json", join(directory, "links/snapshot.json"))
  await mkdir(join(directory, "drizzle/links"), { recursive: true })
  await symlink("snapshot.json", join(directory, "drizzle/links/snapshot.json"))
  await symlink("auth.ts", join(directory, "links/auth.ts"))
  await mkdir(join(directory, "drizzle/folder/snapshot.json"), { recursive: true })
  await mkdir(join(directory, ".archive"))
  await symlink("../.archive", join(directory, "stats/auth.ts"), "dir")
  await copyHistory(".archive/project/migrations")
  await symlink(".archive", join(directory, "photos"), "dir")
  await write("report.ts", '// Not for Drizzle.\nexport const report = { out: ".archive" }')

  await write(
    "labels.ts",
    'export const label = { out: /* a */ name, title: /* b */ "./.archive/project/migrations" }'
  )

  await write("private.ts", "")
  await chmod(join(directory, "private.ts"), 0)
  await symlink("missing.ts", join(directory, ".#app.ts"))
  await symlink(".", join(directory, "itself"), "dir")
  await write("data/postgres/file", "")
  await chmod(join(directory, "data/postgres"), 0)
  const result = await run()
  await chmod(join(directory, "data/postgres"), 0o700)
  expect(result).toEqual({ code: 0, output: `Wrote auth-schema.ts${foundNothing}` })
})

test("stops at a migration with tables it can't read", async () => {
  await write("auth.ts", withoutPasskeys())
  await copyHistory("migrations")
  const [folder] = await readdir(join(directory, "migrations"))
  const file = `migrations/${folder}/snapshot.json`
  const snapshot = JSON.parse(await read(file)) as { ddl: unknown[] }
  await write(file, JSON.stringify({ ...snapshot, ddl: [null, ...snapshot.ddl] }))
  const { code, output } = await run()
  expect(code).toBe(1)
  expect(output).toContain(`${file} is broken`)
})

test("only looks at the auth tables in migrations that have others too", async () => {
  await write("auth.ts", withoutPasskeys())
  await run()

  await write(
    "app-schema.ts",
    `import { sqliteTable, text } from "drizzle-orm/sqlite-core"
export const customers = sqliteTable("customers", { id: text("id").primaryKey(), username: text("username"), phoneNumber: text("phone_number") })
`
  )

  await write(
    "drizzle.config.ts",
    'export default { dialect: "sqlite", schema: ["./auth-schema.ts", "./app-schema.ts"], out: "./migrations" }'
  )

  await runDrizzleKit(directory, "sqlite", "both", "./*-schema.ts")

  expect(
    await read(`migrations/${(await readdir(join(directory, "migrations")))[0]}/migration.sql`)
  ).toMatch(/customers[^]*verification/)

  await rm(join(directory, "auth-schema.ts"))
  await expectCompared(run())
})

test("a first install next to another app's migrations works in its own folder", async () => {
  await write("one/package.json", "{}")
  await write("two/package.json", "{}")
  await write("two/auth.ts", withoutPasskeys())
  await copyHistory("one/migrations")
  const fromRoot = await run()
  expect(fromRoot.code).toBe(1)
  expect(fromRoot.output).toContain("run this in your app's folder")

  expect(await runCLI(join(directory, "two"), "generate")).toEqual({
    code: 0,
    output: `Wrote auth-schema.ts${foundNothing}`
  })
})

test("stops at a migration it isn't allowed to read", async () => {
  await write("auth.ts", withoutPasskeys())
  await copyHistory("migrations")
  const [folder] = await readdir(join(directory, "migrations"))
  const file = `migrations/${folder}/snapshot.json`
  await chmod(join(directory, file), 0)
  const { code, output } = await run()
  expect(code).toBe(1)
  expect(output).toMatch(new RegExp(`^${file} can't be read`))
})

test("stops at a migration it can't read", async () => {
  await write("auth.ts", withoutPasskeys())
  await copyHistory("migrations")
  const [folder] = await readdir(join(directory, "migrations"))
  const file = `migrations/${folder}/snapshot.json`
  await write(file, `<<<<<<< HEAD\n${await read(file)}`)
  const { code, output } = await run()
  expect(code).toBe(1)
  expect(output).toContain(`${file} is broken`)
})
