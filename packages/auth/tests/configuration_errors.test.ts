import { spawn } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { build } from "tsdown"
import { expect, test } from "vitest"

const root = resolve(import.meta.dirname, "..")

const setup = `
declare const database: AuthDatabase
declare const provider: OAuthProvider
const send = async () => {}
const email = {
  sendSignupEmailAddressVerificationCodeEmail: send,
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send
}
const phone = {
  sendSignupPhoneNumberVerificationCode: send,
  sendPhoneNumberUpdateNewPhoneNumberVerificationCode: send
}
const emailWithIdentity = { ...email, sendIdentityVerificationEmailCode: send }
const phoneWithIdentity = { ...phone, sendIdentityVerificationPhoneCode: send }
const password = { sendPasswordResetEmailCodeEmail: send }
const phonePassword = { sendPasswordResetPhoneCode: send }
const signinCode = { sendSigninEmailCode: send }
const variable = { database, emailAddress: email, signinCode }
`

const addEmail = '"add sendIdentityVerificationEmailCode to emailAddress"'
const addPhone = '"add sendIdentityVerificationPhoneCode to phoneNumber"'

// The options of each call, and what its error says. Without any, it has to compile.
const cases: [options: string, ...messages: string[]][] = [
  ["{ database, emailAddress: email, signinCode }", addEmail],
  ["{ database, emailAddress: email, password, signinCode }", addEmail],
  ["{ database, emailAddress: email, password, passkey: {} }", addEmail],
  ["{ database, emailAddress: email, password, oauth: { acme: provider } }", addEmail],
  ["{ database, emailAddress: email, oauth: { acme: provider } }", addEmail],
  ["variable", addEmail],
  ["{ database, phoneNumber: phone, signinCode: { sendSigninPhoneCode: send } }", addPhone],
  ["{ database, phoneNumber: phone, password: phonePassword, passkey: {} }", addPhone],
  ["{ database, emailAddress: email, phoneNumber: phone, signinCode }", addEmail, addPhone],
  ["{ database, emailAddress: emailWithIdentity, phoneNumber: phone, signinCode }", addPhone],
  ["{ database, emailAddress: email, phoneNumber: phoneWithIdentity, signinCode }", addEmail],
  [
    "{ database, emailAddress: { ...email, sendIdentityVerificationEmail: send }, signinCode }",
    "Did you mean to write 'sendIdentityVerificationEmailCode'?"
  ],
  ["{ database, emailAddress: email, passkey: {} }", "turn on password, signinCode or an oauth"],
  ["{ database, emailAddress: email, password }"],
  ["{ database, emailAddress: emailWithIdentity, signinCode }"]
]

async function compile(
  dir: string,
  name: string,
  entryPoint: string
): Promise<Map<number, string>> {
  const imports = `import { createAuth, type AuthDatabase, type OAuthProvider } from "${entryPoint}"`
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

test("the type error names the identity check function that is missing", async () => {
  const dir = await mkdtemp(join(root, ".configuration-errors-"))

  try {
    await build({ cwd: root, outDir: join(dir, "dist"), logLevel: "silent" })

    const compiled = await Promise.all([
      compile(dir, "source", "../src/index"),
      compile(dir, "published", "./dist/index.js")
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

        // What it said before, about a setup with only passwords.
        expect(error ?? "", options).not.toContain("to type 'undefined'")
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
