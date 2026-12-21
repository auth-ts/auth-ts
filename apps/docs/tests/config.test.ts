import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { resolve } from "node:path"
import { expect, test } from "vitest"
import { API, ModuleKind, ModuleResolutionKind, ScriptTarget } from "typescript/sync"
import { configure, initial, methods, databases, type Config } from "../src/lib/config"
import { flows } from "../src/lib/flows"
import actions from "../src/generated/actions.json"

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
  expect(files["src/lib/auth.ts"]).toContain("sendSigninPhoneCode")
  expect(files["src/lib/auth.ts"]).toContain("sendPasswordResetEmailCodeEmail")
  expect(files["src/lib/auth.ts"]).not.toContain("sendPasswordResetPhoneCode")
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

test("generated server and client compile and filter editor suggestions", () => {
  const api = new API()
  const dir = mkdtempSync(resolve("tests/fixture-"))

  try {
    const configs: Partial<Config>[] = [
      {},
      { email: false, phone: true },
      { email: false, password: true, login: "phone" },
      { email: false, google: true, github: true },
      { password: true, phone: true, passkey: true, github: true, google: true }
    ]

    const paths: string[] = []

    function save(name: string, source: string) {
      const path = resolve(dir, name + ".ts")
      writeFileSync(path, source)
      paths.push(path)
      return path
    }

    save("database", configure(initial).files["src/lib/database.ts"])

    configs.forEach((config, index) => {
      const { files } = configure({ ...initial, ...config })
      save("auth" + index, files["src/lib/auth.ts"])

      save(
        "client" + index,
        files["src/lib/auth-client.ts"].replace('"./auth"', '"./auth' + index + '"') + "\n"
      )
    })

    const content = 'import { authClient } from "./client0"\nauthClient.sendAction("")'
    const cursor = save("completion", content)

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
    expect(program.getSemanticDiagnostics(paths.filter((path) => path !== cursor))).toEqual([])

    const items = program
      .getProject()
      .languageService.getCompletionsAtPosition(cursor, content.length - 2)
      ?.entries.map((e) => e.name)

    expect(items).toContain("start_email_code_signin")
    expect(items).not.toContain("start_phone_code_signin")
  } finally {
    api.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
