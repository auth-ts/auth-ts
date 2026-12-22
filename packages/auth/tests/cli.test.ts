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

test("writes the table for application actions when there are any", async () => {
  const schemas: string[] = []

  for (const names of ["", "applicationActions: [],", 'applicationActions: ["export_data"],']) {
    await write("src/lib/auth.ts", config.replace("rateLimit:", `${names} rateLimit:`))
    expect((await run("generate")).code).toBe(0)
    schemas.push(await read("src/lib/auth-schema.ts"))
  }

  expect(schemas[0]).not.toContain("application")
  expect(schemas[1]).toBe(schemas[0])
  expect(schemas[2]).toContain('sqliteTable("application_action_session"')
})

test("finds auth.ts and writes the tables it needs", async () => {
  await write("src/lib/auth.ts", config)
  await write("node_modules/other/auth.ts", config)
  await write("src/auth.ts", "export const auth = null")
  expect(await run("generate")).toEqual({ code: 0, output: "Wrote src/lib/auth-schema.ts" })
  const schema = await read("src/lib/auth-schema.ts")
  expect(schema).toContain('sqliteTable("password_reset_session"')
  expect(schema).not.toContain('"passkey"')
  expect(schema).not.toContain('"rate_limit"')

  expect(await run("generate")).toEqual({ code: 0, output: "Wrote src/lib/auth-schema.ts" })
  expect(await read("src/lib/auth-schema.ts")).toBe(schema)
})

test("leaves out the tables for emails when the app sends none", async () => {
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
  expect(schema).toContain('sqliteTable("oauth_account"')
  expect(schema).not.toMatch(/"(signup|email_address_update)_session"/)
})

test("only stores the codes the app sends, also while they are turned off", async () => {
  const phoneNumber = `phoneNumber: {
    sendSignupPhoneNumberVerificationCode: send,
    sendPhoneNumberUpdateNewPhoneNumberVerificationCode: send
  },
  signinCode: { sendSigninEmailCode: send },
  password:`

  const both = config.replace("password:", phoneNumber)
  await write("auth.ts", both)
  await run("generate")
  const schema = await read("auth-schema.ts")
  expect(schema).toContain('sqliteTable("email_code_signin_session"')
  expect(schema).not.toContain("phone_code_signin_session")
  const [resetTable] = /"password_reset_session", {[^]*?\n}/.exec(schema)!
  expect(resetTable).toContain('"email_code_hash"')
  expect(resetTable).not.toContain("phone_code")

  await write(
    "auth.ts",
    both
      .replace("signinCode: {", "signinCode: { enabled: false,")
      .replace("password: {", "password: { enabled: false,")
      .replace("rateLimit:", "oauth: { acme: { getUser: send } }, rateLimit:")
  )

  await run("generate")
  const pausedSchema = await read("auth-schema.ts")
  expect(pausedSchema).toContain('sqliteTable("email_code_signin_session"')
  expect(pausedSchema).toContain(resetTable!)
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
