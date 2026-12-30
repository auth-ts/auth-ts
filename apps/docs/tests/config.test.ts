import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { runInNewContext } from "node:vm"
import { expect, test, vi } from "vitest"
import { API, ModuleKind, ModuleResolutionKind, ScriptTarget } from "typescript/sync"
import {
  configure,
  getIdChoices,
  ids,
  initial,
  methods,
  databases,
  type Config
} from "../src/lib/config"
import { flows, stepLabels } from "../src/lib/flows"
import actions from "../src/generated/actions.json"

function readSamples(page: string): string[] {
  return Array.from(
    readFileSync(page, "utf8").matchAll(/^```.*\n([^]*?)^```$/gm),
    ([, sample]) => sample
  )
}

test("every method combination offers valid guides and a way to start", () => {
  const keys = Object.keys(methods) as (keyof typeof methods)[]

  for (const database of databases)
    for (let mask = 0; mask < 1 << keys.length; mask++) {
      const config = { ...initial, database }

      keys.forEach((k, i) => {
        config[k] = Boolean(mask & (1 << i))
      })

      const output = configure(config)
      expect(output.valid).toBe(keys.some((k) => k !== "passkey" && config[k]))
      for (const key of output.guides) expect(flows[key]).toBeDefined()

      expect(output.files["src/lib/auth.ts"].includes("oauth:")).toBe(
        config.google || config.github
      )
    }
})

test("a password can use both identifiers while reset goes only to the selected channel", () => {
  const { files } = configure({ ...initial, password: true, phone: true, login: "email" })
  expect(files["src/lib/auth.ts"]).toContain("signinCode: true")
  expect(files["src/lib/auth.ts"]).toContain("reset: { emailAddress: true }")
})

test("choices are only listed when they leave out a contact", () => {
  const getSource = (config: Partial<Config>) =>
    configure({ ...initial, ...config }).files["src/lib/auth.ts"]

  expect(getSource({})).toContain("signinCode: true")
  expect(getSource({ password: true, phone: true, login: "both" })).toContain("password: true")

  // The phone number is only there for passwords, so nobody asked for sign-in codes by text.
  const mixed = getSource({ password: true, login: "phone" })
  expect(mixed).toContain("signinCode: { emailAddress: true }")
  expect(mixed).toContain("reset: { phoneNumber: true }")
})

test("password resets can be turned off", () => {
  const passwords = { ...initial, email: false, password: true, login: "none" as const }
  const { files, guides, valid } = configure(passwords)
  expect(valid).toBe(true)
  expect(files["src/lib/auth.ts"]).toContain("reset: false")
  expect(files["src/lib/auth.ts"]).toContain("emailAddress: {")
  expect(files["src/lib/auth.ts"]).not.toContain("phoneNumber")
  expect(guides).toContain("sign-in/password")
  expect(guides).not.toContain("account/reset")

  const withTexts = configure({ ...passwords, phone: true }).files["src/lib/auth.ts"]
  expect(withTexts).toContain("phoneNumber: {")
  expect(withTexts).not.toContain("emailAddress")
})

test("usernames can be added to any setup but cannot create accounts on their own", () => {
  const names = { ...initial, email: false, username: true }
  expect(configure(names).valid).toBe(false)
  expect(configure(initial).files["src/lib/auth.ts"]).not.toContain("username: true")

  for (const database of databases) {
    const oauth = configure({ ...names, database, google: true })
    expect(oauth.valid).toBe(true)
    expect(oauth.files["src/lib/auth.ts"]).toContain("username: true")
    expect(oauth.guides).toContain("account/username")
    expect(oauth.guides).not.toContain("sign-in/password")
    const password = configure({ ...names, database, password: true })

    expect(password.guides).toEqual(
      expect.arrayContaining(["account/username", "sign-in/password", "account/reset"])
    )
  }
})

test("the IDs are set wherever the database is, and only when they aren't the default", () => {
  for (const database of databases) {
    const base = { ...initial, database }
    const { files } = configure(base)
    expect(Object.values(files).join("\n")).not.toMatch(/\bid: ["(]/)

    for (const choice of getIdChoices(database)) {
      const id = ids[choice]
      const output = configure({ ...base, ids: choice })
      const changed = Object.keys(files).filter((file) => output.files[file] !== files[file])

      expect(changed).toEqual(
        id === null
          ? []
          : database === "MongoDB"
            ? ["src/lib/database.ts", "scripts/push.ts"]
            : database === "Your own SQL functions"
              ? ["src/lib/database.ts"]
              : ["src/lib/auth.ts"]
      )

      for (const file of changed) expect(output.files[file]).toContain(`id: ${id}`)
    }
  }

  const mongo = { ...initial, database: "MongoDB" as const }
  expect(getIdChoices("MongoDB")).not.toContain("Integers")
  expect(configure({ ...mongo, ids: "Integers" })).toEqual(configure(mongo))
})

test("sign-up is open unless it is turned off", () => {
  expect(configure(initial).files["src/lib/auth.ts"]).not.toContain("allowSignup")
  const { files, guides, valid } = configure({ ...initial, allowSignup: false })
  expect(valid).toBe(true)
  expect(files["src/lib/auth.ts"]).toContain("allowSignup: false")
  expect(guides).toEqual(["sign-in/email"])
})

test("passkeys are ordinary unless passkey-only accounts are allowed", () => {
  const guides = ["account/recovery-codes", "account/passkey-only", "account/recover"]
  const ordinary = configure({ ...initial, passkey: true })
  expect(ordinary.files["src/lib/auth.ts"]).toContain("passkey: true")
  for (const guide of guides) expect(ordinary.guides).not.toContain(guide)

  const passkeyOnly = configure({ ...initial, passkey: true, allowPasskeyOnly: true })
  expect(passkeyOnly.files["src/lib/auth.ts"]).toContain("allowPasskeyOnly: true")
  expect(passkeyOnly.guides).toEqual(expect.arrayContaining(guides))
  expect(configure({ ...initial, allowPasskeyOnly: true })).toEqual(configure(initial))
})

test("two-step verification needs a password and offers only methods that can reach someone", () => {
  const methods = { totp: true, email: true, phone: true }
  const base = { ...initial, twoFactor: true, twoFactorMethods: methods }
  expect(configure(base)).toEqual(configure(initial))

  const byEmail = configure({ ...base, password: true })
  const source = byEmail.files["src/lib/auth.ts"]
  expect(source).toMatch(/twoFactor: \{\s+emailAddress: true/)
  expect(source).toContain("encryptionKey: process.env.TOTP_ENCRYPTION_KEY!")
  expect(source).not.toContain("phoneNumber")

  expect(byEmail.guides).toEqual(
    expect.arrayContaining(["account/two-factor", "sign-in/two-factor", "account/recovery-codes"])
  )

  // Texts can't reach anyone without a phone number.
  const none = { totp: false, email: false, phone: true }
  const missing = configure({ ...base, password: true, twoFactorMethods: none })
  expect(missing).toMatchObject({ valid: false, secondStepMissing: true, totp: false })
  expect(missing.files["src/lib/auth.ts"]).not.toContain("totp")
  expect(configure({ ...base, twoFactorMethods: none })).toEqual(configure(initial))

  const emailOnly = { totp: false, email: true, phone: false }
  const withoutApp = configure({ ...base, password: true, twoFactorMethods: emailOnly })
  expect(withoutApp.files["src/lib/auth.ts"]).not.toContain("totp")
  expect(withoutApp.totp).toBe(false)
})

test("the session length is only in the settings when it isn't the default", () => {
  expect(configure(initial).files["src/lib/auth.ts"]).not.toContain("session:")

  expect(configure({ ...initial, session: "30 days" }).files["src/lib/auth.ts"]).toContain(
    "expiresIn: 60 * 60 * 24 * 30"
  )
})

test("providers connect accounts by email unless that is turned off", () => {
  const providers = { ...initial, google: true, github: true }
  expect(configure(providers).files["src/lib/auth.ts"]).not.toContain("automaticLinking")

  expect(
    configure({ ...providers, automaticLinking: false }).files["src/lib/auth.ts"].match(
      /(google|github): \{\n      automaticLinking: false,\n/g
    )
  ).toHaveLength(2)
})

test("application actions are off unless they are turned on", () => {
  expect(configure(initial).files["src/lib/auth.ts"]).not.toContain("applicationActions")
  const { files, guides } = configure({ ...initial, applicationActions: true })
  expect(files["src/lib/auth.ts"]).toContain('applicationActions: ["export_data"]')
  expect(guides).toContain("account/application-actions")
})

test("each generated call sends only the identifier chosen in the guide", () => {
  expect(actions.start_signup.calls.map((sample) => sample.args)).toEqual([
    ["emailAddress"],
    ["phoneNumber"],
    ["emailAddress", "rememberMe"]
  ])

  expect(actions.start_password_reset.calls.map((sample) => sample.args)).toEqual([
    ["emailAddress"],
    ["phoneNumber"],
    ["username"],
    ["emailAddress", "rememberMe"]
  ])

  expect(actions.sign_in.calls.map((sample) => sample.args)).toEqual([
    ["emailAddress", "password"],
    ["phoneNumber", "password"],
    ["username", "password"],
    ["emailAddress", "password", "rememberMe"]
  ])

  for (const name of [
    "start_signup",
    "sign_in",
    "start_email_code_signin",
    "start_phone_code_signin",
    "start_oauth_signin",
    "verify_passkey_signin_webauthn_signature",
    "start_password_reset",
    "start_account_recovery"
  ] as const) {
    const [call, ...others] = actions[name].calls
    expect(call.call).not.toContain("rememberMe")
    expect(others.at(-1)!.call).toContain("rememberMe: false")
  }

  for (const name of ["check_username_availability", "set_username"] as const) {
    expect(actions[name].calls.map((sample) => sample.args)).toEqual([["username"]])
  }

  expect(actions.start_session_deletion.calls.map((sample) => sample.args)).toEqual([
    ["sessionId"],
    ["allOtherDevices"]
  ])

  for (const [name, value] of [
    ["set_email_address_update_new_email_address", "newEmailAddress"],
    ["set_phone_number_update_new_phone_number", "newPhoneNumber"],
    ["set_username_update_new_username", "newUsername"],
    ["set_password_update_new_password", "newPassword"]
  ] as const) {
    const [change, remove] = actions[name].calls
    expect(change.call).not.toContain("null")
    expect(remove.id).toBe("remove")
    expect(remove.call).toContain(value + ": null")
  }

  expect(actions.check_username_availability.outputs).toEqual(["available: boolean"])
})

test("every step in every branch has a readable label", () => {
  for (const flow of Object.values(flows)) {
    for (const step of Object.values(flow.paths).flat()) {
      expect(stepLabels[step], step).toMatch(/^[^_]+$/)
    }
  }
})

test("every identity check can also be done with two-step verification", () => {
  const twoStep: string[][] = [
    ["verify_identity_verification_totp"],
    ["issue_identity_verification_email_code", "verify_identity_verification_email_code"],
    ["issue_identity_verification_phone_code", "verify_identity_verification_phone_code"],
    ["verify_identity_verification_recovery_code"]
  ].map((steps) => ["verify_identity_verification_user_password", ...steps])

  for (const [key, flow] of Object.entries(flows)) {
    const paths: string[][] = Object.values(flow.paths)

    const checked = paths.some((path) =>
      path.some((step) => /identity_verification|_user_password$/.test(step))
    )

    // Only a passkey works for this one.
    if (!checked || key === "account/passkey-only") continue

    for (const steps of twoStep) {
      expect(
        paths.some((path) => path.join().includes(steps.join())),
        key + ": " + steps.at(-1)
      ).toBe(true)
    }
  }
})

test("every action has a flow and matching signature help", () => {
  const covered = new Set(
    Object.values(flows).flatMap((flow) => [
      ...Object.values(flow.paths).flat(),
      ...("related" in flow ? (flow.related ?? []) : [])
    ])
  )

  expect([...covered].sort()).toEqual(Object.keys(actions).sort())

  for (const [name, action] of Object.entries(actions)) {
    expect(action.description).toBeTruthy()
    for (const sample of action.calls) expect(sample.call).toContain('"' + name + '"')
  }
})

// The formatter turns "enabled: false, send" into "enabled: (false, send)".
test("every guide sends the ID of what the page shows", () => {
  const guides = readdirSync("content/docs", { recursive: true, encoding: "utf8" }).filter(
    (name) => name.endsWith(".mdx") && !name.startsWith("reference/")
  )

  const found = new Set<string>()

  for (const name of guides) {
    const source = readFileSync("content/docs/" + name, "utf8")

    for (const [, action, values] of source.matchAll(
      /sendAction\(\s*"(\w+)"(?:,\s*(\{[^}]*\}))?\s*\)/g
    )) {
      const id = actions[action as keyof typeof actions].calls[0].args.find((arg) =>
        arg.endsWith("SessionId")
      )

      if (id !== undefined) {
        found.add(name)
        expect(values, `${action} in ${name}`).toContain(id)
      }
    }
  }

  expect(found.size).toBeGreaterThan(10)
})

test("the formatter hasn't changed what an example means", () => {
  const pages = readdirSync("content/docs", { recursive: true, encoding: "utf8" })
    .filter((page) => page.endsWith(".mdx"))
    .map((page) => "content/docs/" + page)

  for (const page of [...pages, "../../packages/auth/README.md"]) {
    expect(readFileSync(page, "utf8"), page).not.toMatch(/^ *\w+: \([^()]*, [^()]*\),?$/m)
  }
})

test("a second step needs nothing more for people to confirm it's them first", () => {
  const getSource = (config: Partial<Config>) =>
    configure({ ...initial, email: false, password: true, twoFactor: true, ...config }).files[
      "src/lib/auth.ts"
    ]

  const all = { totp: true, email: true, phone: true }
  const totp = { totp: true, email: false, phone: false }
  const email = { totp: false, email: true, phone: false }

  for (const config of [
    { twoFactorMethods: all, login: "both" as const },
    { twoFactorMethods: email },
    { twoFactorMethods: email, login: "both" as const },
    // Its own codes reach nobody.
    { twoFactorMethods: totp },
    { twoFactorMethods: totp, login: "none" as const },
    { twoFactorMethods: totp, email: true },
    { twoFactorMethods: totp, passkey: true },
    { twoFactorMethods: totp, google: true },
    { twoFactor: false }
  ]) {
    const source = getSource(config)
    expect(source, JSON.stringify(config)).not.toContain("identityVerification")
    if (config.twoFactor !== false) expect(source).toContain("twoFactor: {")
  }
})

test("the terminal shows what each code is for", () => {
  const source = configure({ ...initial, phone: true }).files["src/lib/auth.ts"]
  const functions = source.match(/sendCode: async \([^]+?\n    \}/g)!
  expect(functions).toHaveLength(2)

  for (const code of functions) {
    const log = vi.fn()
    const { sendCode } = runInNewContext(`({ ${code} })`, { console: { log } })
    void sendCode({ to: "ada@example.com", code: "123456", purpose: "signin" })
    expect(log).toHaveBeenCalledWith("ada@example.com", "signin: 123456")
  }
})

test("MongoDB gets its own setup, without Drizzle or SQL", () => {
  const output = configure({ ...initial, database: "MongoDB" })
  const { files } = output

  expect(Object.keys(files)).toEqual([
    "src/lib/auth.ts",
    "src/lib/auth-client.ts",
    "src/routes/api/auth/$.ts",
    "src/lib/database.ts",
    "scripts/push.ts",
    ".env"
  ])

  expect(JSON.stringify(output)).not.toMatch(/drizzle|sql|migrat(?!e":)|auth-ts generate/i)
  expect(files["src/lib/auth.ts"]).toContain('import { database } from "./database"')
  expect(files["src/lib/auth.ts"]).toContain("createAuth({\n  database,\n")
  expect(output.install).toBe("pnpm add @auth-ts/auth mongodb")

  // The app and the script use the same client options, so also the same database.
  const client = "const client = new MongoClient(process.env.MONGODB_URI!)"
  expect(files["src/lib/database.ts"]).toContain(client)
  expect(files["scripts/push.ts"]).toContain(client)

  // It connects to what the commands start.
  const name = /--replSet (\w+)/.exec(output.replicaSet!)![1]
  expect(output.replicaSet).toContain(`_id: "${name}"`)
  expect(files[".env"]).toBe(`MONGODB_URI=mongodb://localhost:27017/auth?replicaSet=${name}`)

  for (const database of databases) {
    if (database === "MongoDB") continue
    const other = configure({ ...initial, database })
    expect(other.replicaSet, database).toBeNull()
    expect(JSON.stringify(other), database).not.toMatch(/mongo/i)
  }
})

test("the MongoDB setup is the same in the configurator, the guide and the example", () => {
  const { files, migrate, replicaSet } = configure({ ...initial, database: "MongoDB" })
  const guide = readFileSync("content/docs/database.mdx", "utf8")
  const example = "../../examples/tanstack-start-mongodb/"

  for (const name of ["src/lib/database.ts", "scripts/push.ts"]) {
    expect(guide).toContain('```ts title="' + name + '"\n' + files[name] + "\n```")
  }

  expect(guide).toContain("```bash\n" + migrate + "\n```")
  expect(readFileSync(example + "scripts/push.ts", "utf8")).toBe(files["scripts/push.ts"] + "\n")
  expect(readFileSync(example + ".env.example", "utf8")).toContain(files[".env"] + "\n")
  const readme = readFileSync(example + "README.md", "utf8")
  for (const command of replicaSet!.split("\n")) expect(readme).toContain(command)
})

test("the generated MongoDB files compile with the driver", () => {
  const api = new API()
  const dir = mkdtempSync(resolve("tests/fixture-"))

  try {
    const { files } = configure({
      ...initial,
      database: "MongoDB",
      ids: "Your own function",
      password: true,
      passkey: true
    })

    const paths = Object.keys(files)
      .filter((name) => name.endsWith(".ts") && !name.startsWith("src/routes/"))
      .map((name) => {
        const path = resolve(dir, name)
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, files[name])
        return path
      })

    expect(paths).toHaveLength(4)
    const packages = resolve("../../packages/auth/node_modules")

    const program = api.createProgram(paths, {
      types: ["node"],
      strict: true,
      skipLibCheck: true,
      target: ScriptTarget.ESNext,
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      paths: { mongodb: [packages + "/mongodb"], "drizzle-orm/*": [packages + "/drizzle-orm/*"] }
    })

    expect(program.getSyntacticDiagnostics()).toEqual([])
    expect(program.getSemanticDiagnostics(paths)).toEqual([])
  } finally {
    api.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the instructions for your own SQL functions match what sqlAdapter takes", () => {
  const api = new API()
  const dir = mkdtempSync(resolve("tests/fixture-"))

  try {
    const { files, databaseNote, install, migrate } = configure({
      ...initial,
      database: "Your own SQL functions",
      ids: "Integers"
    })

    const [, imported] = /import \{ (.+) \} from "\.\/adapter"/.exec(files["src/lib/database.ts"])!
    expect(databaseNote).toContain(`Export ${imported.replace(", ", " and ")} from`)
    expect(databaseNote).toContain('dialect to "postgresql"')
    expect(migrate).toContain("--sql")
    expect(JSON.stringify([files, install, migrate])).not.toMatch(/drizzle/i)

    const sources = {
      "adapter.ts": `import type { SQLDriver } from "@auth-ts/auth/adapters/sql"
declare const driver: SQLDriver
export const { ${imported} } = driver
// Fails if the instructions leave out a function.
export const names: Record<keyof SQLDriver, unknown> = { ${imported} }`,
      "database.ts": files["src/lib/database.ts"],
      "auth.ts": files["src/lib/auth.ts"]
    }

    const paths = Object.entries(sources).map(([name, source]) => {
      writeFileSync(resolve(dir, name), source)
      return resolve(dir, name)
    })

    const program = api.createProgram(paths, {
      types: ["node"],
      strict: true,
      skipLibCheck: true,
      target: ScriptTarget.ESNext,
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler
    })

    expect(program.getSyntacticDiagnostics()).toEqual([])
    expect(program.getSemanticDiagnostics(paths)).toEqual([])
  } finally {
    api.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the adapters in the database guide have the types of the package", () => {
  const guide = readFileSync("content/docs/database.mdx", "utf8")

  const getSample = (title: string, text: string) =>
    Array.from(guide.matchAll(/^```ts title="(.+)"\n([^]*?)^```$/gm), ([, title, sample]) => ({
      title,
      sample
    })).find((sample) => sample.title === title && sample.sample.includes(text))!.sample

  const api = new API()
  const dir = mkdtempSync(resolve("tests/fixture-"))

  try {
    const sources = {
      "own_adapter.ts": getSample("src/lib/adapter.ts", "runSteps"),
      "store.ts": `import type { FieldName, Step, TableName } from "@auth-ts/auth/adapters"
export declare function runSteps(steps: readonly Step[]): Promise<unknown[]>
export declare function hasField<K extends TableName>(table: K, field: FieldName<K>): Promise<boolean>`,
      "sql.ts": getSample("src/lib/database.ts", "sqlAdapter"),
      "workers.d.ts": `declare module "cloudflare:workers" {
  interface Statement {
    bind(...params: unknown[]): Statement
    raw(): Promise<unknown[][]>
  }
  export const env: {
    DB: {
      prepare(statement: string): Statement
      batch(statements: Statement[]): Promise<{ results: unknown[] }[]>
    }
  }
}`,
      "auth.ts": `import { createAuth } from "@auth-ts/auth"
import { database as own } from "./own_adapter"
import { database as sql } from "./sql"

for (const database of [own, sql]) {
  createAuth({ database, emailAddress: { sendCode: async () => {} }, password: true })
}`
    }

    const paths = Object.entries(sources).map(([name, source]) => {
      writeFileSync(resolve(dir, name), source)
      return resolve(dir, name)
    })

    for (const exactOptionalPropertyTypes of [true, false]) {
      const program = api.createProgram(paths, {
        types: ["node"],
        strict: true,
        exactOptionalPropertyTypes,
        skipLibCheck: true,
        target: ScriptTarget.ESNext,
        module: ModuleKind.ESNext,
        moduleResolution: ModuleResolutionKind.Bundler
      })

      expect(program.getSyntacticDiagnostics()).toEqual([])
      expect(program.getSemanticDiagnostics(paths)).toEqual([])
    }
  } finally {
    api.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("every database has instructions and links to its section of the guide", () => {
  const guide = readFileSync("content/docs/database.mdx", "utf8")

  const slugs = Array.from(guide.matchAll(/^## (.+)$/gm), ([, heading]) =>
    heading.toLowerCase().replaceAll(" ", "-")
  )

  const sections = databases.map((database) => {
    const { databaseNote, databaseSection } = configure({ ...initial, database })
    expect(databaseNote, database).not.toBe("")
    expect(slugs, database).toContain(databaseSection)
    return databaseSection
  })

  expect(sections).toEqual([
    "generate-your-schema",
    "generate-your-schema",
    "generate-your-schema",
    "mongodb",
    "without-drizzle"
  ])

  expect(slugs).toContain("without-sql")
})

test("the quick start in the README is the same as in the guides, and works", async () => {
  const readme = "../../packages/auth/README.md"

  const guides = ["installation", "database", "first-sign-in"].flatMap((page) =>
    readSamples(`content/docs/${page}.mdx`)
  )

  // The guides have complete pages instead of this call.
  const [call, ...others] = readSamples(readme).filter((sample) => !guides.includes(sample))
  expect(call).toContain('sendAction("start_signup"')
  expect(others).toEqual([])

  // It has to handle an error code, and a request that fails.
  const run = async (sendAction: () => Promise<unknown>) => {
    const log = vi.fn()
    const error = vi.fn()

    await runInNewContext(`(async () => {${call}})()`, {
      authClient: { sendAction },
      emailAddress: "ada@example.com",
      console: { log, error }
    })

    return { log: log.mock.calls, error: error.mock.calls }
  }

  expect(await run(async () => ({ ok: true }))).toEqual({ log: [], error: [] })

  expect(await run(async () => ({ ok: false, errorCode: "rate_limited" }))).toEqual({
    log: [["rate_limited"]],
    error: []
  })

  const failure = new TypeError("Failed to fetch")

  expect(await run(() => Promise.reject(failure))).toEqual({
    log: [],
    error: [["The request failed", failure]]
  })

  expect(readFileSync(readme, "utf8")).toContain("the code may still have been sent")

  const files = Array.from(
    readFileSync(readme, "utf8").matchAll(/^`([^`\n]+)`\n\n```ts\n([^]*?)^```$/gm),
    ([, name, source]) => [name, source]
  )

  expect(files.map(([name]) => name)).toEqual([
    "src/lib/database.ts",
    "drizzle.config.ts",
    "src/lib/auth.ts",
    "src/routes/api/auth/$.ts",
    "src/lib/auth-client.ts"
  ])

  const api = new API()
  const dir = mkdtempSync(resolve("tests/fixture-"))

  try {
    // The route needs the types that TanStack Start generates, and drizzle-kit isn't installed here.
    const paths = [
      ...files.filter(([name]) => name.startsWith("src/lib/")),
      [
        "src/lib/call.ts",
        `import { authClient } from "./auth-client"\ndeclare const emailAddress: string\n${call}`
      ]
    ].map(([name, source]) => {
      const path = resolve(dir, name)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, source)
      return path
    })

    const program = api.createProgram(paths, {
      types: ["node"],
      strict: true,
      skipLibCheck: true,
      target: ScriptTarget.ESNext,
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      paths: { "drizzle-orm/*": [resolve("../../packages/auth/node_modules/drizzle-orm/*")] }
    })

    expect(program.getSyntacticDiagnostics()).toEqual([])
    expect(program.getSemanticDiagnostics(paths)).toEqual([])
  } finally {
    api.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("generated server and client compile and filter editor suggestions", () => {
  const api = new API()
  const dir = mkdtempSync(resolve("tests/fixture-"))

  try {
    const configs: Partial<Config>[] = [
      {},
      { email: false, phone: true },
      { email: false, password: true, login: "phone" },
      { email: false, google: true, github: true, username: true },
      { passkey: true },
      {
        password: true,
        phone: true,
        passkey: true,
        allowPasskeyOnly: true,
        github: true,
        google: true,
        username: true
      },
      { allowSignup: false },
      { session: "1 hour", google: true, automaticLinking: false },
      { password: true, applicationActions: true },
      { accountSwitching: true, session: "1 day" },
      { ids: "Integers", passkey: true },
      { ids: "UUIDs" },
      { ids: "Your own function" },
      { password: true, twoFactor: true },
      { email: false, password: true, twoFactor: true, login: "none" },
      {
        password: true,
        login: "both",
        twoFactor: true,
        twoFactorMethods: { totp: true, email: true, phone: true }
      }
    ]

    const paths: string[] = []

    function save(name: string, source: string) {
      const path = resolve(dir, name + ".ts")
      writeFileSync(path, source)
      paths.push(path)
      return path
    }

    save("database", configure(initial).files["src/lib/database.ts"])

    const guide = readFileSync("content/docs/account/two-factor.mdx", "utf8")
    const pause = /## Pause it[^]*?```ts\n([^]*?)```/.exec(guide)![1]

    save(
      "pause",
      `import { createAuth } from "@auth-ts/auth"
import { drizzleAdapter } from "@auth-ts/auth/adapters/drizzle"
import { db } from "./database"

createAuth({
  database: drizzleAdapter(db),
  emailAddress: { sendCode: async () => {} },
  password: {
    ${pause}
  }
})`
    )

    configs.forEach((config, index) => {
      const { files } = configure({ ...initial, ...config })
      save("auth" + index, files["src/lib/auth.ts"])

      save(
        "client" + index,
        files["src/lib/auth-client.ts"].replace('"./auth"', '"./auth' + index + '"') + "\n"
      )
    })

    const cursors = configs.map((_, i) => {
      const content = 'import { authClient } from "./client' + i + '"\nauthClient.sendAction("")'
      return { file: save("completion" + i, content), position: content.length - 2 }
    })

    const program = api.createProgram(paths, {
      types: ["node"],
      strict: true,
      skipLibCheck: true,
      target: ScriptTarget.ESNext,
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      paths: { "drizzle-orm/*": [resolve("../../packages/auth/node_modules/drizzle-orm/*")] }
    })

    expect(program.getSyntacticDiagnostics()).toEqual([])
    const sources = paths.filter((path) => !cursors.some(({ file }) => file === path))
    expect(program.getSemanticDiagnostics(sources)).toEqual([])

    const service = program.getProject().languageService

    cursors.forEach(({ file, position }, i) => {
      const items = service.getCompletionsAtPosition(file, position)?.entries.map((e) => e.name)
      expect(items).toBeDefined()
      const config = { ...initial, ...configs[i] }
      expect(items?.includes("start_email_code_signin")).toBe(config.email)
      expect(items?.includes("start_phone_code_signin")).toBe(config.phone)
      expect(items?.includes("sign_in")).toBe(config.password)

      expect(items?.includes("start_password_reset")).toBe(
        config.password && config.login !== "none"
      )

      expect(items?.includes("set_username")).toBe(config.username)
      expect(items?.includes("check_username_availability")).toBe(config.username)
      expect(items?.includes("start_username_update")).toBe(config.username)
      expect(items?.includes("start_passkey_registration")).toBe(config.passkey)
      expect(items?.includes("start_passkey_only_update")).toBe(config.allowPasskeyOnly)

      expect(items?.includes("start_recovery_code_generation")).toBe(
        config.allowPasskeyOnly || config.twoFactor
      )

      expect(items?.includes("start_two_factor_registration")).toBe(config.twoFactor)

      expect(items?.includes("issue_two_factor_registration_email_code")).toBe(
        config.twoFactor && config.twoFactorMethods.email
      )

      expect(items?.includes("start_account_recovery")).toBe(config.allowPasskeyOnly)
      expect(items?.includes("cancel_application_action")).toBe(config.applicationActions)
    })
  } finally {
    api.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("every generated setup and every Google sample compiles with exact optional properties", () => {
  const api = new API()
  const dir = mkdtempSync(resolve("tests/fixture-"))
  const withoutImports = (source: string) => source.replace(/^import .*\n/gm, "")
  const keys = Object.keys(methods) as (keyof typeof methods)[]

  const extras: Partial<Config>[] = [
    {},
    {
      login: "both",
      twoFactor: true,
      twoFactorMethods: { totp: true, email: true, phone: true },
      allowPasskeyOnly: true,
      username: true,
      automaticLinking: false,
      accountSwitching: true,
      applicationActions: true,
      database: "Cloudflare D1"
    },
    { login: "phone", database: "MongoDB" },
    { login: "none", twoFactor: true }
  ]

  const setups = extras.flatMap((extra) =>
    Array.from({ length: 1 << keys.length }, (_, mask) => ({
      ...initial,
      ...extra,
      ...Object.fromEntries(keys.map((key, i) => [key, Boolean(mask & (1 << i))]))
    }))
      .map((config) => configure(config))
      .filter(({ valid }) => valid)
  )

  expect(setups).toHaveLength(248)

  const guides = readSamples("content/docs/sign-in/oauth.mdx").filter((sample) =>
    sample.includes("    google: {\n      clientId")
  )

  expect(guides).toHaveLength(2)

  try {
    const path = resolve(dir, "setups.ts")

    const samples = [
      ...setups.map(({ files }) =>
        [files["src/lib/auth.ts"], files["src/lib/auth-client.ts"]].map(withoutImports).join("\n")
      ),
      ...guides
        .map(withoutImports)
        .map((sample) =>
          sample.includes("database:")
            ? sample
            : sample.replace("createAuth({", "createAuth({\n  database: drizzleAdapter(db),")
        )
    ]

    writeFileSync(
      path,
      `import { createAuth, type SetCookie } from "@auth-ts/auth"
import { drizzleAdapter } from "@auth-ts/auth/adapters/drizzle"
import { createAuthClient } from "@auth-ts/auth/client"
declare const db: import("drizzle-orm/node-sqlite").NodeSQLiteDatabase
declare const database: import("@auth-ts/auth/adapters").DatabaseAdapter
declare const setCookie: SetCookie
${samples.map((sample) => "{\n" + sample.replaceAll("export ", "") + "\n}").join("\n")}`
    )

    for (const exactOptionalPropertyTypes of [true, false]) {
      const program = api.createProgram([path], {
        types: ["node"],
        strict: true,
        exactOptionalPropertyTypes,
        skipLibCheck: true,
        target: ScriptTarget.ESNext,
        module: ModuleKind.ESNext,
        moduleResolution: ModuleResolutionKind.Bundler,
        paths: { "drizzle-orm/*": [resolve("../../packages/auth/node_modules/drizzle-orm/*")] }
      })

      expect(program.getSyntacticDiagnostics()).toEqual([])
      expect(program.getSemanticDiagnostics([path])).toEqual([])
    }
  } finally {
    api.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the reference only uses types that readers can write", () => {
  const outputs = Object.values(actions).flatMap((action) => action.outputs)

  expect(
    outputs.filter((output) => /VerifyingAction|[sS]essionToken|undefined/.test(output))
  ).toEqual([])

  // The IDs are in place of the tokens.
  expect(actions.start_signup.outputs).toEqual(["signupSessionId: string"])

  expect(actions.start_account_deletion.outputs).toEqual([
    "accountDeletionSessionId: string",
    "identityVerificationSessionId?: string"
  ])

  expect(actions.cancel_application_action.calls[0].args).toEqual(["operationId"])

  expect(actions.verify_two_factor_verification_totp.calls[0].args[0]).toBe(
    "twoFactorVerificationSessionId"
  )

  expect(actions.verify_two_factor_verification_totp.outputs).toEqual([
    'verifiedAction: "password_reset" | "signin"'
  ])

  expect(actions.cancel_identity_verification.outputs[0].match(/"\w+"/g)).toHaveLength(15)

  for (const name of [
    "verify_two_factor_registration_totp",
    "verify_two_factor_registration_email_code",
    "verify_two_factor_registration_phone_code"
  ] as const) {
    expect(actions[name].outputs).toEqual(["recoveryCodes?: string[]"])
    const page = readFileSync(`content/docs/reference/action/${name}.mdx`, "utf8")
    expect(page).toContain("type Values = { recoveryCodes?: string[] }")
  }

  // It's always there after making new ones.
  expect(actions.confirm_recovery_code_generation.outputs).toEqual(["recoveryCodes: string[]"])

  const withoutInput = Object.entries(actions)
    .filter(([, { calls }]) => calls[0].args.length === 0)
    .map(([name]) => name)

  expect(withoutInput.sort()).toEqual([
    "get_webauthn_credential_ids",
    // It has optional values.
    "sign_out",
    "sign_out_all_accounts",
    "sign_out_all_devices",
    "start_account_deletion",
    "start_email_address_update",
    "start_passkey_registration",
    "start_passkey_signin",
    "start_password_update",
    "start_phone_number_update",
    "start_recovery_code_generation",
    "start_two_factor_registration",
    "start_username_update"
  ])
})

test("the client says which account the page shows when people can switch", () => {
  const getClient = (config: Partial<Config>) =>
    configure({ ...initial, ...config }).files["src/lib/auth-client.ts"]

  expect(getClient({})).not.toContain("SessionId")
  const client = getClient({ accountSwitching: true })
  expect(client).toContain("getSessionId: () => shownSessionId")
  expect(client).toContain("export function setShownSessionId(")
  // The guide shows where to call it.
  const guide = readFileSync("content/docs/sessions/account-switching.mdx", "utf8")
  expect(guide).toContain("useEffect(() => setShownSessionId(shownSessionId)")
})

test("account switching is off unless it is turned on", () => {
  expect(configure(initial).files["src/lib/auth.ts"]).not.toContain("session:")
  const { files, guides } = configure({ ...initial, accountSwitching: true, session: "1 day" })
  expect(files["src/lib/auth.ts"]).toContain("expiresIn: 60 * 60 * 24,\n    accountSwitching: true")
  expect(guides).toContain("sessions/account-switching")
  const only = configure({ ...initial, accountSwitching: true }).files["src/lib/auth.ts"]
  expect(only).toContain("session: {\n    accountSwitching: true\n  }")
})

test("Cloudflare proxy headers are only added for Cloudflare D1", () => {
  const d1 = configure({ ...initial, database: "Cloudflare D1" }).files["src/lib/auth.ts"]
  expect(d1).toContain('clientIPAddressHeader: "CF-Connecting-IP"')
  expect(d1).toContain('clientIPCountryHeader: "CF-IPCountry"')

  for (const database of ["SQLite", "Postgres", "MongoDB", "Your own SQL functions"] as const) {
    const source = configure({ ...initial, database }).files["src/lib/auth.ts"]
    expect(source, database).not.toContain("clientIPAddressHeader")
    expect(source, database).not.toContain("clientIPCountryHeader")
  }
})

test("generated OAuth providers refuse redirects and set request timeouts", () => {
  const source = configure({ ...initial, google: true, github: true }).files["src/lib/auth.ts"]
  expect(source.match(/redirect: "manual"/g)).toHaveLength(3)
  expect(source.match(/signal: AbortSignal\.timeout\(10_000\)/g)).toHaveLength(3)
})
