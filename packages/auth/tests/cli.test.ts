import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { describe, expect, test as baseTest } from "vitest"
import { generateDrizzleSchema } from "../src/schema"
import { config, foundNothing, runCLI } from "./helpers/cli"
import { drizzles } from "./helpers/migrations"

const examplesDirectory = resolve(import.meta.dirname, "../../../examples")

interface Fixtures {
  directory: string
  run: (...parameters: string[]) => Promise<{ code: number; output: string }>
  read: (file: string) => Promise<string>
  write: (file: string, content: string) => Promise<void>
}

// Every test has its own directory, so they can run at the same time.
const test = baseTest.extend<Fixtures>({
  // oxlint-disable-next-line no-empty-pattern
  directory: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), "auth-ts-"))
    await use(directory)
    await rm(directory, { recursive: true })
  },
  run: ({ directory }, use) => use((...parameters) => runCLI(directory, ...parameters)),
  read: ({ directory }, use) => use((file) => readFile(join(directory, file), "utf8")),
  write: ({ directory }, use) =>
    use(async (file, content) => {
      await mkdir(dirname(join(directory, file)), { recursive: true })
      await writeFile(join(directory, file), content)
    })
}).concurrent

const usesOwnSQL = /database: sqlAdapter\([^]*?\n {2}\)/

const getTableNames = (schema: string) =>
  [...schema.matchAll(/sqliteTable\("(\w+)"/g)].map(([, name]) => name)

test("needs nothing more for application actions", async ({ run, read, write }) => {
  const schemas: string[] = []

  for (const names of ["", "applicationActions: [],", 'applicationActions: ["export_data"],']) {
    await write("src/lib/auth.ts", config.replace("rateLimit:", `${names} rateLimit:`))
    expect((await run("generate")).code).toBe(0)
    schemas.push(await read("src/lib/auth-schema.ts"))
  }

  expect(schemas[1]).toBe(schemas[0])
  expect(schemas[2]).toBe(schemas[0])
})

const getSwitches = (value: string) =>
  ["password", "passkey", "username", "signinCode"].map((name) => `${name}: ${value},`).join(" ")

// Each start of the CLI takes seconds on GitHub, so this sets every option at once.
test.for([
  getSwitches("{}"),
  `${getSwitches("false")} jwt: false,`,
  `${getSwitches("{ enabled: false }")} jwt: { enabled: false },`,
  getSwitches("true").replace("password: true", "password: { reset: false }"),
  getSwitches("env.FLAG"),
  getSwitches("{ enabled: env.FLAG }"),
  getSwitches('{ enabled: env.FLAG === "true" }')
])("needs the same tables as true with %s", async (switches, { run, read, write }) => {
  const writeConfig = (options: string) =>
    write(
      "auth.ts",
      config
        .replace(/ {2}password: .*\n/, "")
        .replace("rateLimit:", `oauth: { acme: provider }, ${options} rateLimit:`)
    )

  await writeConfig(getSwitches("true"))
  expect(await run("generate")).toMatchObject({ code: 0 })
  const schema = await read("auth-schema.ts")

  for (const name of ["password_hash", "display_username", "passkey"]) {
    expect(schema).toContain(`"${name}"`)
  }

  await writeConfig(switches)
  expect(await run("generate")).toMatchObject({ code: 0 })
  expect(await read("auth-schema.ts")).toBe(schema)
})

test("a binding for passkey-only sign-in or rate limits adds its tables", async ({
  run,
  read,
  write
}) => {
  const getSchema = async (
    value: string,
    passkey = `{ allowPasskeyOnly: ${value} }`,
    totp = '{ issuer: "Example", encryptionKey: undefined }'
  ) => {
    await write(
      "auth.ts",
      config
        .replace("password: {", `password: { twoFactor: { totp: ${totp} },`)
        .replace(
          'rateLimit: "memory"',
          `passkey: ${passkey}, oauth: { acme: provider }, rateLimit: ${value}`
        )
    )

    expect(await run("generate")).toMatchObject({ code: 0 })
    return await read("auth-schema.ts")
  }

  const schema = await getSchema("true")

  for (const name of ["two_factor", "passkey_only", "recovery_code", "rate_limit"]) {
    expect(schema).toContain(`"${name}"`)
  }

  expect(await getSchema("env.FLAG")).toBe(schema)

  // These have no prototype.
  expect(
    await getSchema(
      "env.FLAG",
      "Object.assign(Object.create(null), { allowPasskeyOnly: env.FLAG })",
      'Object.assign(Object.create(null), { issuer: "Example", encryptionKey: env.KEY })'
    )
  ).toBe(schema)

  // Also when all of it is a binding, next to a switch that is one.
  expect(await getSchema("env.FLAG", undefined, "env.TOTP, allowRememberDevice: env.FLAG")).toBe(
    schema
  )
})

test("finds auth.ts and writes the tables it needs", async ({ run, read, write }) => {
  await write("src/lib/auth.ts", config)
  await write("node_modules/other/auth.ts", config)
  await write("src/auth.ts", "export const auth = null")

  expect(await run("generate")).toEqual({
    code: 0,
    output: `Wrote src/lib/auth-schema.ts${foundNothing}`
  })

  const schema = await read("src/lib/auth-schema.ts")
  expect(getTableNames(schema)).toEqual(["user", "session", "verification"])

  expect(await run("generate")).toEqual({ code: 0, output: "Wrote src/lib/auth-schema.ts" })
  expect(await read("src/lib/auth-schema.ts")).toBe(schema)
})

test.for([
  "<typeof providers>",
  " <Record<string, OAuthProvider>> ",
  "<\n  Record<string, { getUser: (token: string) => Promise<OAuthUser> }>\n>",
  " ",
  "<typeof providers> /* a > b */ ",
  '<Record<"(" | ">", OAuthProvider>> // the "config\n'
])("finds createAuth%s()", async (typeArguments, { run, read, write }) => {
  await write("src/lib/auth.ts", config.replace("createAuth({", `createAuth${typeArguments}({`))

  // These mention it without calling it.
  for (const [index, source] of [
    "export type Auth = ReturnType<typeof createAuth>\n;(() => {})()",
    "export type Auth = ReturnType<typeof createAuth<Providers>>\n;(() => {})()",
    "export { createAuth }",
    "// createAuth<typeof providers>({})\n/* createAuth({}) */",
    `export const example = "it's createAuth<Providers>({})"`,
    "export const pattern = /(createAuth)(a)/",
    'export const marker = "__JITI_ERROR__"'
  ].entries()) {
    await write(`src/${index}/auth.ts`, `import { createAuth } from "@auth-ts/auth"\n${source}`)
  }

  expect(await run("generate")).toEqual({
    code: 0,
    output: `Wrote src/lib/auth-schema.ts${foundNothing}`
  })

  expect(getTableNames(await read("src/lib/auth-schema.ts"))).toContain("user")
})

test.for([
  ["const tick = /[`]/;", "const title = `hello`"],
  ["const quote = /[\"']/;", 'const title = "hello"'],
  ["const slashes = /[//]/;", ""],
  ["const open = /[/*]/;", "const close = /[*/]/"]
])("finds createAuth() after %s", async ([before, after], { run, write }) => {
  const source = config.replace("export const auth", () => `${before} export const auth`)
  await write("auth.ts", `${source}${after}`)
  expect((await run("generate")).code).toBe(0)
})

test("reports a config that can't be parsed", async ({ run, write }) => {
  await write("auth.ts", `${config}\nconst a = {`)
  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("Failed to load auth.ts")
})

test("asks which config to use when one has type arguments", async ({ run, read, write }) => {
  const generic = config.replace("createAuth({", "createAuth<Record<string, never>>({")
  await write("a/auth.ts", config)
  await write("b/auth.ts", generic)
  await write("b/server.ts", generic)

  expect(await run("generate")).toEqual({
    code: 1,
    output: "Found more than one auth.ts. Choose one with --config:\n  a/auth.ts\n  b/auth.ts"
  })

  expect((await run("generate", "--config", "b/server.ts")).code).toBe(0)
  expect(getTableNames(await read("b/auth-schema.ts"))).toContain("user")
})

test("still refuses to remove data with type arguments", async ({ run, read, write }) => {
  const generic = config.replace("createAuth({", "createAuth<Record<string, never>>({")
  await write("auth.ts", generic.replace("password:", "passkey: {},\n  password:"))
  await run("generate")
  const schema = await read("auth-schema.ts")
  await write("auth.ts", generic)
  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("Your config no longer needs passkey")
  expect(await read("auth-schema.ts")).toBe(schema)
})

test("leaves out the columns for codes when the app sends none", async ({ run, read, write }) => {
  await write(
    "auth.ts",
    config.replace(/  emailAddress: \{[^]*password: .*\n/, "  oauth: { acme: provider },\n")
  )

  expect(await run("generate")).toEqual({ code: 0, output: `Wrote auth-schema.ts${foundNothing}` })
  const schema = await read("auth-schema.ts")
  expect(getTableNames(schema)).toEqual(["user", "session", "verification", "oauth_account"])
  expect(schema).not.toMatch(/"code(_hash|_salt)?"/)
})

test("keeps the columns of a method that is turned off", async ({ run, read, write }) => {
  const both = config.replace(
    "password:",
    "signinCode: { emailAddress: true },\n  passkey: {},\n  password:"
  )

  await write("auth.ts", both)
  await run("generate")
  const schema = await read("auth-schema.ts")

  for (const column of [
    "code_hash",
    "code_salt",
    "passkey_verification_challenge",
    "cose_public_key"
  ]) {
    expect(schema).toContain(`"${column}"`)
  }

  await write(
    "auth.ts",
    both
      .replace("signinCode: {", "signinCode: { enabled: false,")
      .replace("passkey: {", "passkey: { enabled: false,")
      .replace("password: {", "password: { enabled: false,")
      .replace("rateLimit:", "oauth: { acme: provider }, rateLimit:")
  )

  await run("generate")
  const pausedSchema = await read("auth-schema.ts")
  const getColumns = (text: string) => text.match(/^  \w+: .*(?<!,)/gm) ?? []
  expect(getColumns(pausedSchema)).toEqual(expect.arrayContaining(getColumns(schema)))
})

test("writes SQL, and never replaces it", async ({ run, read, write }) => {
  await write("auth.ts", config)
  const parameters = ["generate", "--sql", "--output", "migrations/auth.sql"]
  expect(await run(...parameters)).toEqual({ code: 0, output: "Wrote migrations/auth.sql" })
  expect(await read("migrations/auth.sql")).toContain("CREATE TABLE")
  const second = await run(...parameters)
  expect(second.code).toBe(1)
  expect(second.output).toContain("migrations/auth.sql already exists")
  // The flag is only about the Drizzle schema.
  expect(await run(...parameters, "--allow-removal")).toEqual(second)
})

test("says what to do for a database without a schema", async ({ run, write }) => {
  const adapter =
    "{ findOne() {}, findMany() {}, count() {}, insert() {}, update() {}, delete() {}, transaction() {} }"

  await write("auth.ts", config.replace(usesOwnSQL, `database: ${adapter} as never`))

  expect(await run("generate")).toEqual({
    code: 1,
    output:
      "generate only works with drizzleAdapter and sqlAdapter. For MongoDB, run createCollections instead."
  })
})

test("doesn't replace a file it didn't write", async ({ run, read, write }) => {
  await write("auth.ts", config)
  await write("auth-schema.ts", "mine")
  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("auth-schema.ts was not generated by this command")
  expect(await read("auth-schema.ts")).toBe("mine")
})

test("only removes passkeys and recovery codes when asked", async ({ run, read, write }) => {
  const getConfig = (passkey: string) =>
    config
      .replace("rateLimit:", `passkey: ${passkey},\n  rateLimit:`)
      .replace(
        "CodeEmail: send\n  },",
        "CodeEmail: send,\n    sendIdentityVerificationEmailCode: send\n  },"
      )

  await write("auth.ts", getConfig("{}"))
  expect((await run("generate")).code).toBe(0)
  expect(await read("auth-schema.ts")).toContain('"passkey"')
  expect(await read("auth-schema.ts")).not.toMatch(/passkey_only|recovery/)

  await write("auth.ts", getConfig("{ enabled: false, allowPasskeyOnly: true }"))
  expect((await run("generate")).code).toBe(0)
  const schema = await read("auth-schema.ts")
  expect(schema).toContain('"passkey_only"')
  expect(schema).toContain('"recovery_code"')

  await write("auth.ts", getConfig("{}"))
  const withoutPasskeyOnly = await run("generate")
  expect(withoutPasskeyOnly.code).toBe(1)
  expect(withoutPasskeyOnly.output).toContain("no longer needs recovery_code, passkey_only,")

  expect(withoutPasskeyOnly.output).toContain(
    "To keep it, restore passkey.allowPasskeyOnly next to"
  )

  expect(withoutPasskeyOnly.output).toContain(
    "could then be opened with their other sign-in methods"
  )

  expect(await read("auth-schema.ts")).toBe(schema)

  await write("auth.ts", config)
  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("Your config no longer needs passkey, recovery_code, passkey_only,")
  expect(await read("auth-schema.ts")).toBe(schema)

  // Formatters break the lines, and names can be plural.
  await write(
    "auth-schema.ts",
    schema.replace(/Table\("(passkey|recovery_code)"/g, 'Table(\n  "$1s"')
  )

  expect((await run("generate")).code).toBe(1)
  expect((await run("generate", "--allow-removal")).code).toBe(0)
  expect(await read("auth-schema.ts")).not.toMatch(/passkey_only|"recovery_code"/)
})

test("only removes email addresses when asked", async ({ run, read, write }) => {
  const phoneConfig = config.replaceAll("emailAddress", "phoneNumber")

  await write("auth.ts", config)
  await run("generate")
  const schema = await read("auth-schema.ts")
  expect(schema).toContain('"email_address"')

  await write("auth.ts", phoneConfig)
  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("Your config no longer needs email_address,")
  expect(output).toContain("add emailAddress or an oauth provider back. To delete only some")
  expect(await read("auth-schema.ts")).toBe(schema)

  // A provider that is turned off still keeps them.
  await write(
    "auth.ts",
    phoneConfig.replace(
      "rateLimit:",
      "oauth: { acme: { ...provider, enabled: false } }, rateLimit:"
    )
  )

  expect((await run("generate")).code).toBe(0)
  expect(await read("auth-schema.ts")).toContain('"email_address"')

  await write("auth.ts", phoneConfig)
  expect((await run("generate", "--allow-removal")).code).toBe(0)
  expect(await read("auth-schema.ts")).not.toContain('"email_address"')
})

const sendsTexts = `phoneNumber: {
    sendCode: send
  },
  `

// Everything that can be removed, without a password as the only way to sign in.
const removableConfig = config
  .replace(
    "CodeEmail: send\n  },",
    "CodeEmail: send,\n    sendIdentityVerificationEmailCode: send\n  },"
  )
  .replace(
    "rateLimit:",
    `${sendsTexts}username: {},
  oauth: { acme: provider },
  signinCode: { emailAddress: true },
  rateLimit:`
  )

const removals = [
  {
    removed: ["phone_number"],
    option: sendsTexts,
    disabled: null,
    instruction: "To keep it, add phoneNumber back. To delete only some"
  },
  {
    removed: ["username", "display_username"],
    option: "username: {},",
    disabled: "username: false,",
    instruction: "To keep it, add username back, with enabled: false to keep it turned off."
  },
  {
    removed: ["password_hash", "password_salt"],
    option: "password: { reset: { emailAddress: true } },",
    disabled: "password: { enabled: false, reset: { emailAddress: true } },",
    instruction: "To keep it, add password back, with enabled: false to keep it turned off."
  },
  {
    removed: ["oauth_account"],
    option: "oauth: { acme: provider },",
    disabled: "oauth: { acme: { ...provider, enabled: false } },",
    instruction:
      "To keep it, add an oauth provider back, with enabled: false to keep it turned off."
  }
]

test.for(removals)(
  "only removes $removed when asked",
  async ({ removed, option, disabled, instruction }, { run, read, write }) => {
    expect(removableConfig).toContain(option)
    await write("auth.ts", removableConfig)

    expect(await run("generate")).toEqual({
      code: 0,
      output: `Wrote auth-schema.ts${foundNothing}`
    })

    const schema = await read("auth-schema.ts")

    for (const name of removed) {
      expect(schema).toContain(`"${name}"`)
    }

    if (disabled !== null) {
      await write("auth.ts", removableConfig.replace(option, disabled))
      expect((await run("generate")).code).toBe(0)
      expect(await read("auth-schema.ts")).toBe(schema)
    }

    await write("auth.ts", removableConfig.replace(option, ""))
    const { code, output } = await run("generate")
    expect(code).toBe(1)
    expect(output).toContain(`Your config no longer needs ${removed.join(", ")}, and`)
    expect(output).toContain(instruction)
    expect(await read("auth-schema.ts")).toBe(schema)

    // Some formatters put a space before the parenthesis.
    const withSpaces = schema.replaceAll("sqliteTable(", "sqliteTable (")
    await write("auth-schema.ts", withSpaces)
    expect(await run("generate")).toEqual({ code, output })
    expect(await read("auth-schema.ts")).toBe(withSpaces)
    await write("auth-schema.ts", schema)

    // SQL goes to a new file, so there is nothing to lose.
    expect((await run("generate", "--sql")).code).toBe(0)
    expect(await read("auth-schema.ts")).toBe(schema)

    expect((await run("generate", "--allow-removal")).code).toBe(0)
    const withoutThem = await read("auth-schema.ts")

    for (const name of removed) {
      expect(withoutThem).not.toContain(`"${name}"`)
    }

    // Nothing is left to protect.
    expect((await run("generate")).code).toBe(0)
  }
)

test.for([
  { plural: false, camelCase: false },
  { plural: false, camelCase: true },
  { plural: true, camelCase: false },
  { plural: true, camelCase: true }
])(
  "says how to keep everything that would be removed (%j)",
  async ({ plural, camelCase }, { run, read, write }) => {
    const withNames = removableConfig.replace(
      "dialect:",
      `plural: ${plural}, camelCase: ${camelCase}, dialect:`
    )

    await write("auth.ts", withNames)
    await run("generate")

    // Formatters break the lines and can change the quotes.
    const schema = (await read("auth-schema.ts"))
      .replace(/Table\("(\w+)"/g, 'Table(\n  "$1"')
      .replaceAll('"', "'")

    const withBackticks = schema.replace(/(?<!from )'(\w+)'/g, "`$1`")

    expect(schema).toContain(camelCase ? "'displayUsername'" : "'display_username'")
    expect(schema).toMatch(plural ? /'oauth(_a|A)ccounts'/ : /'oauth(_a|A)ccount'/)
    await write("auth-schema.ts", schema)

    await write(
      "auth.ts",
      removals.reduce((text, { option }) => text.replace(option, ""), withNames)
    )

    const { code, output } = await run("generate")
    expect(code).toBe(1)

    expect(output).toContain(
      "no longer needs phone_number, username, display_username, password_hash, password_salt, oauth_account,"
    )

    expect(output).toContain(
      "To keep it, add phoneNumber back. Also add username, an oauth provider and password back, with enabled: false to keep them turned off. To delete only some of it, first restore the settings for the rest, and run this again without --allow-removal until it only names what you want to delete. To delete all of it, run this again with --allow-removal. That skips every removal check at once and writes a schema without it. Review the schema and the next migration, because applying that permanently deletes the data."
    )

    expect(await read("auth-schema.ts")).toBe(schema)

    expect(withBackticks).toMatch(/Table\(\s*`/)
    await write("auth-schema.ts", withBackticks)
    expect(await run("generate")).toEqual({ code, output })
    expect(await read("auth-schema.ts")).toBe(withBackticks)
    expect((await run("generate", "--allow-removal")).code).toBe(0)

    expect(await read("auth-schema.ts")).not.toMatch(
      /"(phone_?number|(display_?)?username|password_?(hash|salt)|oauth_?accounts?)"/i
    )
  }
)

const provider = "  oauth: { acme: provider },\n"
const sendsEmails = /  emailAddress: \{[^}]*\},\n/.exec(config)![0]
const passwordOption = "  password: { reset: { emailAddress: true } },\n"
const phoneNumber = `  ${sendsTexts.trim()}\n`

const twoFactorOption = `  password: {
    reset: { phoneNumber: true },
    twoFactor: { emailAddress: true }
  },
`

// A password can need emailAddress even when a provider keeps the email addresses.
test.for([
  {
    kept: "a provider",
    before: [sendsEmails, passwordOption, provider],
    after: [provider],
    followed: [sendsEmails, passwordOption.replace("{", "{ enabled: false,"), provider],
    instruction:
      "add emailAddress back. Also add password back, with enabled: false to keep it turned off."
  },
  {
    kept: "a provider and phone numbers",
    before: [sendsEmails, phoneNumber, twoFactorOption, provider],
    after: [phoneNumber, provider],
    followed: [
      sendsEmails,
      phoneNumber,
      twoFactorOption.replace("{", "{ enabled: false,"),
      provider
    ],
    instruction:
      "add emailAddress (if you had it) back. Also add password back, with enabled: false to keep it turned off. Also restore password.twoFactor next to the other settings"
  },
  {
    kept: "phone codes",
    before: [sendsEmails, phoneNumber, twoFactorOption],
    after: [phoneNumber, "  signinCode: { phoneNumber: true },\n"],
    followed: [
      sendsEmails,
      phoneNumber,
      twoFactorOption.replace("{", "{ enabled: false,"),
      "  signinCode: { phoneNumber: true },\n"
    ],
    instruction:
      "add emailAddress back. Also add password back, with enabled: false to keep it turned off. Also restore password.twoFactor next to the other settings"
  },
  {
    kept: "phone numbers in an app without email addresses",
    before: [phoneNumber, "  password: { reset: { phoneNumber: true } },\n"],
    after: [phoneNumber, "  signinCode: { phoneNumber: true },\n"],
    followed: [
      phoneNumber,
      "  password: { enabled: false, reset: { phoneNumber: true } },\n",
      "  signinCode: { phoneNumber: true },\n"
    ],
    instruction: "To keep it, add password back, with enabled: false to keep it turned off."
  }
])(
  "says what a password needs when it only keeps $kept",
  async (transition, { run, read, write }) => {
    const { before, after, followed, instruction } = transition

    const getConfig = (options: string[]) =>
      config.replace(sendsEmails, "").replace(passwordOption, options.join(""))

    await write("auth.ts", getConfig(before))

    expect(await run("generate")).toEqual({
      code: 0,
      output: `Wrote auth-schema.ts${foundNothing}`
    })

    const schema = await read("auth-schema.ts")

    await write("auth.ts", getConfig(after))
    const { code, output } = await run("generate")
    expect(code).toBe(1)
    expect(output).toContain(instruction)
    // The passwords would be gone too.
    expect(output).not.toContain("could then be opened with only a password")
    expect(await read("auth-schema.ts")).toBe(schema)

    await write("auth.ts", getConfig(followed))
    expect(await run("generate")).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
    expect(await read("auth-schema.ts")).toBe(schema)
  }
)

test("a provider keeps email addresses and accounts", async ({ run, read, write }) => {
  const phoneOnly = (oauth: string) =>
    config.replace(
      /  emailAddress: \{[^]*password: .*\n/,
      `  ${sendsTexts}signinCode: { phoneNumber: true },\n  ${oauth}\n`
    )

  await write("auth.ts", phoneOnly("oauth: { acme: provider, other: provider },"))
  expect((await run("generate")).code).toBe(0)
  const schema = await read("auth-schema.ts")

  // One of two providers.
  await write("auth.ts", phoneOnly("oauth: { acme: provider },"))
  expect((await run("generate")).code).toBe(0)
  expect(await read("auth-schema.ts")).toBe(schema)

  await write("auth.ts", phoneOnly(""))
  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("no longer needs email_address, oauth_account,")
  expect(output).toContain("To keep it, add an oauth provider back, with enabled: false")
})

test("only stores the country with a header for it", async ({ run, read, write }) => {
  await write("auth.ts", config)
  await run("generate")
  expect(await read("auth-schema.ts")).not.toContain("ip_country")

  await write(
    "auth.ts",
    config.replace("rateLimit:", 'clientIPCountryHeader: "CF-IPCountry", rateLimit:')
  )

  await run("generate")
  expect(await read("auth-schema.ts")).toContain('text("ip_country")')
})

const usesProvider = config
  .replace(sendsEmails, "")
  .replace(passwordOption, provider)
  .replace("rateLimit:", "/* emails */ /* country */ rateLimit:")

const addCodes = (text: string) => text.replace("/* emails */", sendsEmails)

const addCountry = (text: string) =>
  text.replace("/* country */", 'clientIPCountryHeader: "CF-IPCountry",')

const setLimiter = (limiter: string) => (text: string) =>
  text.replace('rateLimit: "memory"', limiter)

// tests/removal_checks.test.ts has every combination. These go through the files.
test.for([
  {
    removed: "verification.code_hash, verification.code_salt",
    dialect: "sqlite",
    before: addCodes(usesProvider),
    after: usesProvider
  },
  {
    removed: "session.ip_country",
    dialect: "postgresql",
    before: addCountry(usesProvider),
    after: usesProvider
  },
  {
    removed: "rate_limit",
    dialect: "sqlite",
    // The default.
    before: setLimiter("")(usesProvider),
    after: setLimiter("rateLimit: async () => true")(usesProvider)
  },
  ...["sqlite", "postgresql"].map((dialect) => ({
    removed: "session.ip_country, verification.code_hash, verification.code_salt, rate_limit",
    dialect,
    before: addCodes(addCountry(setLimiter('rateLimit: "database"')(usesProvider))),
    after: setLimiter(dialect === "sqlite" ? 'rateLimit: "memory"' : "rateLimit: false")(
      usesProvider
    )
  }))
])(
  "only removes $removed from a copy on $dialect when asked",
  async ({ removed, dialect, before, after }, { run, read, write }) => {
    const setConfig = (text: string) =>
      write("auth.ts", text.replace('dialect: "sqlite"', `dialect: "${dialect}"`))

    await setConfig(before)
    expect((await run("generate")).code).toBe(0)
    const deployed = await read("auth-schema.ts")

    // The documented check in CI, with a copy of the schema that was deployed.
    const copy = ["generate", "--output", "copy/auth-schema.ts"]
    await write("copy/auth-schema.ts", deployed)
    await setConfig(after)
    const { code, output } = await run(...copy)
    expect(code).toBe(1)
    expect(output).toContain(`Your config no longer needs ${removed}, and the next migration`)
    expect(output).toContain("run this again with --allow-removal")
    expect(await read("copy/auth-schema.ts")).toBe(deployed)

    expect(await run(...copy, "--allow-removal")).toEqual({
      code: 0,
      output: "Wrote copy/auth-schema.ts"
    })

    const schema = await read("copy/auth-schema.ts")
    expect(schema).toContain('"oauth_account"')
    expect(schema).toContain('"email_address"')

    for (const name of removed.split(", ").map((path) => path.split(".").at(-1))) {
      expect(deployed).toContain(`"${name}"`)
      expect(schema).not.toContain(`"${name}"`)
    }
  }
)

test.for<[string, string]>([
  ["", "plural: true,"],
  ["", "camelCase: true,"],
  ["plural: true, camelCase: true,", "plural: true,"],
  ["plural: true, camelCase: true,", "camelCase: true,"],
  ["plural: true, camelCase: true,", ""]
])(
  "only gives the tables other names when asked (from %j to %j)",
  async ([before, after], { run, read, write }) => {
    const setNames = (names: string) =>
      write("auth.ts", config.replace("dialect:", `${names} dialect:`))

    await setNames(before)
    expect((await run("generate")).code).toBe(0)
    const schema = await read("auth-schema.ts")
    // The same names are fine, also with other quotes.
    await write("auth-schema.ts", schema.replaceAll('"', "'"))
    expect((await run("generate")).code).toBe(0)

    await setNames(after)
    const { code, output } = await run("generate")
    expect(code).toBe(1)

    expect(output).toBe(
      "Your config gives the tables or columns other names. Unless you tell drizzle-kit that they were renamed, the next migration would drop the old ones with their data and create new, empty ones. To keep everyone's accounts, change plural and camelCase in database back. If you can lose that data, run this again with --allow-removal. That writes a schema with the new names, and applying the next migration can then permanently delete what the old tables and columns have. The flag skips every other check too, and this error doesn't list what else would be removed."
    )

    expect(await read("auth-schema.ts")).toBe(schema)

    expect((await run("generate", "--allow-removal")).code).toBe(0)
    expect(await read("auth-schema.ts")).not.toBe(schema)
  }
)

test("only removes two-step verification when asked", async ({ run, read, write }) => {
  const getConfig = (twoFactor: string) =>
    config.replace("password: {", `password: {\n    twoFactor: { emailAddress: true${twoFactor} },`)

  const withTOTP = getConfig(
    ', totp: { issuer: "Example", encryptionKey: "a test key with at least 32 characters" }'
  )

  await write("auth.ts", withTOTP)
  expect((await run("generate")).code).toBe(0)
  const schema = await read("auth-schema.ts")
  expect(schema).toContain('"two_factor_enabled"')
  expect(schema).toContain('"two_factor"')
  expect(schema).toContain('"last_used_time_step"')

  // Turned off, they stay.
  await write("auth.ts", withTOTP.replace("twoFactor: {", "twoFactor: { enabled: false,"))
  expect((await run("generate")).code).toBe(0)
  expect(await read("auth-schema.ts")).toBe(schema)

  await write("auth.ts", getConfig(""))
  const withoutTOTP = await run("generate")
  expect(withoutTOTP.code).toBe(1)
  expect(withoutTOTP.output).toContain("no longer needs two_factor.key,")
  expect(withoutTOTP.output).toContain("To keep it, restore password.twoFactor.totp next to")
  // It has no setting of its own for that.
  expect(withoutTOTP.output).not.toContain("enabled: false")

  await write("auth.ts", config)
  const withoutTwoFactor = await run("generate")
  expect(withoutTwoFactor.code).toBe(1)

  expect(withoutTwoFactor.output).toContain(
    "no longer needs recovery_code, two_factor_enabled, two_factor, two_factor.key,"
  )

  expect(withoutTwoFactor.output).toContain(
    "To keep it, restore password.twoFactor (with totp) next to"
  )

  expect(withoutTwoFactor.output).toContain("could then be opened with only a password")
  expect(await read("auth-schema.ts")).toBe(schema)

  expect((await run("generate", "--allow-removal")).code).toBe(0)
  expect(await read("auth-schema.ts")).not.toMatch(/two_factor|totp|recovery/)
})

const nestedConfig = config.replace(
  passwordOption,
  `  signinCode: { emailAddress: true },
  /* country */
  password: { twoFactor: { emailAddress: true, totp: { issuer: "a", encryptionKey: "a".repeat(32) } } },
  passkey: { allowPasskeyOnly: true },
`
)

const withNested = addCountry(nestedConfig)

const pause = (text: string) =>
  text.replace(/(password|passkey): \{/g, (start) => `${start} enabled: false,`)

const shorten = (text: string, value: string) =>
  text.replace(/^( {2}(?:password|passkey)): \{.*\},$/gm, `$1: ${value},`)

// signinCode stays on in all of these.
test("turning methods off keeps what is inside them only if it's still there", async ({
  run,
  read,
  write
}) => {
  await write("auth.ts", withNested)
  expect((await run("generate")).code).toBe(0)
  const schema = await read("auth-schema.ts")

  // The country goes in the same change.
  await write("auth.ts", shorten(nestedConfig, "false"))
  const refused = await run("generate")
  expect(refused.code).toBe(1)

  expect(refused.output).toContain(
    "no longer needs recovery_code, passkey_only, two_factor_enabled, two_factor, two_factor.key, session.ip_country,"
  )

  expect(refused.output).toContain("password: { enabled: false, twoFactor }")
  expect(refused.output).toContain("passkey: { enabled: false, allowPasskeyOnly: true }")
  expect(await read("auth-schema.ts")).toBe(schema)

  await write("auth.ts", shorten(nestedConfig, "{ enabled: false }"))
  expect(await run("generate")).toEqual(refused)
  expect(await read("auth-schema.ts")).toBe(schema)

  // What the error says for keeping them.
  await write("auth.ts", pause(withNested))
  expect(await run("generate")).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
  expect(await read("auth-schema.ts")).toBe(schema)

  // Then only the country is left to remove.
  await write("auth.ts", pause(nestedConfig))
  const onlyCountry = await run("generate")
  expect(onlyCountry.code).toBe(1)
  expect(onlyCountry.output).toContain("no longer needs session.ip_country, and")
  expect((await run("generate", "--allow-removal")).code).toBe(0)
  const withoutCountry = schema.replace(/^.*"ip_country".*\n/m, "")
  expect(withoutCountry).not.toBe(schema)
  expect(await read("auth-schema.ts")).toBe(withoutCountry)

  // With the flag, nothing stops the others from going too.
  await write("auth.ts", shorten(nestedConfig, "false"))
  expect((await run("generate", "--allow-removal")).code).toBe(0)
  const withoutNested = await read("auth-schema.ts")
  expect(withoutNested).toContain('"password_hash"')
  expect(withoutNested).toContain('"passkey"')
  expect(withoutNested).not.toMatch(/two_factor|totp|recovery|passkey_only/)
})

test("false and { enabled: false } write the same new files", async ({ run, read, write }) => {
  const writeBoth = async (value: string, name: string) => {
    const text = shorten(nestedConfig, value).replace('dialect: "sqlite"', 'dialect: "postgresql"')
    await write("auth.ts", text)
    expect((await run("generate", "--output", `${name}.ts`)).code).toBe(0)
    expect((await run("generate", "--sql", "--output", `${name}.sql`)).code).toBe(0)
    return [await read(`${name}.ts`), await read(`${name}.sql`)]
  }

  const files = await writeBoth("false", "short")
  expect(await writeBoth("{ enabled: false }", "long")).toEqual(files)

  for (const text of files) {
    expect(text).toContain('"password_hash"')
    expect(text).toContain('"passkey"')
    expect(text).not.toMatch(/two_factor|totp|recovery|passkey_only/)
  }
})

// The CLI must not change how a config reads its own URLs.
test("bindings that are missing are empty in URLs", async ({ run, write }) => {
  const checks = `
const getOrigin = (url) => URL.canParse(url) ? new URL(url).origin : null
const origins = [
  getOrigin(String(env.ORIGIN) || "https://localhost"),
  getOrigin("https://example.com:8443" + env.BASE_PATH + "/authorize"),
  getOrigin("https://example.com:" + env.PORT),
  getOrigin("https://example.com:99999" + env.BASE_PATH)
]
if (URL !== NodeURL || origins.join() !== "https://localhost,https://example.com:8443,https://example.com,") {
  throw new Error(origins.join())
}
`

  await write(
    "auth.ts",
    `import { URL as NodeURL } from "node:url"\n${config.replace("export const auth", () => `${checks}export const auth`)}`
  )

  expect(await run("generate")).toMatchObject({ code: 0 })
})

// Each of these starts the CLI once, because that takes seconds on GitHub.
describe("takes options from the bindings of a Worker", () => {
  const getOAuth = (options = "") => `
    oauth: {
      google: {
        ${options}
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        authorizationURL: "https://example.com/authorize",
        tokenURL: "https://example.com/token",
        scopes: [],
        getUser: async () => ({ id: "1", emailAddress: "user@example.com" })
      }
    },
    rateLimit:`

  const getConfig = (options: string) => config.replace("rateLimit:", () => options)

  // What the CLI writes for getOAuth, without starting it. The first test compares it with its output.
  const getSchema = (ipCountry: boolean) =>
    `// Generated by @auth-ts/auth. Run \`npx @auth-ts/auth generate\` to update it.
${generateDrizzleSchema({
  dialect: "sqlite",
  authMethods: { password: true, passkey: false, signinCode: false, oauth: true },
  passkeyOnly: false,
  twoFactor: false,
  twoFactorTOTP: false,
  emailAddress: true,
  phoneNumber: false,
  username: false,
  ipCountry,
  rateLimitsInDatabase: false
})}`

  const expected = getSchema(false)
  const withCountry = getSchema(true)
  const wrote = { code: 0, output: "Wrote src/lib/auth-schema.ts" }

  test("when only the provider has some", async ({ run, read, write }) => {
    await write("src/lib/auth.ts", getConfig(getOAuth()))
    expect(await run("generate")).toEqual({ ...wrote, output: `${wrote.output}${foundNothing}` })
    expect(await read("src/lib/auth-schema.ts")).toBe(expected)
  })

  test("for URLs and keys", async ({ run, read, write }) => {
    const options = `
    origin: env.ORIGIN,
    trustedOrigins: [env.ORIGIN],
    cookies: { domain: env.DOMAIN },
    jwt: { key: [env.JWT_SECRET_KEY, env.OLD_JWT_SECRET_KEY], issuer: env.ISSUER },
    ${getOAuth("tokenEncryptionKey: [env.KEY, env.OLD_KEY],")}`

    await write("src/lib/auth-schema.ts", expected)
    await write("src/lib/auth.ts", getConfig(options))
    expect(await run("generate")).toEqual(wrote)
    expect(await read("src/lib/auth-schema.ts")).toBe(expected)
  })

  // These change no tables either, and getUser can be a function of another Worker.
  test("for switches, names and functions", async ({ run, read, write }) => {
    const switches = `
    logs: { requestEvent: env.LOG_EVENTS },
    session: { accountSwitching: env.ACCOUNT_SWITCHING },
    allowSignup: env.ALLOW_SIGNUP,
    applicationActions: [env.ACTION],
    ${getOAuth("automaticLinking: env.LINKING,")}`

    const usesBinding = getConfig(switches).replace(
      /getUser: async .*/,
      "getUser: env.USERS.getUser"
    )

    expect(usesBinding).toContain("env.USERS")
    await write("src/lib/auth-schema.ts", expected)
    await write("src/lib/auth.ts", usesBinding)
    expect(await run("generate")).toEqual(wrote)
    expect(await read("src/lib/auth-schema.ts")).toBe(expected)
  })

  // A binding is empty in text, so the text around it is only checked when the app starts.
  test("inside text", async ({ run, read, write }) => {
    const options = `origin: \`https://\${env.HOST}/app\`,
      trustedOrigins: [\`https://\${env.HOST}/app\`, env.ORIGIN],
      basePath: env.BASE_PATH + "auth",
      jwt: { key: String(env.KEY), algorithm: String(env.JWT_ALG).toUpperCase(), issuer: env.ORIGIN + "/api/auth" },
      session: { expiresIn: Number(env.DAYS) || 60 },
      clientIPAddressHeader: String(env.IP),
      clientIPCountryHeader: String(env.COUNTRY),
      ${getOAuth(
        "callbackURL: `${env.ORIGIN}/callback`, authorizationParams: { audience: env.AUDIENCE, prompt: `${env.PROMPT}` },"
      )
        .replace('"https://example.com/authorize"', 'String(env.ISSUER).trim() + "/authorize"')
        .replace('"https://example.com/token"', "`https://${env.HOST}/token`")}`

    await write("src/lib/auth-schema.ts", expected)
    await write("src/lib/auth.ts", getConfig(options))
    expect(await run("generate")).toEqual(wrote)
    // The country header is only empty because of the binding, so its column is there.
    const schema = await read("src/lib/auth-schema.ts")
    expect(schema).toContain("ipCountry")
    expect(schema).toBe(withCountry)
  })

  // Literals that don't change the tables wait too, because a binding can be part of any text.
  test("next to literals that are only checked when the app starts", async ({
    run,
    read,
    write
  }) => {
    const options = `origin: \`https://\${env.HOST}\`,
      session: { expiresIn: env.TTL, maxAge: 3600 },
      jwt: { key: "short" },
      ${getOAuth()}`

    // This config has no country header.
    await write("src/lib/auth-schema.ts", withCountry)
    await write("src/lib/auth.ts", getConfig(options))
    expect(await run("generate", "--allow-removal")).toEqual(wrote)
    expect(await read("src/lib/auth-schema.ts")).toBe(expected)
  })

  test.for([
    [getOAuth().replace(/getUser: .*/, ""), "oauth.google.getUser must be a function"],
    ["passkey: { banana: env.BANANA }, rateLimit:", 'Unknown option "passkey.banana"'],
    [getOAuth('automaticLinking: "false",'), "oauth.google.automaticLinking must be true or false"]
  ] as const)("but still says $1", async ([options, message], { run, write }) => {
    await write("src/lib/auth-schema.ts", expected)
    await write("src/lib/auth.ts", getConfig(options))
    expect((await run("generate")).output).toContain(message)
  })
})

test("explains what each step does in the help", async ({ directory, run, write }) => {
  await write("auth.ts", 'throw new Error("ran the config")')
  const { code, output } = await run("generate", "--help")
  expect(code).toBe(0)
  expect(await run("-h")).toEqual({ code, output })
  // Without a command it's an error.
  expect(await run()).toEqual({ code: 1, output })
  expect(await readdir(directory)).toEqual(["auth.ts"])

  const [description, sql, removal] = output
    .replace(/\s+/g, " ")
    .split(/ (?=--(?:sql|allow-removal) )/)

  expect(description).toContain("Runs the file that calls createAuth")
  expect(description).toContain("drizzle-kit generate creates a migration")
  expect(description).toContain("applying that changes your database")
  expect(sql).toContain("to a new file")
  expect(sql).toContain("Never replaces a file, and skips the removal checks")
  expect(removal).toContain("WARNING: Applying the next migration can permanently delete user data")
  expect(removal).toContain("Skips all removal checks at once")
  // Also when two-step verification stays, but without totp.
  expect(removal).toContain("two-step verification, the keys of authenticator apps,")

  expect(removal).toContain(
    "the countries of sessions, pending email and text codes or the counters of rate limits"
  )

  expect(removal).toContain("the type of the IDs")
  expect(removal).toContain("Even if you only remove the country header or the rate limits")
  expect(removal).toContain("the index that verifications have")
})

test("runs the config, and only writes the schema", async ({ directory, run, read, write }) => {
  const runsConfig = `import { writeFileSync } from "node:fs"\nwriteFileSync("ran", "yes")\n`
  await write("auth.ts", runsConfig + config)

  expect(await run("generate", "--allow-removal")).toEqual({
    code: 0,
    output: `Wrote auth-schema.ts${foundNothing}`
  })

  expect(await read("ran")).toBe("yes")
  expect((await readdir(directory)).toSorted()).toEqual(["auth-schema.ts", "auth.ts", "ran"])
})

test("says what is wrong", async ({ run, write }) => {
  expect((await run()).output).toContain("Usage:")
  expect((await run("generate")).output).toContain("Found no auth.ts")
  expect((await run("generate", "--config", "nope.ts")).output).toBe("nope.ts does not exist.")

  await write("one/auth.ts", config)
  await write("two/auth.ts", config)
  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("Found more than one auth.ts")
  expect(output).toContain("one/auth.ts")
})

// Next.js has its own way to refuse these files in the browser. In Node.js, the package only throws.
test("loads a config that imports server-only", async ({ run, read, write }) => {
  await write("node_modules/server-only/package.json", '{ "main": "index.js" }')
  await write("node_modules/server-only/index.js", 'throw new Error("only for the server")')
  await write("src/lib/auth.ts", config)
  expect(await run("generate")).toMatchObject({ code: 0 })
  const schema = await read("src/lib/auth-schema.ts")

  await write("src/lib/provider.ts", 'import "server-only"\nexport const limit = "memory" as const')

  await write(
    "src/lib/auth.ts",
    'import "server-only"\nimport { limit } from "./provider"\n' +
      config.replace('rateLimit: "memory"', "rateLimit: limit")
  )

  expect(await run("generate")).toMatchObject({ code: 0 })
  expect(await read("src/lib/auth-schema.ts")).toBe(schema)
})

test("only uses a config in a folder with a dot if you choose it", async ({ run, read, write }) => {
  await write(".config/auth.ts", config)
  expect((await run("generate")).output).toContain("Found no auth.ts")
  const { code } = await run("generate", "--config", ".config/auth.ts")
  expect(code).toBe(0)
  expect(await read(".config/auth-schema.ts")).toContain("sqliteTable(")
})

// The adapter has to give the CLI everything that sqlAdapter is told.
test.for(
  Object.entries(drizzles).flatMap(([version, { orm }]) =>
    [
      { dialect: "sqlite", driver: "d1", client: "env.DB" },
      {
        dialect: "postgresql",
        driver: "neon-http",
        client: '"postgresql://user:password@localhost/db"'
      }
    ].map((connection) => ({ version, orm, ...connection }))
  )
)(
  "writes the same tables for Drizzle $version on $driver",
  async ({ orm, dialect, driver, client }, { directory, run, read, write }) => {
    await mkdir(join(directory, "node_modules"))
    await symlink(orm, join(directory, "node_modules/drizzle-orm"), "dir")

    const options = 'plural: true, camelCase: true, id: { default: "uuid", session: "integer" }'

    await write(
      "sql/auth.ts",
      config.replace('dialect: "sqlite"', `dialect: "${dialect}", ${options}`)
    )

    await write(
      "src/adapter.ts",
      `import { env } from "cloudflare:workers"
import type { DatabaseAdapter } from "@auth-ts/auth/adapters"
import { drizzleAdapter } from "@auth-ts/auth/adapters/drizzle"
import { drizzle } from "drizzle-orm/${driver}"

export const database: DatabaseAdapter = drizzleAdapter(drizzle(${client}), { ${options} })
`
    )

    // The app keeps its adapter in a file of its own.
    await write(
      "src/auth.ts",
      `import { database } from "./adapter"\n${config.replace(usesOwnSQL, "database")}`
    )

    expect(await run("generate", "--config", "sql/auth.ts")).toMatchObject({ code: 0 })
    expect(await run("generate", "--config", "src/auth.ts")).toMatchObject({ code: 0 })
    const schema = await read("src/auth-schema.ts")
    expect(schema).toContain(dialect === "sqlite" ? 'sqliteTable("users"' : 'pgTable("users"')
    expect(schema).toContain('"createdAt"')
    expect(schema).toBe(await read("sql/auth-schema.ts"))
  }
)

// Such as a package in a workspace that has the library in its own node_modules.
test("knows an adapter from another copy of the library", async ({
  directory,
  run,
  read,
  write
}) => {
  const library = resolve(import.meta.dirname, "..")
  await symlink(join(library, "node_modules"), join(directory, "node_modules"), "dir")
  await cp(join(library, "src"), join(directory, "copy"), { recursive: true })
  await write("sql/auth.ts", config.replace('dialect: "sqlite"', 'dialect: "postgresql"'))

  await write(
    "src/auth.ts",
    config
      .replace('dialect: "sqlite"', 'dialect: "postgresql"')
      .replace('"@auth-ts/auth/adapters/sql"', '"../copy/adapters/sql"')
  )

  expect(await run("generate", "--config", "sql/auth.ts")).toMatchObject({ code: 0 })
  expect(await run("generate", "--config", "src/auth.ts")).toMatchObject({ code: 0 })
  expect(await read("src/auth-schema.ts")).toContain('pgTable("user"')
  expect(await read("src/auth-schema.ts")).toBe(await read("sql/auth-schema.ts"))
})

test("refuses the options from before the adapters", async ({ run, write }) => {
  await write("auth.ts", config.replace(usesOwnSQL, "database: { db: {} } as never"))
  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("database must be an adapter, such as drizzleAdapter(db)")
})

test.for(["nextjs-app-router", "tanstack-start-d1", "tanstack-start-neon"])(
  "%s has the current tables",
  async (example, { directory, run, read }) => {
    const library = join(examplesDirectory, example, "src/lib")
    const output = join(directory, "auth-schema.ts")
    const result = await run("generate", "--config", join(library, "auth.ts"), "--output", output)
    expect(result.output).toMatch(/^Wrote /)
    const withoutSpaces = (text: string) => text.replace(/\s/g, "")
    const committed = await readFile(join(library, "auth-schema.ts"), "utf8")
    expect(withoutSpaces(committed)).toBe(withoutSpaces(await read("auth-schema.ts")))
  }
)
