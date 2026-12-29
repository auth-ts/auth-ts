import { cp, readdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { type Dialect, renameTable } from "../src/database_names"
import {
  directory,
  expectCompared,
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
    for (const name of await readdir(directory)) {
      if (name === "migrations" || name.endsWith("-schema.ts")) {
        await cp(join(directory, name), join(app, name), { recursive: true })
      }
    }

    const parameters = [`--dialect=${dialect}`, "--schema=./*-schema.ts", "--out=./migrations"]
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

describe.each(["sqlite", "postgresql"] as const)(
  "tables that were renamed by hand on %s",
  (dialect) => {
    const getConfig = (database: string, options = "") =>
      withoutPasskeys(dialect)
        .replace("dialect:", `${database}dialect:`)
        .replace("  rateLimit:", `${options}  rateLimit:`)

    test.each([
      {
        version: "0.45",
        database: "",
        passkey: "passkeys",
        oauthAccount: "oauthAccounts",
        publicKey: "cosePublicKey"
      },
      {
        version: "1.0",
        database: "",
        passkey: "passkeys",
        oauthAccount: "oauthAccounts",
        publicKey: "cosePublicKey"
      },
      {
        version: "0.45",
        database: names,
        passkey: "passkey",
        oauthAccount: "oauth_account",
        publicKey: "cose_public_key"
      },
      {
        version: "1.0",
        database: names,
        passkey: "passkey",
        oauthAccount: "oauth_account",
        publicKey: "cose_public_key"
      }
    ] as const)(
      "are protected in a snapshot of Drizzle $version with $passkey and $oauthAccount",
      async ({ version, database, passkey, oauthAccount, publicKey }) => {
        const withBoth = getConfig(database, "  passkey: {},\n  oauth: { acme: provider },\n")
        const withoutBoth = getConfig(database)
        await write("auth.ts", withBoth)
        expect((await run()).code).toBe(0)

        const schema = (await read("auth-schema.ts"))
          .replace(/Table\("passkeys?"/, `Table("${passkey}"`)
          .replace(/Table\("oauth(_a|A)ccounts?"/, `Table("${oauthAccount}"`)
          // One of the columns too.
          .replace(/"cose(_p|P)ublic(_k|K)ey"/g, `"${publicKey}"`)

        expect(schema).toContain(`Table("${passkey}"`)
        expect(schema).toContain(`Table("${oauthAccount}"`)
        await write("auth-schema.ts", schema)
        await createMigration(version, dialect)
        await rm(join(directory, "auth-schema.ts"))

        await write("auth.ts", withoutBoth)
        const { code, output } = await run()
        expect(code).toBe(1)
        expect(output).toMatch(/^auth-schema\.ts doesn't exist, but migrations\//)
        expect(output).toContain("Your config no longer needs oauth_account, passkey, and the next")
        await expect(read("auth-schema.ts")).rejects.toThrow("ENOENT")
      }
    )

    test("are protected when the config still needs them, or the schema is outdated", async () => {
      const getTwoFactor = (options: string) =>
        getConfig("").replace(
          "password: {",
          `password: { twoFactor: { emailAddress: true${options} },`
        )

      const withKeys = getTwoFactor(`, totp: { issuer: "a", encryptionKey: "${"a".repeat(32)}" }`)
      await write("auth.ts", getConfig(""))
      expect((await run()).code).toBe(0)
      const oldSchema = await read("auth-schema.ts")

      await write("auth.ts", withKeys)
      expect((await run()).code).toBe(0)

      const schema = (await read("auth-schema.ts"))
        .replace('Table("two_factor"', 'Table("twoFactors"')
        .replace('"last_used_time_step"', '"lastUsedTimeStep"')

      await write("auth-schema.ts", schema)

      const renamed =
        "Your config doesn't have the names twoFactors (two_factor), twoFactors.lastUsedTimeStep (last_used_time_step)."

      const current = await run()
      expect(current.code).toBe(1)
      expect(current.output).toContain(renamed)
      expect(await read("auth-schema.ts")).toBe(schema)
      await createMigration("1.0", dialect)

      await write("auth-schema.ts", oldSchema)
      const stale = await run()
      expect(stale.code).toBe(1)
      expect(stale.output).toMatch(/^migrations\/\S+snapshot\.json has tables or columns/)
      expect(stale.output).toContain(renamed)

      await write("auth.ts", getConfig(""))
      const removed = await run()
      expect(removed.code).toBe(1)

      expect(removed.output).toContain(
        "no longer needs recovery_code, two_factor_enabled, two_factor, two_factor.key"
      )

      expect(await read("auth-schema.ts")).toBe(oldSchema)

      expect(await run("--allow-removal")).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
    })

    test.each(["0.45", "1.0"] as const)(
      "don't hide a column with the usual name in another table, in Drizzle %s",
      async (version) => {
        await write("auth.ts", getConfig("", "  passkey: {},\n"))
        expect((await run()).code).toBe(0)

        const schema = (await read("auth-schema.ts")).replace(
          /(Table\("passkey", \{[^]*?)"user_id"/,
          '$1"userId"'
        )

        expect(schema).toContain('"userId"')
        expect(schema).toContain('"user_id"')
        await write("auth-schema.ts", schema)
        const error = "Your config doesn't have the names passkey.userId (user_id)."

        const current = await run()
        expect(current.code).toBe(1)
        expect(current.output).toContain(error)
        expect(await read("auth-schema.ts")).toBe(schema)

        await createMigration(version, dialect)
        await rm(join(directory, "auth-schema.ts"))
        const missing = await run()
        expect(missing.code).toBe(1)
        expect(missing.output).toContain(error)
        await expect(read("auth-schema.ts")).rejects.toThrow("ENOENT")
      }
    )

    // A formatter can put the keys in quotes, and they look like the names from the config then.
    test("don't hide a column behind its key", async () => {
      await write(
        "auth.ts",
        getConfig("camelCase: true, ", "  passkey: { allowPasskeyOnly: true },\n")
      )

      expect((await run()).code).toBe(0)

      const quoted = (await read("auth-schema.ts")).replace(/^( +)(\w+): /gm, '$1"$2": ')
      expect(quoted).toContain('"userId": text("userId")')
      await write("auth-schema.ts", quoted)
      expect((await run()).code).toBe(0)

      for (const comment of ["", '/* was "userId" */ ', "// The old name\n"]) {
        const schema = quoted.replace(
          /(Table\("passkey", \{[^]*?"userId": )(text\()"userId"\)/,
          `$1${comment}$2${comment}"user_id")`
        )

        expect(schema).toContain(`text(${comment}"user_id")`)
        await write("auth-schema.ts", schema)
        const { code, output } = await run()
        expect(code).toBe(1)
        expect(output).toContain("Your config doesn't have the names passkey.user_id (userId).")
      }

      // Without a name of its own, a column has the one of its key.
      const inferred = `${quoted
        .replace(/("passkeyOnly": \w+\()"passkeyOnly"(, )?/, "$1")
        // This isn't the start of a comment.
        .replace('text("name")', 'text("name").default("/*")')}// */\n`

      expect(inferred).toMatch(/"passkeyOnly": \w+\([^"]/)
      expect(inferred).toContain('default("/*")')
      await write("auth-schema.ts", inferred)
      await write("auth.ts", getConfig("camelCase: true, ", "  passkey: {},\n"))
      const removed = await run()
      expect(removed.code).toBe(1)
      expect(removed.output).toMatch(/^Your config no longer needs [^.]*\bpasskey_only\b/)
    })

    // --allow-removal skips all of it, so someone who can lose the sessions has to know the rest.
    test("don't hide what else the next migration would delete", async () => {
      const withSessions = async (config: string) => {
        await write("auth.ts", config)
        expect((await run("--allow-removal")).code).toBe(0)
        const schema = await read("auth-schema.ts")
        await write("auth-schema.ts", schema.replace('Table("session"', 'Table("sessions"'))
      }

      const renamed =
        /^Your config doesn't have the names sessions \(session\)\. .* If you can lose it, run this again with --allow-removal, but only after you read the rest, because that skips all of it\.\n/

      await withSessions(getConfig("", "  passkey: { allowPasskeyOnly: true },\n"))
      await write("auth.ts", getConfig(""))
      const removed = await run()
      expect(removed.code).toBe(1)
      expect(removed.output).toMatch(renamed)

      expect(removed.output).toContain(
        "Your config no longer needs passkey, recovery_code, passkey_only,"
      )

      expect(removed.output).toContain("Accounts that only allow passkeys could then be opened")

      await write(
        "auth.ts",
        getConfig('id: { user: "integer" }, ', "  passkey: { allowPasskeyOnly: true },\n")
      )

      const changed = await run()
      expect(changed.output).toMatch(renamed)
      expect(changed.output).toContain("Your config changes the type of the IDs of user (text to ")

      await withSessions(getConfig("id: () => crypto.randomUUID(), "))
      await write("auth.ts", getConfig(""))
      const withoutIndex = await run()
      expect(withoutIndex.output).toMatch(renamed)

      expect(withoutIndex.output).toContain(
        "Your config no longer chooses the IDs of verifications"
      )
    })

    test("are found next to a table of the app that has their name", async () => {
      await write("auth.ts", getConfig("", "  passkey: {},\n"))
      expect((await run()).code).toBe(0)
      const schema = await read("auth-schema.ts")
      await write("auth-schema.ts", schema.replace('Table("passkey"', 'Table("passkeys"'))
      const [table, module] = dialect === "sqlite" ? ["sqliteTable", "sqlite"] : ["pgTable", "pg"]

      await write(
        "app-schema.ts",
        `import { ${table}, text } from "drizzle-orm/${module}-core"
export const notes = ${table}("passkey", { id: text("id").primaryKey() })
`
      )

      await createMigration("1.0", dialect)
      await rm(join(directory, "auth-schema.ts"))
      const { code, output } = await run()
      expect(code).toBe(1)
      expect(output).toContain("Your config doesn't have the names passkeys (passkey).")
    })

    test("aren't hidden by one of the app that looks the same", async () => {
      const getTwoFactor = (options: string) =>
        getConfig("").replace(
          "password: {",
          `password: { twoFactor: { emailAddress: true${options} },`
        )

      const totp = `, totp: { issuer: "a", encryptionKey: "${"a".repeat(32)}" }`
      await write("auth.ts", getTwoFactor(totp))
      expect((await run()).code).toBe(0)
      const schema = await read("auth-schema.ts")
      await write("auth-schema.ts", schema.replace('Table("two_factor"', 'Table("twoFactors"'))
      const [table, module] = dialect === "sqlite" ? ["sqliteTable", "sqlite"] : ["pgTable", "pg"]

      await write(
        "app-schema.ts",
        `import { ${table}, integer, text, uniqueIndex } from "drizzle-orm/${module}-core"
export const legacy = ${table}("two_factor", { id: text("id").primaryKey(), userId: text("user_id"), method: text("method"), createdAt: integer("created_at") }, (table) => [uniqueIndex("twoFactorUserIdMethodIndex").on(table.userId, table.method)])
`
      )

      await createMigration("1.0", dialect)
      await rm(join(directory, "auth-schema.ts"))

      for (const options of [totp, ""]) {
        await write("auth.ts", getTwoFactor(options))
        const { code, output } = await run()
        expect(code).toBe(1)
        expect(output).toContain("Your config doesn't have the names twoFactors (two_factor).")

        expect(output.includes("Your config no longer needs two_factor.key, and")).toBe(
          options === ""
        )
      }
    })

    test("don't include one of the app that looks like the one of the users", async () => {
      await write("auth.ts", getConfig("plural: true, "))
      expect((await run()).code).toBe(0)
      const schema = await read("auth-schema.ts")
      expect(schema).toContain('"users_email_address_index"')

      // Someone can have an index of their own instead of ours.
      await write(
        "auth-schema.ts",
        schema.replace("users_email_address_index", "users_email_index")
      )

      const [table, module] = dialect === "sqlite" ? ["sqliteTable", "sqlite"] : ["pgTable", "pg"]

      await write(
        "app-schema.ts",
        `import { ${table}, integer, text, uniqueIndex } from "drizzle-orm/${module}-core"
export const people = ${table}("user", { id: text("id").primaryKey(), name: text("name"), picture: text("picture"), username: text("username"), createdAt: integer("created_at"), updatedAt: integer("updated_at") }, (table) => [uniqueIndex("user_username_index").on(table.username)])
`
      )

      await createMigration("1.0", dialect)
      expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })

      await rm(join(directory, "auth-schema.ts"))
      await write("auth.ts", getConfig(""))
      const { code, output } = await run()
      expect(code).toBe(1)
      expect(output).toContain("change plural and camelCase in database back")
    })

    test("don't hide that the config has other names for the columns", async () => {
      await write("auth.ts", getConfig("camelCase: true, ", "  passkey: {},\n"))
      expect((await run()).code).toBe(0)

      const schema = (await read("auth-schema.ts"))
        .replace('Table("passkey"', 'Table("passkeys"')
        .replace('"identityVerified"', '"identity_verified"')

      await write("auth-schema.ts", schema)
      await createMigration("1.0", dialect)
      await rm(join(directory, "auth-schema.ts"))

      await write("auth.ts", getConfig("", "  passkey: {},\n"))
      const { code, output } = await run()
      expect(code).toBe(1)
      expect(output).toContain("change plural and camelCase in database back")
    })

    test("are protected when the one of the users has another name", async () => {
      await write("auth.ts", getConfig(""))
      expect((await run()).code).toBe(0)
      const schema = await read("auth-schema.ts")
      await write("auth-schema.ts", schema.replace('Table("user"', 'Table("users"'))
      await createMigration("1.0", dialect)

      for (const [plural, error] of [
        [false, "change plural and camelCase in database back"],
        [
          true,
          "Your config doesn't have the names session (sessions), verification (verifications)."
        ]
      ] as const) {
        await rm(join(directory, "auth-schema.ts"), { force: true })
        await write("auth.ts", getConfig(`plural: ${plural}, `))
        const { code, output } = await run()
        expect(code).toBe(1)
        expect(output).toContain(error)
      }
    })

    test.each(["0.45", "1.0"] as const)(
      "aren't confused with tables of the app that have the same columns, in Drizzle %s",
      async (version) => {
        const twoFactor = getConfig("").replace(
          "password: {",
          "password: { twoFactor: { emailAddress: true },"
        )

        await write("auth.ts", getConfig(""))
        expect((await run()).code).toBe(0)
        const oldSchema = await read("auth-schema.ts")
        const [table, module] = dialect === "sqlite" ? ["sqliteTable", "sqlite"] : ["pgTable", "pg"]

        const appTables = {
          passkeys: [
            "user_id",
            "webauthn_credential_id",
            "webauthn_authenticator_id",
            "cose_public_key",
            "name",
            "created_at"
          ],
          oauth_accounts: [
            "user_id",
            "provider",
            "provider_user_id",
            "label",
            "access_token",
            "refresh_token",
            "access_token_expires_at",
            "refresh_lock_expires_at",
            "created_at"
          ],
          two_factors: ["user_id", "method", "created_at"],
          recovery_codes: ["user_id", "code_hash", "created_at"],
          rate_limits: ["key", "count", "reset_at"]
        }

        await write(
          "app-schema.ts",
          `import { ${table}, integer, text } from "drizzle-orm/${module}-core"
${Object.entries(appTables)
  .map(
    ([name, columns]) =>
      `export const ${name} = ${table}("${name}", { id: text("id").primaryKey(), ${columns.map((column) => `${column}: ${name === "recovery_codes" && column === "created_at" ? "integer" : "text"}("${column}")`).join(", ")} })\n`
  )
  .join("")}`
        )

        await createMigration(version, dialect)
        expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
        await rm(join(directory, "auth-schema.ts"))
        expect((await run()).code).toBe(0)

        // Ours are new here, and the app's don't look like renamed ones.
        await write("auth.ts", twoFactor.replace('"memory"', '"database"'))
        expect(await run()).toEqual({ code: 0, output: "Wrote auth-schema.ts" })

        const schema = (await read("auth-schema.ts"))
          .replace('Table("two_factor"', 'Table("twoFactors"')
          .replace('Table("recovery_code"', 'Table("recoveryCodes"')

        expect(schema).toContain('Table("twoFactors"')
        expect(schema).toContain('Table("recoveryCodes"')
        await write("auth-schema.ts", schema)
        await createMigration(version, dialect)

        await write("auth-schema.ts", oldSchema)
        const stale = await run()
        expect(stale.code).toBe(1)

        expect(stale.output).toContain(
          "Your config doesn't have the names twoFactors (two_factor), recoveryCodes (recovery_code)."
        )

        expect(await read("auth-schema.ts")).toBe(oldSchema)

        await write("auth.ts", getConfig(""))
        await rm(join(directory, "auth-schema.ts"))

        const error = "recovery_code, two_factor_enabled, two_factor, and the next migration"

        const missing = await run()
        expect(missing.code).toBe(1)
        expect(missing.output).toContain(error)
        await expect(read("auth-schema.ts")).rejects.toThrow("ENOENT")

        const files = await readdir(join(directory, "migrations"), { recursive: true })

        // Columns can have the other names of these types, or none in a snapshot that leaves them out.
        for (const types of [{ integer: "int", bigint: "int8" }, null]) {
          for (const file of files.filter((file) => file.endsWith("snapshot.json"))) {
            const snapshot = JSON.parse(await read(join("migrations", file)))

            await write(
              join("migrations", file),
              JSON.stringify(snapshot, (key, value) =>
                key === "type"
                  ? types === null
                    ? undefined
                    : (types[value as "integer"] ?? value)
                  : value
              )
            )
          }

          const { code, output } = await run()
          expect(code).toBe(1)
          expect(output).toContain(error)
        }
      }
    )

    test("aren't confused with tables of the app", async () => {
      await write("auth.ts", getConfig(""))
      expect((await run()).code).toBe(0)
      const [table, module] = dialect === "sqlite" ? ["sqliteTable", "sqlite"] : ["pgTable", "pg"]

      // With some of the same columns, but not all that ours always have.
      await write(
        "app-schema.ts",
        `import { ${table}, text } from "drizzle-orm/${module}-core"
const columns = { id: text("id").primaryKey(), userId: text("user_id"), name: text("name"), username: text("username"), createdAt: text("created_at") }
export const appUsers = ${table}("users", columns)
export const passkeys = ${table}("passkeys", columns)
export const oauthAccounts = ${table}("oauthAccounts", columns)
export const recoveryCodes = ${table}("recovery_codes", columns)
export const twoFactors = ${table}("twoFactors", columns)
`
      )

      await createMigration("1.0", dialect)
      await rm(join(directory, "auth-schema.ts"))
      await expectCompared(run())
    })
  }
)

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
