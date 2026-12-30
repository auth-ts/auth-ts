import { execFile } from "node:child_process"
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import { afterAll, describe, expect, test } from "vitest"
import {
  createConsumerApp,
  emitAndUseDeclarations,
  runTypeScript,
  typedFixtures
} from "../helpers/consumer_app"

// The docs name this one too.
const oldest = "5.4"

const run = promisify(execFile)
const root = resolve(import.meta.dirname, "../..")

const { AUTH_PACKAGE: tarball, TYPESCRIPT_VERSIONS: requested = "all" } = process.env
if (!tarball) throw new Error("Set AUTH_PACKAGE to the file that pnpm pack created")

async function readManifest(
  directory: string
): Promise<{ devDependencies: Record<string, string> }> {
  return JSON.parse(await readFile(join(directory, "package.json"), "utf8"))
}

function compareMinors(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true })
}

// Asks npm, so a new version is tested without changing anything here.
async function getStableMinors(): Promise<string[]> {
  const { stdout } = await run("npm", ["view", "typescript", "versions", "--json"])

  const stable = (JSON.parse(stdout) as string[]).filter((version) =>
    /^\d+\.\d+\.\d+$/.test(version)
  )

  const minors = new Set(stable.map((version) => version.split(".").slice(0, 2).join(".")))
  return [...minors].filter((minor) => compareMinors(minor, oldest) >= 0).toSorted(compareMinors)
}

// "5.4" is its last patch. "pinned" is what this repository uses, and "next" the nightly build.
async function getVersions(): Promise<{ name: string; range: string }[]> {
  const names = requested === "all" ? await getStableMinors() : requested.split(" ")
  const { typescript } = (await readManifest(resolve(root, "../.."))).devDependencies

  return names.map((name) => {
    if (name === "pinned") return { name, range: typescript! }
    return { name, range: /^\d+\.\d+$/.test(name) ? `~${name}.0` : name }
  })
}

const versions = await getVersions()
// Outside the repository, so TypeScript can't find the packages in its node_modules.
const dir = await realpath(await mkdtemp(join(tmpdir(), "auth-ts-typescript-")))

afterAll(async () => await rm(dir, { recursive: true, force: true }))

await createConsumerApp(dir)
const { devDependencies } = await readManifest(root)

await run(
  "npm",
  [
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    resolve(tarball),
    `mongodb@${devDependencies.mongodb}`,
    `drizzle-orm@${devDependencies["drizzle-orm"]}`,
    `drizzle-orm-stable@${devDependencies["drizzle-orm-stable"]}`,
    `@types/node@${devDependencies["@types/node"]}`,
    ...versions.map(({ name, range }) => `typescript-${name}@npm:typescript@${range}`)
  ],
  { cwd: dir }
)

await writeFile(
  join(dir, "tsconfig.databases.json"),
  JSON.stringify({
    extends: "./tsconfig.json",
    // The types of the driver and Drizzle need these.
    compilerOptions: { types: ["node"], skipLibCheck: true },
    files: ["mongodb.ts", ...typedFixtures.databases]
  })
)

await writeFile(
  join(dir, "tsconfig.bundler.json"),
  JSON.stringify({
    extends: "./tsconfig.json",
    compilerOptions: { module: "ESNext", moduleResolution: "Bundler" },
    files: ["auth.ts", "client.ts", "send.ts", "typed_adapter.ts", "wrapper.ts"]
  })
)

// Prints what an editor suggests at the end of the code. It's a script, because each version needs its own
// copy of TypeScript, and ours has no types for this.
await writeFile(
  join(dir, "suggest.cjs"),
  `
const [, , name, code] = process.argv
const ts = require("typescript-" + name)
const file = __dirname + "/suggestions.ts"
const source = \`import { createAuthClient } from "@auth-ts/auth/client"
import type { direct } from "./wrapper.js"
const configured = createAuthClient<typeof direct>()
const client = createAuthClient()
\` + code

const service = ts.createLanguageService({
  ...ts.sys,
  // A boolean in ts.sys. Linux has true, which TypeScript would call.
  useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
  getCompilationSettings: () => ({ strict: true, module: ts.ModuleKind.NodeNext, types: [] }),
  getScriptFileNames: () => [file],
  getScriptVersion: () => "1",
  getScriptSnapshot: (path) => {
    const text = path === file ? source + " })" : ts.sys.readFile(path)
    return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text)
  },
  getCurrentDirectory: () => __dirname,
  getDefaultLibFileName: ts.getDefaultLibFilePath
})

const { entries } = service.getCompletionsAtPosition(file, source.length, {})
console.log(JSON.stringify(entries.map((entry) => entry.name).sort()))
`
)

async function getSuggestions(name: string, code: string): Promise<string[]> {
  const { stdout } = await run(process.execPath, [join(dir, "suggest.cjs"), name, code])
  return JSON.parse(stdout)
}

describe.concurrent.each(versions)("TypeScript $name", ({ name }) => {
  const tsc = join(dir, "node_modules", `typescript-${name}`, "bin/tsc")

  test("is the version to test", async () => {
    const { output } = await runTypeScript(tsc, dir, ["--version"])
    if (/^\d+\.\d+$/.test(name)) expect(output).toContain(`Version ${name}.`)
    else expect(output).toMatch(/^Version \d/)
  })

  test("writes declarations that others can use", async () => {
    const [loose, exact] = await Promise.all([
      emitAndUseDeclarations(tsc, dir, { exact: false, outDir: `${name}/loose` }),
      emitAndUseDeclarations(tsc, dir, { exact: true, outDir: `${name}/exact` })
    ])

    expect(loose).toEqual({ status: 0, output: "" })
    expect(exact).toEqual({ status: 0, output: "" })
  })

  test("supports the types of Drizzle and MongoDB, bundlers, adding to the interfaces of the client, and apps without strictNullChecks", async () => {
    const [databases, bundler, merging, looseNull] = await Promise.all(
      ["databases", "bundler", "merging", "loose_null"].map((project) =>
        runTypeScript(tsc, dir, [
          "--project",
          `tsconfig.${project}.json`,
          "--outDir",
          `${name}/${project}`
        ])
      )
    )

    expect(databases).toEqual({ status: 0, output: "" })
    expect(bundler).toEqual({ status: 0, output: "" })
    expect(merging).toEqual({ status: 0, output: "" })
    expect(looseNull).toEqual({ status: 0, output: "" })
  })

  // Version 7 has no language service in JavaScript.
  test.runIf(/^[56]\./.test(name))("suggests the values of an action in an editor", async () => {
    const [configured, client] = await Promise.all([
      getSuggestions(name, 'configured.sendAction("start_signup", {'),
      getSuggestions(name, 'client.sendAction("sign_in", {')
    ])

    // Without the type of the values, it suggests every global variable instead.
    expect(configured).toContain("emailAddress")
    expect(client).toContain("emailAddress")
  })
})
