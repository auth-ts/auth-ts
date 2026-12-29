import { rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import type { Dialect } from "../src/database_names"
import { copyHistory } from "./helpers/cli_histories"
import { directory, expectCompared, read, run, withPasskeys, write } from "./helpers/cli_migrations"
import { runDrizzleKit } from "./helpers/migrations"

const withId = (id: string, dialect: Dialect): string =>
  withPasskeys("{}", dialect).replace("dialect:", `id: ${id}, dialect:`)

const throwing = `() => { throw new Error("made an ID") }`

const userIds: Record<Dialect, Record<string, string>> = {
  sqlite: {
    '"integer"': 'integer("id").notNull().primaryKey({ autoIncrement: true })',
    '"uuid"': 'text("id").notNull()',
    [throwing]: 'text("id").notNull()',
    [`{ type: "uuid", generate: ${throwing} }`]: 'text("id").notNull()'
  },
  postgresql: {
    '"integer"':
      'bigint("id", { mode: "bigint" }).notNull().primaryKey().generatedAlwaysAsIdentity()',
    '"uuid"': 'uuid("id").notNull().primaryKey().defaultRandom()',
    [throwing]: 'text("id").notNull().primaryKey()',
    [`{ type: "uuid", generate: ${throwing} }`]: 'uuid("id").notNull().primaryKey()'
  }
}

describe.each(["sqlite", "postgresql"] as const)("on %s", (dialect) => {
  test.each(Object.entries(userIds[dialect]))(
    "writes the type of the IDs for %s, without making any",
    async (id, column) => {
      await write("auth.ts", withId(id, dialect))
      expect(await run()).toMatchObject({ code: 0 })
      const schema = await read("auth-schema.ts")
      expect(schema.match(/ {2}id: (.*),\n/)![1]).toBe(column)
      expect(schema.split(`id: ${column}`)).toHaveLength(5)
      expect(await run()).toMatchObject({ code: 0, output: "Wrote auth-schema.ts" })
      expect(await read("auth-schema.ts")).toBe(schema)
    }
  )

  test("only changes the type of the IDs when asked", async () => {
    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).code).toBe(0)
    const schema = await read("auth-schema.ts")
    const type = dialect === "sqlite" ? "integer" : "bigint"

    await write("auth.ts", withId('{ session: "integer" }', dialect))
    const { code, output } = await run()
    expect(code).toBe(1)

    expect(output).toBe(
      `Your config changes the type of the IDs of session (text to ${type}). The next migration would fail, or delete the records that refer to them. To keep everyone's accounts, change id in database back. If your database is empty, run this again with --allow-removal to write a schema with the new types.`
    )

    expect(await read("auth-schema.ts")).toBe(schema)
    // Formatters break the lines.
    await write("auth-schema.ts", schema.replace(/Table\("session", \{\n/, 'Table(\n"session",\n{'))
    expect((await run()).code).toBe(1)
    expect((await run("--allow-removal")).code).toBe(0)

    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).output).toContain(`session (${type} to text)`)
  })

  test("keeps random strings when the next IDs are other text", async () => {
    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).code).toBe(0)
    const before = await read("auth-schema.ts")
    await write("auth.ts", withId(throwing, dialect))
    expect((await run()).code).toBe(0)
    const after = await read("auth-schema.ts")
    expect(after).toContain('uniqueIndex("verification_target_id_action_index")')
    // Nothing else changes.
    expect(after.match(/ {2}\w+: .*/g)).toEqual(before.match(/ {2}\w+: .*/g))
  })

  const error =
    "Your config no longer chooses the IDs of verifications, and the next migration would delete an index that unfinished sign-ups and identity checks still need. Deploy your app first, and keep the tables as they are. An hour after the last server with the old config has stopped, run this again with --allow-removal to write a schema without the index, and apply the next migration."

  test("says when the index is still needed if it removes something else too", async () => {
    const withUsername = (config: string) =>
      config.replace("  rateLimit:", "  username: {},\n  rateLimit:")

    await write("auth.ts", withUsername(withId(throwing, dialect)))
    expect((await run()).code).toBe(0)
    const schema = await read("auth-schema.ts")
    expect(schema).toContain('"username"')
    await runDrizzleKit(directory, dialect, "both")
    await write("auth.ts", withPasskeys("{}", dialect))

    const both = `Your config no longer needs username, display_username, and the next migration would delete that data. To keep it, add username back, with enabled: false to keep it turned off. To delete it, run this again with --allow-removal, but not yet. That writes a schema without it, and applying the next migration then permanently deletes the data. ${error}`
    expect(await run()).toMatchObject({ code: 1, output: both })
    expect(await read("auth-schema.ts")).toBe(schema)

    // Also from the migrations.
    await rm(join(directory, "auth-schema.ts"))
    expect((await run()).output).toContain(both)

    // Each on its own says only what it's about.
    await write("auth-schema.ts", schema)
    await write("auth.ts", withUsername(withPasskeys("{}", dialect)))
    expect(await run()).toMatchObject({ code: 1, output: error })
    await write("auth.ts", withId(throwing, dialect))

    expect((await run()).output).toMatch(
      /with --allow-removal\. That writes .* permanently deletes the data\.$/
    )

    expect((await run()).output).not.toContain("not yet")

    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run("--allow-removal")).code).toBe(0)
  })

  test("keeps the index for codes until asked", async () => {
    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).code).toBe(0)
    const before = await read("auth-schema.ts")
    await runDrizzleKit(directory, dialect, "random")

    // With other names too, and in the migrations that only store what changed.
    await write("auth.ts", withId(`{ verification: ${throwing} }`, dialect))
    expect((await run()).code).toBe(0)
    const schema = await read("auth-schema.ts")
    await runDrizzleKit(directory, dialect, "text")
    await write("auth.ts", withId(`{ user: ${throwing} }`, dialect))
    expect(await run()).toMatchObject({ code: 1, output: error })
    expect(await read("auth-schema.ts")).toBe(schema)

    await rm(join(directory, "auth-schema.ts"))
    const { code, output } = await run()
    expect(code).toBe(1)
    expect(output).toContain(`snapshot.json has the tables from before. ${error}`)

    expect((await run("--allow-removal")).code).toBe(0)
    expect(await read("auth-schema.ts")).toBe(before)
    await runDrizzleKit(directory, dialect, "random_again")
    await rm(join(directory, "auth-schema.ts"))
    await expectCompared(run())

    await write(
      "auth.ts",
      withId(throwing, dialect).replace("dialect:", "plural: true, camelCase: true, dialect:")
    )

    expect((await run("--allow-removal")).code).toBe(0)

    await write(
      "auth.ts",
      withPasskeys("{}", dialect).replace("dialect:", "plural: true, camelCase: true, dialect:")
    )

    expect((await run()).output).toContain(error)
  })

  test("finds the type of the IDs in migrations", async () => {
    await copyHistory("migrations", dialect)
    await write("auth.ts", withPasskeys("{}", dialect))
    await expectCompared(run())
    await rm(join(directory, "auth-schema.ts"))

    await write("auth.ts", withId('"integer"', dialect))
    const type = dialect === "sqlite" ? "integer" : "bigint"
    const { code, output } = await run()
    expect(code).toBe(1)
    expect(output).toMatch(/migrations\/\w+\/snapshot\.json has the tables from before/)

    expect(output).toContain(
      `changes the type of the IDs of user (text to ${type}), session (text to ${type}), verification (text to ${type}), passkey (text to ${type}).`
    )

    // On Postgres, the next one only stores what changed.
    expect((await run("--allow-removal")).code).toBe(0)
    await runDrizzleKit(directory, dialect, "integers")
    await rm(join(directory, "auth-schema.ts"))
    await expectCompared(run())
    await rm(join(directory, "auth-schema.ts"))

    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).output).toContain(`user (${type} to text)`)
  })
})

test("keeps what passkeys find their user by", async () => {
  const uuids = `{ type: "uuid", generate: () => crypto.randomUUID() }`
  await write("auth.ts", withId(uuids, "postgresql"))
  expect((await run()).code).toBe(0)
  await write("auth.ts", withId('{ default: "uuid" }', "postgresql"))
  expect((await run()).code).toBe(0)
  expect(await read("auth-schema.ts")).toContain('"webauthn_user_handle"')

  await write("auth.ts", withId(uuids, "postgresql"))
  const { code, output } = await run()
  expect(code).toBe(1)

  expect(output).toContain(
    "Your config no longer needs webauthn_user_handle, and the next migration would delete that data. To keep it, change id in database back for the users."
  )

  expect((await run("--allow-removal")).code).toBe(0)
})

test("compares nothing with snapshots that leave out the types", async () => {
  await write("auth.ts", withId('"integer"', "sqlite"))
  const columns = { id: { name: "id" }, identity_verified: { name: "identity_verified" } }

  await write("drizzle/meta/0000_snapshot.json", "")

  await writeFile(
    join(directory, "drizzle/meta/0000_snapshot.json"),
    JSON.stringify({
      version: "6",
      dialect: "sqlite",
      id: "first",
      tables: {
        user: { name: "user", columns: { ...columns, created_at: { name: "created_at" } } },
        verification: { name: "verification", columns }
      }
    })
  )

  expect((await run()).code).toBe(0)
})

test("has the same IDs as the app, which reads the option once", async () => {
  await write(
    "auth.ts",
    `import { createAuth } from "@auth-ts/auth"
const send = async () => {}
let reads = 0

export const auth = createAuth({
  database: {
    db: { all: send, run: send, transaction: send },
    id: {
      get user() {
        if (++reads > 1) throw new Error("read it again")
        return "integer"
      }
    }
  },
  emailAddress: { sendCode: send },
  password: true
})

if (reads !== 1) throw new Error(\`read it \${reads} times\`)
// It has the methods that a config can use.
if (typeof auth.handleRequest !== "function") throw new Error("no methods")
`
  )

  expect(await run()).toMatchObject({ code: 0 })
  expect(await read("auth-schema.ts")).toContain(userIds.sqlite['"integer"']!)
})

test.each(["env.ID", "{ user: env.ID }", '{ default: env.ID || "integer" }'])(
  "asks for %s, because a binding could be any kind",
  async (id) => {
    const worker = 'import { env } from "cloudflare:workers"\n'
    const direct = withId(id, "sqlite")

    const inOptions = `${worker}import { createAuth } from "@auth-ts/auth"
const send = async () => {}
export const auth = createAuth({
  database: { db: { all: send, run: send, transaction: send }, id: ${id} },
  emailAddress: { sendCode: send },
  password: true
})`

    for (const source of [
      direct.includes("cloudflare:workers") ? direct : worker + direct,
      inOptions
    ]) {
      await write("auth.ts", source)
      const { code, output } = await run()
      expect(output).toContain("database.id comes from a binding that is missing here")
      expect(code).toBe(1)
    }
  }
)

test.each([
  ['"serial"', `database.id must be "integer", "uuid", a function`],
  ['{ users: "integer" }', "database.id has no table 'users'"]
])("refuses %s", async (id, error) => {
  await write("auth.ts", withId(id, "sqlite"))
  const { code, output } = await run()
  expect(code).toBe(1)
  expect(output).toContain(error)
})
