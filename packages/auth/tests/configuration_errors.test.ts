import { spawn } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { build } from "tsdown"
import { expect, test } from "vitest"

const root = resolve(import.meta.dirname, "..")

const setup = `
declare const database: DatabaseAdapter
declare const provider: OAuthProvider
const send = async () => {}
const email = { sendCode: send }
const phone = { sendCode: send }
const misspelled = { emailAddress: true, email: true }
const totp = { issuer: "Example", encryptionKey: "key" }
const variable = { database, emailAddress: email, signinCode: { phoneNumber: true } } as const
`

const identityVerificationOff =
  "password.twoFactor.identityVerification can't be off when totp is the only second step"

const chooseSignin = '"set emailAddress or phoneNumber to true in signinCode, or turn it off"'
const chooseReset = '"set emailAddress or phoneNumber to true in password.reset, or turn it off"'

// The options of each call, and what its error says. Without any, it has to compile.
const cases: [options: string, ...messages: string[]][] = [
  [
    "{ database, emailAddress: email, signinCode: { phoneNumber: true } }",
    '"signinCode.phoneNumber needs phoneNumber"'
  ],
  ["variable", '"signinCode.phoneNumber needs phoneNumber"'],
  [
    "{ database, phoneNumber: phone, signinCode: { emailAddress: true } }",
    '"signinCode.emailAddress needs emailAddress"'
  ],
  ["{ database, emailAddress: email, signinCode: misspelled }", "signinCode.email isn't an option"],
  [
    "{ database, emailAddress: email, password: { reset: misspelled } }",
    "password.reset.email isn't an option"
  ],
  ["{ database, emailAddress: email, signinCode: { emailAddress: false } }", chooseSignin],
  ["{ database, emailAddress: email, password: { reset: { emailAddress: false } } }", chooseReset],
  [
    "{ database, emailAddress: email, password: { reset: { phoneNumber: true } } }",
    '"password.reset.phoneNumber needs phoneNumber"'
  ],
  [
    "{ database, emailAddress: email, password: { twoFactor: { phoneNumber: true } } }",
    '"password.twoFactor.phoneNumber needs phoneNumber"'
  ],
  [
    "{ database, emailAddress: email, password: { twoFactor: { emailAddress: false } } }",
    '"set emailAddress or phoneNumber to true in password.twoFactor, or add totp"'
  ],
  [
    "{ database, emailAddress: email, password: { twoFactor: { totp, identityVerification: false } } }",
    identityVerificationOff
  ],
  [
    "{ database, emailAddress: { sendCodes: send }, signinCode: true }",
    "Did you mean to write 'sendCode'?"
  ],
  ["{ database, emailAddress: email, passkey: true }", "turn on password, signinCode or an oauth"],
  [
    "{ database, emailAddress: email, password: false }",
    "turn on password, signinCode or an oauth"
  ],
  ["{ database, emailAddress: email, password: true }"],
  ["{ database, emailAddress: email, password: true, signinCode: true, passkey: true }"],
  ["{ database, emailAddress: email, password: { reset: false, twoFactor: { totp } } }"],
  ["{ database, emailAddress: email, password: { twoFactor: { totp } }, passkey: true }"],
  ["{ database, phoneNumber: phone, signinCode: true, oauth: { acme: provider } }"]
]

async function compile(
  dir: string,
  name: string,
  entryPoint: string,
  adapters: string
): Promise<Map<number, string>> {
  const imports = `import { createAuth, type OAuthProvider } from "${entryPoint}"; import type { DatabaseAdapter } from "${adapters}"`
  const start = imports + setup

  await writeFile(
    join(dir, `${name}.ts`),
    start + cases.map(([options]) => `createAuth(${options})`).join("\n")
  )

  await writeFile(
    join(dir, `${name}.json`),
    JSON.stringify({ extends: "../tsconfig.json", files: [`${name}.ts`], include: [] })
  )

  const tsc = resolve(root, "../../node_modules/typescript/bin/tsc")

  const child = spawn(process.execPath, [tsc, "--pretty", "false", "--project", `${name}.json`], {
    cwd: dir
  })

  let output = ""
  child.stdout.setEncoding("utf8").on("data", (data: string) => (output += data))
  await new Promise((resolve) => child.on("close", resolve))

  // The details of an error are indented below it.
  const errors = output.split(/\n(?=\S)/).filter((error) => error.trim() !== "")
  const firstLine = start.split("\n").length

  return new Map(
    errors.map((error) => {
      const [, file, line] = /^(.+?)\((\d+),/.exec(error) ?? []
      expect(file, error).toBe(`${name}.ts`)
      return [Number(line) - firstLine, error] as const
    })
  )
}

test("the type error names what is missing", async () => {
  const dir = await mkdtemp(join(root, ".configuration-errors-"))

  try {
    await build({ cwd: root, outDir: join(dir, "dist"), logLevel: "silent" })

    const compiled = await Promise.all([
      compile(dir, "source", "../src/index", "../src/adapters"),
      compile(dir, "published", "./dist/index.js", "./dist/adapters.js")
    ])

    for (const errors of compiled) {
      for (const [i, [options, ...messages]] of cases.entries()) {
        const error = errors.get(i)

        if (messages.length === 0) {
          expect(error, options).toBeUndefined()
        }

        for (const message of messages) {
          expect(error, options).toContain(message)
        }
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
