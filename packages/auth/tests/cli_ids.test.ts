import { rm } from "node:fs/promises"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import type { Dialect } from "../src/database_names"
import { directory, read, run, withPasskeys, write } from "./helpers/cli_migrations"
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
      `Your config changes the type of the IDs of session (text to ${type}). The next migration would fail, or delete the records that refer to them. To keep everyone's accounts, change id in database back. If your database is empty, run this again with --allow-removal to write a schema with the new types. That skips every other check too, and this error doesn't list what else would be removed.`
    )

    expect(await read("auth-schema.ts")).toBe(schema)
    // Formatters break the lines.
    await write("auth-schema.ts", schema.replace(/Table\("session", \{\n/, 'Table(\n"session",\n{'))
    expect((await run()).code).toBe(1)
    expect((await run("--allow-removal")).code).toBe(0)

    await write("auth.ts", withPasskeys("{}", dialect))
    expect((await run()).output).toContain(`session (${type} to text)`)
  })

  test.each([
    { name: "their usual names", database: "" },
    { name: "other names", database: "plural: true, camelCase: true, " }
  ])("finds the IDs of all tables with $name after other columns", async ({ database }) => {
    const getConfig = (id: string) =>
      withPasskeys("{ allowPasskeyOnly: true }", dialect)
        .replace("dialect:", `${database}${id}dialect:`)
        .replace("password: {", "password: { twoFactor: { emailAddress: true },")
        .replace("  rateLimit:", "  oauth: { acme: provider },\n  rateLimit:")

    await write("auth.ts", getConfig(""))
    expect((await run()).code).toBe(0)
    const generated = await read("auth-schema.ts")

    // The first table only has another column in front, and the others have theirs last.
    const schema = `${generated}// See sqliteTable("users") or pgTable("user") above.\n`
      .replace(/^( {2}id: .*\n)( {2}emailAddress: .*\n)/m, "$2$1")
      .replace(/(\{\n)( {2}id: .*),\n([^]*?)\n(?=\})/g, "$1$3,\n$2\n")

    expect(schema).not.toMatch(/\{\n {2}id: /)
    expect(schema.match(/^ {2}id: .*\n\}/gm)).toHaveLength(6)
    await write("auth-schema.ts", schema)

    await write("auth.ts", getConfig('id: "integer", '))
    const { code, output } = await run()
    expect(code).toBe(1)
    const type = dialect === "sqlite" ? "integer" : "bigint"

    const tables = [
      "user",
      "session",
      "verification",
      "passkey",
      "oauthAccount",
      "twoFactor",
      "recoveryCode"
    ]

    expect(output).toContain(
      `changes the type of the IDs of ${tables.map((table) => `${table} (text to ${type})`).join(", ")}.`
    )

    expect(await read("auth-schema.ts")).toBe(schema)

    // The same types in another order are nothing new.
    await write("auth.ts", getConfig(""))
    expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
    expect(await read("auth-schema.ts")).toBe(generated)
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

    const both = `Your config no longer needs username, display_username, and the next migration would delete that data. To keep it, add username back, with enabled: false to keep it turned off. To delete only some of it, first restore the settings for the rest, and run this again without --allow-removal until it only names what you want to delete. To delete all of it, run this again with --allow-removal, but not yet. That skips every removal check at once and writes a schema without it. Review the schema and the next migration, because applying that permanently deletes the data. ${error}`
    expect(await run()).toMatchObject({ code: 1, output: both })
    expect(await read("auth-schema.ts")).toBe(schema)

    // Each on its own says only what it's about.
    await write("auth.ts", withUsername(withPasskeys("{}", dialect)))
    expect(await run()).toMatchObject({ code: 1, output: error })
    await write("auth.ts", withId(throwing, dialect))

    expect((await run()).output).toMatch(
      /with --allow-removal\. That skips .* permanently deletes the data\.$/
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

    await write("auth.ts", withId(`{ verification: ${throwing} }`, dialect))
    expect((await run()).code).toBe(0)
    const schema = await read("auth-schema.ts")
    await runDrizzleKit(directory, dialect, "text")
    await write("auth.ts", withId(`{ user: ${throwing} }`, dialect))
    expect(await run()).toMatchObject({ code: 1, output: error })
    expect(await read("auth-schema.ts")).toBe(schema)

    expect((await run("--allow-removal")).code).toBe(0)
    expect(await read("auth-schema.ts")).toBe(before)
    expect(await runDrizzleKit(directory, dialect, "random_again")).toMatch(/DROP INDEX/)

    // With other names too.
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

test.each([
  ['"serial"', `database.id must be "integer", "uuid", a function`],
  ['{ users: "integer" }', "database.id has no table 'users'"],
  // It could be "integer", which needs other columns.
  ["env.ID", "database.id comes from a binding that is missing here"],
  ["{ user: env.ID }", "database.id comes from a binding that is missing here"]
])("refuses %s", async (id, error) => {
  await write("auth.ts", withId(id, "sqlite"))
  const { code, output } = await run()
  expect(code).toBe(1)
  expect(output).toContain(error)
})
