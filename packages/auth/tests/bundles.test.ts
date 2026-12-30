import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"
import { build } from "tsdown"
import { expect, test } from "vitest"

const source = resolve(import.meta.dirname, "../src")

interface Bundle {
  modules: string[]
  external: string[]
  code: string
}

// Bundles an app for production, and lists what ended up in it.
async function bundleApp(imports: string, database: string): Promise<Bundle> {
  const directory = await mkdtemp(join(tmpdir(), "auth-ts-"))

  try {
    const file = join(directory, "app.ts")

    await writeFile(
      file,
      `import { createAuth } from ${JSON.stringify(join(source, "index.ts"))}
${imports.replaceAll("@auth-ts/auth/adapters", join(source, "adapters"))}
declare const connection: any
export const auth = createAuth({
  database: ${database},
  emailAddress: { sendCode: async () => {} },
  password: true
})
`
    )

    const { bundles } = await build({
      config: false,
      cwd: resolve(source, ".."),
      entry: file,
      outDir: join(directory, "dist"),
      platform: "neutral",
      logLevel: "silent",
      dts: false
    })

    const chunks = bundles[0]!.chunks.filter((chunk) => chunk.type === "chunk")

    return {
      modules: chunks
        .flatMap(({ modules }) => Object.entries(modules))
        .filter(([, module]) => (module.code ?? "").trim() !== "")
        .map(([id]) => relative(source, id)),
      external: chunks.flatMap(({ imports }) => imports),
      code: chunks.map(({ code }) => code).join("\n")
    }
  } finally {
    await rm(directory, { recursive: true })
  }
}

const sqlModules = ["database_statements.ts", "sql_database.ts"]
const sqlText = /SELECT |INSERT INTO|DELETE FROM|RETURNING|FOR UPDATE/

test("MongoDB and your own adapter come without SQL", async () => {
  const mongodb = await bundleApp(
    'import { mongodbAdapter } from "@auth-ts/auth/adapters/mongodb"',
    "mongodbAdapter(connection)"
  )

  const custom = await bundleApp("", "connection")
  expect(mongodb.modules).toContain("adapters/mongodb.ts")
  expect(custom.modules.filter((name) => name.startsWith("adapters"))).toEqual([])

  for (const { modules, code } of [mongodb, custom]) {
    expect(modules).toContain("server.ts")
    expect(modules).not.toEqual(expect.arrayContaining([expect.stringMatching(/sql/)]))
    expect(modules.filter((name) => sqlModules.includes(name))).toEqual([])
    expect(code).not.toMatch(sqlText)
  }

  expect(mongodb.external).toContain("mongodb")
  expect(custom.external).not.toContain("mongodb")
})

test("SQL comes without the driver of MongoDB and without Drizzle", async () => {
  for (const [imports, database] of [
    [
      'import { drizzleAdapter } from "@auth-ts/auth/adapters/drizzle"',
      "drizzleAdapter(connection)"
    ],
    [
      'import { sqlAdapter } from "@auth-ts/auth/adapters/sql"',
      'sqlAdapter(connection, { dialect: "sqlite" })'
    ]
  ] as const) {
    const { modules, external, code } = await bundleApp(imports, database)
    expect(modules).toEqual(expect.arrayContaining(sqlModules))
    expect(modules).not.toContain("adapters/mongodb.ts")
    expect(external.filter((name) => /mongodb|drizzle/.test(name))).toEqual([])
    // The checks above would also pass if it looked for the wrong text.
    expect(code).toMatch(sqlText)
  }
})
