import { chmod, mkdir, readdir, rename, symlink } from "node:fs/promises"
import { join } from "node:path"
import { expect, test } from "vitest"
import { foundNothing } from "./helpers/cli"
import {
  directory,
  read,
  run,
  withoutPasskeys,
  withPasskeys,
  write
} from "./helpers/cli_migrations"
import { runDrizzleKit } from "./helpers/migrations"

const wrote = { code: 0, output: "Wrote auth-schema.ts" }
const wroteFirst = { code: 0, output: `Wrote auth-schema.ts${foundNothing}` }

test("only compares with the file it replaces", async () => {
  await write("auth.ts", withoutPasskeys())
  expect(await run()).toEqual(wroteFirst)
  const oldSchema = await read("auth-schema.ts")

  await write("auth.ts", withPasskeys())
  expect(await run()).toEqual(wrote)
  await runDrizzleKit(directory, "sqlite", "auth")

  // The documented check in CI compares with a copy of the schema that was deployed.
  const deployed = await read("auth-schema.ts")
  const copy = ["--output", "copy/auth-schema.ts"]
  await write("copy/auth-schema.ts", deployed)
  expect(await run(...copy)).toEqual({ code: 0, output: "Wrote copy/auth-schema.ts" })
  expect(await read("copy/auth-schema.ts")).toBe(deployed)

  // An old schema has nothing to lose, and neither does a missing one.
  await write("auth.ts", withoutPasskeys())
  await write("auth-schema.ts", oldSchema)
  expect(await run()).toEqual(wrote)
  const schema = await read("auth-schema.ts")
  await rename(join(directory, "auth-schema.ts"), join(directory, "moved.ts"))
  expect(await run()).toEqual(wroteFirst)
  expect(await read("auth-schema.ts")).toBe(schema)
  await rename(join(directory, "auth-schema.ts"), join(directory, "moved.ts"))
  expect(await run("--allow-removal")).toEqual(wroteFirst)

  // Only the deployed one shows what the next migration deletes.
  const { code, output } = await run(...copy)
  expect(code).toBe(1)
  expect(output).toMatch(/^Your config no longer needs passkey,/)
  expect(await read("copy/auth-schema.ts")).toBe(deployed)
  expect((await run(...copy, "--allow-removal")).code).toBe(0)
  expect(await read("copy/auth-schema.ts")).toBe(schema)
  expect(await runDrizzleKit(directory, "sqlite", "removal")).toMatch(/DROP TABLE .passkey./)
})

test("doesn't read other files, whatever is in them", async () => {
  await write("auth.ts", withoutPasskeys())
  await write("migrations/one/snapshot.json", "<<<<<<< HEAD")
  await write("migrations/two/snapshot.json", '{ "id": "a", "dialect": "sqlite", "ddl": [null] }')
  await write("migrations/three/snapshot.json", "")
  await chmod(join(directory, "migrations/three/snapshot.json"), 0)
  await write("drizzle.config.ts", 'export default { out: "./migrations" }')

  // Links can lead to nothing, to themselves or to a folder, and some folders can't be opened.
  await symlink("loop", join(directory, "loop"))
  await symlink("missing.ts", join(directory, ".#app.ts"))
  await symlink(".", join(directory, "itself"), "dir")
  await mkdir(join(directory, "links"))
  await symlink("auth.ts", join(directory, "links/auth.ts"))
  await mkdir(join(directory, "stats"))
  await symlink("../links", join(directory, "stats/auth.ts"), "dir")
  await write("data/postgres/file", "")
  await chmod(join(directory, "data/postgres"), 0)
  const result = await run()
  await chmod(join(directory, "data/postgres"), 0o700)
  expect(result).toEqual(wroteFirst)
})

// One has the name of our table with other names chosen, and the other one exactly ours.
test.each(["sqlite", "postgresql"] as const)(
  "tables of the app can look like ours on %s",
  async (dialect) => {
    const table = dialect === "sqlite" ? "sqliteTable" : "pgTable"
    const [blob, integer] = dialect === "sqlite" ? ["blob", "integer"] : ["bytea", "bigint"]
    const mode = dialect === "sqlite" ? "" : ', { mode: "number" }'

    const columns = `{
  id: text("id").primaryKey(),
  userId: text("user_id"),
  codeHash: ${blob}("code_hash"),
  createdAt: ${integer}("created_at"${mode})
}`

    await write(
      "app-schema.ts",
      `import { ${blob}, ${integer}, ${table}, text } from "drizzle-orm/${dialect === "sqlite" ? "sqlite" : "pg"}-core"
export const discounts = ${table}("recovery_codes", ${columns})
export const backups = ${table}("recovery_code", ${columns})
`
    )

    await write("auth.ts", withoutPasskeys(dialect))
    expect(await run()).toEqual(wroteFirst)

    const migration = await runDrizzleKit(directory, dialect, "both", "./*-schema.ts")
    expect(migration).toContain("recovery_codes")
    expect(migration).toContain("verification")

    expect(await run()).toEqual(wrote)
    await rename(join(directory, "auth-schema.ts"), join(directory, "moved"))
    expect(await run()).toEqual(wroteFirst)
    expect(await runDrizzleKit(directory, dialect, "nothing", "./*-schema.ts")).toBe("")
    expect(await readdir(join(directory, "migrations"))).toHaveLength(1)
  }
)

// Tables that were renamed by hand, or that another config wrote.
test.each(["passkeys", "recovery_codes", "recoveryCodes", "recoveryCode"])(
  "still finds %s next to tables with other names",
  async (name) => {
    await write("auth.ts", withPasskeys("{ allowPasskeyOnly: true }"))
    expect(await run()).toEqual(wroteFirst)
    const original = name === "passkeys" ? "passkey" : "recovery_code"
    const schema = await read("auth-schema.ts")
    const renamed = schema.replace(`Table("${original}"`, `Table("${name}"`)
    expect(renamed).not.toBe(schema)
    await write("auth-schema.ts", renamed)

    await write("auth.ts", withoutPasskeys())
    const { code, output } = await run()
    expect(code).toBe(1)
    expect(output).toContain("Your config no longer needs passkey, recovery_code, passkey_only,")
    expect(await read("auth-schema.ts")).toBe(renamed)
  }
)
