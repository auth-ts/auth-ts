import { readdir, rename, rm } from "node:fs/promises"
import { join } from "node:path"
import { expect, test } from "vitest"
import type { Dialect } from "../src/database_names"
import { copyHistory } from "./helpers/cli_histories"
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
        "  signinCode: { emailAddress: true },\n"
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
