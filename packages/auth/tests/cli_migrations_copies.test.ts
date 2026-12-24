import { cp, rename, rm } from "node:fs/promises"
import { join } from "node:path"
import { beforeEach, describe, expect, test } from "vitest"
import { copyHistory } from "./helpers/cli_histories"
import {
  directory,
  read,
  run,
  withoutPasskeys,
  withPasskeys,
  write
} from "./helpers/cli_migrations"
import { runDrizzleKit } from "./helpers/migrations"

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
