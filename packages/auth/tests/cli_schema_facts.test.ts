import { cp, readdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { type Dialect, renameTable } from "../src/database_names"
import {
  directory,
  read,
  run,
  withoutPasskeys,
  withPasskeys,
  write
} from "./helpers/cli_migrations"
import { type DrizzleVersion, execDrizzleKit, inApp, runDrizzleKit } from "./helpers/migrations"

const names = "plural: true, camelCase: true, "

// Has every table with an ID.
const withEverything = (dialect: Dialect, database = ""): string =>
  withPasskeys("{ allowPasskeyOnly: true }", dialect)
    .replace("dialect:", `${database}dialect:`)
    .replace(
      "reset: { emailAddress: true }",
      `reset: { emailAddress: true }, twoFactor: { totp: { issuer: "a", encryptionKey: "${"a".repeat(32)}" } }`
    )
    .replace("  rateLimit:", "  oauth: { acme: provider },\n  rateLimit:")

// The order in which someone wrote the columns says nothing about them.
const moveIdsLast = (schema: string): string =>
  schema.replace(/^( {2}id: .*),\n([^]*?)\n(?=\})/gm, "$2,\n$1\n")

const allTables = [
  "user",
  "session",
  "verification",
  "passkey",
  "oauthAccount",
  "twoFactor",
  "recoveryCode"
]

async function createMigration(version: DrizzleVersion, dialect: Dialect): Promise<void> {
  if (version === "1.0") {
    await runDrizzleKit(directory, dialect, "auth", "./*-schema.ts")
    return
  }

  await inApp(version, async (app) => {
    await cp(join(directory, "auth-schema.ts"), join(app, "auth-schema.ts"))
    const parameters = [`--dialect=${dialect}`, "--schema=./auth-schema.ts", "--out=./migrations"]
    await execDrizzleKit(version, app, ["generate", ...parameters])
    await cp(join(app, "migrations"), join(directory, "migrations"), { recursive: true })
  })
}

const readSnapshot = async (): Promise<string> => {
  const files = await readdir(join(directory, "migrations"), { recursive: true })
  return await read(
    join(
      "migrations",
      files.find((file) => file.endsWith("snapshot.json"))!
    )
  )
}

describe.each(["sqlite", "postgresql"] as const)("on %s", (dialect) => {
  const type = dialect === "sqlite" ? "integer" : "bigint"

  const getError = (tables: string[]) =>
    `Your config changes the type of the IDs of ${tables.map((table) => `${table} (text to ${type})`).join(", ")}. The next migration would fail`

  test.each([
    { name: "with default names", database: "" },
    { name: "with other names", database: names }
  ])("finds every ID in a schema that has it last, $name", async ({ database }) => {
    await write("auth.ts", withEverything(dialect, database))
    expect((await run()).code).toBe(0)
    const generated = await read("auth-schema.ts")
    const schema = moveIdsLast(generated)
    expect(schema.match(/\{\n {2}id: /g)).toBeNull()
    expect(schema.match(/^ {2}id: .*\n\}/gm)).toHaveLength(allTables.length)
    await write("auth-schema.ts", schema)

    await write("auth.ts", withEverything(dialect, `${database}id: "integer", `))
    const { code, output } = await run()
    expect(code).toBe(1)
    expect(output).toContain(getError(allTables))
    expect(await read("auth-schema.ts")).toBe(schema)

    // The same IDs in another order are nothing new.
    await write("auth.ts", withEverything(dialect, database))
    expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
    expect(await read("auth-schema.ts")).toBe(generated)

    await write("auth-schema.ts", schema)
    await write("auth.ts", withEverything(dialect, `${database}id: "integer", `))
    expect((await run("--allow-removal")).code).toBe(0)
    expect(await read("auth-schema.ts")).toContain(`: ${type}("id"`)
  })

  test("only needs one other column in front of the ID of a user", async () => {
    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).code).toBe(0)

    const schema = (await read("auth-schema.ts")).replace(
      /^( {2}id: .*\n)( {2}emailAddress: .*\n)/m,
      "$2$1"
    )

    expect(schema).toMatch(/"user", \{\n {2}emailAddress: .*\n {2}id: /)
    await write("auth-schema.ts", schema)

    await write(
      "auth.ts",
      withPasskeys("{}", dialect).replace("dialect:", 'id: { user: "integer" }, dialect:')
    )

    const { code, output } = await run()
    expect(code).toBe(1)
    expect(output).toContain(getError(["user"]))
    expect(await read("auth-schema.ts")).toBe(schema)
  })

  test.each([
    { version: "0.45", database: "" },
    { version: "1.0", database: "" },
    { version: "0.45", database: names },
    { version: "1.0", database: names }
  ] as const)(
    "finds every ID in a snapshot of Drizzle $version that has it last, with '$database'",
    async ({ version, database }) => {
      await write("auth.ts", withEverything(dialect, database))
      expect((await run()).code).toBe(0)
      await write("auth-schema.ts", moveIdsLast(await read("auth-schema.ts")))

      // The app can have a table with other IDs.
      if (version === "1.0") {
        const [table, module] =
          dialect === "sqlite" ? ["sqliteTable", "sqlite-core"] : ["pgTable", "pg-core"]

        await write(
          "app-schema.ts",
          `import { ${table}, integer } from "drizzle-orm/${module}"
export const customers = ${table}("customers", { id: integer("id").primaryKey() })
`
        )
      }

      await createMigration(version, dialect)
      const snapshot = JSON.parse(await readSnapshot())
      expect(snapshot).toHaveProperty(version === "1.0" ? "ddl" : "tables")

      const user = renameTable("user", database === "" ? {} : { plural: true })

      const columns: { name: string }[] =
        version === "1.0"
          ? snapshot.ddl.filter(
              (entity: Record<string, unknown>) =>
                entity.entityType === "columns" && entity.table === user
            )
          : Object.values(snapshot.tables[dialect === "sqlite" ? user : `public.${user}`].columns)

      expect(columns.at(-1)!.name).toBe("id")

      await rm(join(directory, "auth-schema.ts"))
      await write("auth.ts", withEverything(dialect, `${database}id: "integer", `))
      const missing = await run()
      expect(missing.code).toBe(1)

      expect(missing.output).toMatch(
        /^auth-schema\.ts doesn't exist, but migrations\/\w+\/\w*snapshot\.json has the tables from before\./
      )

      expect(missing.output).toContain(getError(allTables))
      await expect(read("auth-schema.ts")).rejects.toThrow("ENOENT")

      // One that is newer than the migrations doesn't hide them.
      expect((await run("--allow-removal")).code).toBe(0)
      const schema = await read("auth-schema.ts")
      const stale = await run()
      expect(stale.code).toBe(1)

      expect(stale.output).toMatch(
        /^migrations\/\w+\/\w*snapshot\.json has tables or columns that your config doesn't\./
      )

      expect(stale.output).toContain(getError(allTables))
      expect(await read("auth-schema.ts")).toBe(schema)

      await rm(join(directory, "auth-schema.ts"))
      await write("auth.ts", withEverything(dialect, database))
      expect((await run()).code).toBe(0)
    }
  )
})

// Someone can rename only some of them by hand.
test("protects user data whose names don't match the others", async () => {
  const camelCase = (text: string) => text.replace("dialect:", "camelCase: true, dialect:")

  const toSnakeCase = (text: string) =>
    text.replace(/"password(Hash|Salt)"/g, (name) =>
      name.replace(/[HS]/, (letter) => `_${letter.toLowerCase()}`)
    )

  await write("auth.ts", camelCase(withPasskeys()))
  expect((await run()).code).toBe(0)
  await runDrizzleKit(directory, "sqlite", "auth")

  const schema = toSnakeCase(await read("auth-schema.ts")).replace('"passkey"', '"passkeys"')
  expect(schema).toContain('"password_hash"')
  expect(schema).toContain('Table("passkeys"')
  await write("auth-schema.ts", schema)

  await write(
    "auth.ts",
    camelCase(withoutPasskeys()).replace(/ {2}password: .*\n/, "  signinCode: true,\n")
  )

  const { code, output } = await run()
  expect(code).toBe(1)
  expect(output).toMatch(/^Your config no longer needs password_hash, password_salt, passkey,/)
  expect(await read("auth-schema.ts")).toBe(schema)

  await rm(join(directory, "auth-schema.ts"))
  const [folder] = await readdir(join(directory, "migrations"))
  const file = `migrations/${folder}/snapshot.json`
  await write(file, toSnakeCase(await read(file)).replaceAll('"passkey"', '"notes"'))
  const missing = await run()
  expect(missing.code).toBe(1)
  expect(missing.output).toContain("Your config no longer needs password_hash, password_salt,")
  await expect(read("auth-schema.ts")).rejects.toThrow("ENOENT")
})

// Written like drizzle-kit does on Postgres, where every migration after the first one only has changes.
describe("the index of verifications", () => {
  const index = "verification_target_id_action_index"
  const error = "Your config no longer chooses the IDs of verifications"

  const toKey = (type: string, ...path: string[]) =>
    `${type}\0${JSON.stringify(["public", ...path])}`

  const createIndex = (table: string, name: string) => ({
    op: "create",
    row: { entityType: "indexes", schema: "public", table, name, isUnique: true }
  })

  const rename = (key: string, name: string) => ({ op: "rename", key, set: { name } })
  const drop = (key: string) => ({ op: "drop", key })

  async function writeHistory(...migrations: object[][]): Promise<void> {
    const toColumn = (table: string, name: string) => ({
      entityType: "columns",
      schema: "public",
      table,
      name,
      type: name === "id" ? "text" : "bigint"
    })

    const ddl = [
      toColumn("user", "created_at"),
      toColumn("user", "id"),
      toColumn("verification", "identity_verified"),
      toColumn("verification", "id"),
      toColumn("notes", "id")
    ]

    const header = { version: "8", dialect: "postgres" }
    await write("migrations/0/snapshot.json", JSON.stringify({ ...header, id: "0", ddl }))

    for (const [i, deltas] of migrations.entries()) {
      await write(
        `migrations/${i + 1}/snapshot.json`,
        JSON.stringify({ ...header, id: `${i + 1}`, prevIds: [`${i}`], deltas })
      )
    }
  }

  test.each<{ name: string; migrations: object[][]; plural?: boolean; found: boolean }>([
    { name: "created", migrations: [[createIndex("verification", index)]], found: true },
    {
      name: "changed",
      migrations: [
        [createIndex("verification", index)],
        [{ op: "alter", key: toKey("indexes", index), set: { where: null } }]
      ],
      found: true
    },
    {
      name: "dropped",
      migrations: [[createIndex("verification", index)], [drop(toKey("indexes", index))]],
      found: false
    },
    {
      name: "created again",
      migrations: [
        [createIndex("verification", index), drop(toKey("indexes", index))],
        [createIndex("verification", index)]
      ],
      found: true
    },
    {
      name: "renamed to something else",
      migrations: [
        [createIndex("verification", index)],
        [rename(toKey("indexes", index), "other_index")]
      ],
      found: false
    },
    {
      name: "renamed from something else",
      migrations: [
        [createIndex("verification", "other_index")],
        [rename(toKey("indexes", "other_index"), index)]
      ],
      found: true
    },
    {
      name: "on a table that was renamed",
      migrations: [
        [createIndex("verification", index)],
        [
          rename(toKey("tables", "verification"), "verifications"),
          rename(toKey("tables", "user"), "users")
        ]
      ],
      plural: true,
      found: true
    },
    {
      name: "on a table of the app",
      migrations: [[createIndex("notes", index)]],
      found: false
    },
    {
      name: "dropped with its table, which was created again",
      migrations: [
        [createIndex("verification", index)],
        [
          drop(toKey("tables", "verification")),
          {
            op: "create",
            row: {
              entityType: "columns",
              schema: "public",
              table: "verification",
              name: "identity_verified",
              type: "boolean"
            }
          }
        ]
      ],
      found: false
    }
  ])("is followed when it's $name", async ({ migrations, plural = false, found }) => {
    await writeHistory(...migrations)

    await write(
      "auth.ts",
      withPasskeys("{}", "postgresql").replace("dialect:", `plural: ${plural}, dialect:`)
    )

    const { code, output } = await run()
    expect(output.includes(error)).toBe(found)
    expect(code).toBe(found ? 1 : 0)
  })
})
