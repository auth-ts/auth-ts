import { execFile } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"

const packageDirectory = resolve(import.meta.dirname, "..")
const examplesDirectory = resolve(packageDirectory, "../../examples")
let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "auth-ts-"))
})

afterEach(async () => {
  await rm(directory, { recursive: true })
})

function run(...parameters: string[]): Promise<{ code: number; output: string }> {
  const jiti = join(packageDirectory, "node_modules/jiti/lib/jiti-cli.mjs")
  const cli = join(packageDirectory, "src/cli.ts")

  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [jiti, cli, ...parameters],
      {
        cwd: directory,
        env: { ...process.env, DATABASE_URL: "postgresql://user:password@localhost/db" }
      },
      (error, stdout, stderr) =>
        resolve({ code: Number(error?.code ?? 0), output: `${stdout}${stderr}`.trim() })
    )
  })
}

const config = `import { env } from "cloudflare:workers"
import { createAuth, createAuthDatabase } from "@auth-ts/auth"

const send = async () => {}

export const auth = createAuth({
  database: createAuthDatabase({
    query: env.DB.query,
    execute: env.DB.execute,
    transaction: env.DB.transaction
  }),
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail: send,
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send
  },
  password: { sendPasswordResetEmailCodeEmail: send },
  rateLimit: "memory"
})
`

async function write(file: string, content: string) {
  await mkdir(dirname(join(directory, file)), { recursive: true })
  await writeFile(join(directory, file), content)
}

const read = (file: string) => readFile(join(directory, file), "utf8")

const getTableNames = (schema: string) =>
  [...schema.matchAll(/sqliteTable\("(\w+)"/g)].map(([, name]) => name)

test("needs nothing more for application actions", async () => {
  const schemas: string[] = []

  for (const names of ["", "applicationActions: [],", 'applicationActions: ["export_data"],']) {
    await write("src/lib/auth.ts", config.replace("rateLimit:", `${names} rateLimit:`))
    expect((await run("generate")).code).toBe(0)
    schemas.push(await read("src/lib/auth-schema.ts"))
  }

  expect(schemas[1]).toBe(schemas[0])
  expect(schemas[2]).toBe(schemas[0])
})

test("finds auth.ts and writes the tables it needs", async () => {
  await write("src/lib/auth.ts", config)
  await write("node_modules/other/auth.ts", config)
  await write("src/auth.ts", "export const auth = null")
  expect(await run("generate")).toEqual({ code: 0, output: "Wrote src/lib/auth-schema.ts" })
  const schema = await read("src/lib/auth-schema.ts")
  expect(getTableNames(schema)).toEqual(["user", "session", "verification"])

  expect(await run("generate")).toEqual({ code: 0, output: "Wrote src/lib/auth-schema.ts" })
  expect(await read("src/lib/auth-schema.ts")).toBe(schema)
})

test("leaves out the columns for codes when the app sends none", async () => {
  const provider = `{
    clientId: "",
    clientSecret: "",
    authorizationURL: "",
    tokenURL: "",
    scopes: [],
    getUser: send
  }`

  await write(
    "auth.ts",
    config.replace(/  emailAddress: \{[^]*password: .*\n/, `  oauth: { acme: ${provider} },\n`)
  )

  expect(await run("generate")).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
  const schema = await read("auth-schema.ts")
  expect(getTableNames(schema)).toEqual(["user", "session", "verification", "oauth_account"])
  expect(schema).not.toMatch(/"code(_hash|_salt)?"/)
})

test("keeps the columns of a method that is turned off", async () => {
  const both = config.replace(
    "password:",
    "signinCode: { sendSigninEmailCode: send },\n  passkey: {},\n  password:"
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
      .replace("rateLimit:", "oauth: { acme: { getUser: send } }, rateLimit:")
  )

  await run("generate")
  const pausedSchema = await read("auth-schema.ts")
  const getColumns = (text: string) => text.match(/^  \w+: .*(?<!,)/gm) ?? []
  expect(getColumns(pausedSchema)).toEqual(expect.arrayContaining(getColumns(schema)))
})

test("writes SQL, and never replaces it", async () => {
  await write("auth.ts", config)
  const parameters = ["generate", "--sql", "--output", "migrations/auth.sql"]
  expect(await run(...parameters)).toEqual({ code: 0, output: "Wrote migrations/auth.sql" })
  expect(await read("migrations/auth.sql")).toContain("CREATE TABLE")
  const second = await run(...parameters)
  expect(second.code).toBe(1)
  expect(second.output).toContain("migrations/auth.sql already exists")
})

test("doesn't replace a file it didn't write", async () => {
  await write("auth.ts", config)
  await write("auth-schema.ts", "mine")
  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("auth-schema.ts was not generated by this command")
  expect(await read("auth-schema.ts")).toBe("mine")
})

test("doesn't replace a schema with user.image without a warning", async () => {
  await write("src/lib/auth.ts", config)
  expect((await run("generate")).output).not.toContain("migration")
  const schema = await read("src/lib/auth-schema.ts")
  const oldSchema = schema.replace('picture: text("picture")', 'image: text("image")')
  expect(oldSchema).not.toBe(schema)
  await write("src/lib/auth-schema.ts", oldSchema)

  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("can delete every session, passkey and connected account")
  expect(output).toContain("https://authts.dev/docs/database#move-from-image-to-picture")
  expect(await read("src/lib/auth-schema.ts")).toBe(oldSchema)

  // The edited migration would leave these out.
  await write("src/lib/auth.ts", config.replace("rateLimit:", "username: {}, rateLimit:"))
  const withUsername = await run("generate", "--allow-removal")
  expect(withUsername.code).toBe(1)
  expect(withUsername.output).toContain("also adds or removes username, display_username.")

  await write(
    "src/lib/auth.ts",
    config.replace(
      "transaction: env.DB.transaction",
      "transaction: env.DB.transaction, plural: true"
    )
  )

  expect((await run("generate", "--allow-removal")).output).toContain("also adds or removes user,")
  expect(await read("src/lib/auth-schema.ts")).toBe(oldSchema)

  await write("src/lib/auth.ts", config)
  const allowed = await run("generate", "--allow-removal")
  expect(allowed.code).toBe(0)
  expect(allowed.output).toContain("Don't apply the next migration before you edit it")
  expect(await read("src/lib/auth-schema.ts")).toBe(schema)
  expect((await run("generate")).output).not.toContain("migration")
})

test("only removes passkeys and recovery codes when asked", async () => {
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
  expect(withoutPasskeyOnly.output).toContain("add passkey: { allowPasskeyOnly: true } back")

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

test("only removes email addresses when asked", async () => {
  const phoneConfig = config
    .replace(/emailAddress: \{[^}]*\}/, (text) =>
      text
        .replace("emailAddress", "phoneNumber")
        .replace(
          "sendSignupEmailAddressVerificationCodeEmail",
          "sendSignupPhoneNumberVerificationCode"
        )
        .replace(
          "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail",
          "sendPhoneNumberUpdateNewPhoneNumberVerificationCode"
        )
    )
    .replace("sendPasswordResetEmailCodeEmail", "sendPasswordResetPhoneCode")

  await write("auth.ts", config)
  await run("generate")
  const schema = await read("auth-schema.ts")
  expect(schema).toContain('"email_address"')

  await write("auth.ts", phoneConfig)
  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("Your config no longer needs email_address,")
  expect(output).toContain("add emailAddress or an oauth provider back. To delete it")
  expect(await read("auth-schema.ts")).toBe(schema)

  // A provider that is turned off still keeps them.
  await write(
    "auth.ts",
    phoneConfig.replace("rateLimit:", "oauth: { acme: { enabled: false } }, rateLimit:")
  )

  expect((await run("generate")).code).toBe(0)
  expect(await read("auth-schema.ts")).toContain('"email_address"')

  await write("auth.ts", phoneConfig)
  expect((await run("generate", "--allow-removal")).code).toBe(0)
  expect(await read("auth-schema.ts")).not.toContain('"email_address"')
})

const sendsTexts = `phoneNumber: {
    sendSignupPhoneNumberVerificationCode: send,
    sendPhoneNumberUpdateNewPhoneNumberVerificationCode: send,
    sendIdentityVerificationPhoneCode: send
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
  oauth: { acme: { getUser: send } },
  signinCode: { sendSigninEmailCode: send },
  rateLimit:`
  )

const removals = [
  {
    removed: ["phone_number"],
    option: sendsTexts,
    disabled: null,
    instruction: "To keep it, add phoneNumber back. To delete it"
  },
  {
    removed: ["username", "display_username"],
    option: "username: {},",
    disabled: null,
    instruction: "To keep it, add username back. To delete it"
  },
  {
    removed: ["password_hash", "password_salt"],
    option: "password: { sendPasswordResetEmailCodeEmail: send },",
    disabled: "password: { enabled: false, sendPasswordResetEmailCodeEmail: send },",
    instruction: "To keep it, add password back, with enabled: false to keep it turned off."
  },
  {
    removed: ["oauth_account"],
    option: "oauth: { acme: { getUser: send } },",
    disabled: "oauth: { acme: { enabled: false } },",
    instruction:
      "To keep it, add an oauth provider back, with enabled: false to keep it turned off."
  }
]

test.each(removals)(
  "only removes $removed when asked",
  async ({ removed, option, disabled, instruction }) => {
    expect(removableConfig).toContain(option)
    await write("auth.ts", removableConfig)
    expect(await run("generate")).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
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

test.each([
  { plural: false, camelCase: false },
  { plural: false, camelCase: true },
  { plural: true, camelCase: false },
  { plural: true, camelCase: true }
])("says how to keep everything that would be removed (%j)", async ({ plural, camelCase }) => {
  const withNames = removableConfig.replace(
    "createAuthDatabase({",
    `createAuthDatabase({ plural: ${plural}, camelCase: ${camelCase},`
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
    "To keep it, add phoneNumber and username back. Also add an oauth provider and password back, with enabled: false to keep them turned off. To delete it, run this again with --allow-removal."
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
})

const provider = "  oauth: { acme: { getUser: send } },\n"
const sendsEmails = /  emailAddress: \{[^}]*\},\n/.exec(config)![0]
const passwordOption = "  password: { sendPasswordResetEmailCodeEmail: send },\n"
const phoneNumber = `  ${sendsTexts.trim()}\n`

const twoFactorOption = `  password: {
    sendPasswordResetPhoneCode: send,
    twoFactor: { sendTwoFactorEmailCode: send }
  },
`

// A password can need emailAddress even when a provider keeps the email addresses.
test.each([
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
      "add emailAddress (if you had it) back. Also add password: { twoFactor } back, with enabled: false"
  },
  {
    kept: "phone codes",
    before: [sendsEmails, phoneNumber, twoFactorOption],
    after: [phoneNumber, "  signinCode: { sendSigninPhoneCode: send },\n"],
    followed: [
      sendsEmails,
      phoneNumber,
      twoFactorOption.replace("{", "{ enabled: false,"),
      "  signinCode: { sendSigninPhoneCode: send },\n"
    ],
    instruction: "add emailAddress back. Also add password: { twoFactor } back, with enabled: false"
  },
  {
    kept: "phone numbers in an app without email addresses",
    before: [phoneNumber, "  password: { sendPasswordResetPhoneCode: send },\n"],
    after: [phoneNumber, "  signinCode: { sendSigninPhoneCode: send },\n"],
    followed: [
      phoneNumber,
      "  password: { enabled: false, sendPasswordResetPhoneCode: send },\n",
      "  signinCode: { sendSigninPhoneCode: send },\n"
    ],
    instruction: "To keep it, add password back, with enabled: false to keep it turned off."
  }
])("says what a password needs when it only keeps $kept", async (transition) => {
  const { before, after, followed, instruction } = transition

  const getConfig = (options: string[]) =>
    config.replace(sendsEmails, "").replace(passwordOption, options.join(""))

  await write("auth.ts", getConfig(before))
  expect(await run("generate")).toEqual({ code: 0, output: "Wrote auth-schema.ts" })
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
})

test("a provider keeps email addresses and accounts", async () => {
  const phoneOnly = (oauth: string) =>
    config.replace(
      /  emailAddress: \{[^]*password: .*\n/,
      `  ${sendsTexts}signinCode: { sendSigninPhoneCode: send },\n  ${oauth}\n`
    )

  await write("auth.ts", phoneOnly("oauth: { acme: { getUser: send }, other: { getUser: send } },"))
  expect((await run("generate")).code).toBe(0)
  const schema = await read("auth-schema.ts")

  // One of two providers.
  await write("auth.ts", phoneOnly("oauth: { acme: { getUser: send } },"))
  expect((await run("generate")).code).toBe(0)
  expect(await read("auth-schema.ts")).toBe(schema)

  await write("auth.ts", phoneOnly(""))
  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("no longer needs email_address, oauth_account,")
  expect(output).toContain("To keep it, add an oauth provider back, with enabled: false")
})

test("only stores the country with a header for it", async () => {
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

test.each([
  ["", "plural: true,"],
  ["", "camelCase: true,"],
  ["plural: true, camelCase: true,", "plural: true,"],
  ["plural: true, camelCase: true,", "camelCase: true,"],
  ["plural: true, camelCase: true,", ""]
])("only gives the tables other names when asked (from %j to %j)", async (before, after) => {
  const setNames = (names: string) =>
    write("auth.ts", config.replace("createAuthDatabase({", `createAuthDatabase({ ${names}`))

  await setNames(before)
  expect((await run("generate")).code).toBe(0)
  const schema = await read("auth-schema.ts")
  // The same names are fine, also with other quotes.
  await write("auth-schema.ts", schema.replaceAll('"', "'"))
  expect((await run("generate")).code).toBe(0)

  await setNames(after)
  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("change plural and camelCase in database back")
  expect(await read("auth-schema.ts")).toBe(schema)

  expect((await run("generate", "--allow-removal")).code).toBe(0)
  expect(await read("auth-schema.ts")).not.toBe(schema)
})

test("only removes two-step verification when asked", async () => {
  const getConfig = (twoFactor: string) =>
    config.replace(
      "password: {",
      `password: {\n    twoFactor: { sendTwoFactorEmailCode: send${twoFactor} },`
    )

  const withTOTP = getConfig(
    ', totp: { issuer: "Example", encryptionKey: "a test key with at least 32 characters" }'
  )

  await write("auth.ts", withTOTP)
  expect((await run("generate")).code).toBe(0)
  const schema = await read("auth-schema.ts")
  expect(schema).toContain('"two_factor_method"')
  expect(schema).toContain('"totp_credential"')

  await write("auth.ts", getConfig(""))
  const withoutTOTP = await run("generate")
  expect(withoutTOTP.code).toBe(1)
  expect(withoutTOTP.output).toContain("no longer needs totp_credential,")
  expect(withoutTOTP.output).toContain("add password: { twoFactor: { totp } } back")

  await write("auth.ts", config)
  const withoutTwoFactor = await run("generate")
  expect(withoutTwoFactor.code).toBe(1)

  expect(withoutTwoFactor.output).toContain(
    "no longer needs recovery_code, two_factor_method, totp_credential,"
  )

  expect(withoutTwoFactor.output).toContain("add password: { twoFactor } back")
  expect(withoutTwoFactor.output).toContain("could then be opened with only a password")
  expect(await read("auth-schema.ts")).toBe(schema)

  expect((await run("generate", "--allow-removal")).code).toBe(0)
  expect(await read("auth-schema.ts")).not.toMatch(/two_factor|totp|recovery/)
})

test("says what is wrong", async () => {
  expect((await run()).output).toContain("Usage:")
  expect((await run("--help")).code).toBe(0)
  expect((await run("generate")).output).toContain("Found no auth.ts")
  expect((await run("generate", "--config", "nope.ts")).output).toBe("nope.ts does not exist.")

  await write("one/auth.ts", config)
  await write("two/auth.ts", config)
  const { code, output } = await run("generate")
  expect(code).toBe(1)
  expect(output).toContain("Found more than one auth.ts")
  expect(output).toContain("one/auth.ts")
})

test.each(["tanstack-start-d1", "tanstack-start-neon"])(
  "%s has the current tables",
  async (example) => {
    const library = join(examplesDirectory, example, "src/lib")
    const output = join(directory, "auth-schema.ts")
    const result = await run("generate", "--config", join(library, "auth.ts"), "--output", output)
    expect(result.output).toMatch(/^Wrote /)
    const withoutSpaces = (text: string) => text.replace(/\s/g, "")
    const committed = await readFile(join(library, "auth-schema.ts"), "utf8")
    expect(withoutSpaces(committed)).toBe(withoutSpaces(await read("auth-schema.ts")))
  }
)
