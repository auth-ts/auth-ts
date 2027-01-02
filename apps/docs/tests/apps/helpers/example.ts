import { execFileSync } from "node:child_process"
import {
  cpSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync
} from "node:fs"
import { join, resolve } from "node:path"
import { expect, inject, onTestFinished } from "vitest"
import { App } from "./app"

/** A copy of an example with the packed library, without its builds and databases. */
export function copyExample(name: string, secrets: Record<string, string> = {}): App {
  const example = resolve("../../examples", name)
  const directory = mkdtempSync(join(inject("runDirectory"), `${name}-`))

  onTestFinished(() => {
    if (!process.env.KEEP_APPS) rmSync(directory, { recursive: true, force: true })
  })

  // Includes new files that aren't committed yet, but no builds or databases.
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate"],
    { cwd: example, encoding: "utf8" }
  )

  for (const file of files.split("\0").filter(Boolean)) {
    const stats = lstatSync(join(example, file), { throwIfNoEntry: false })
    // Git still lists the old migration after `pnpm update-examples`, until that's staged.
    if (stats === undefined) continue
    // The copy of a symlink would still go to the original, and the tests write to these files.
    if (!stats.isFile()) throw new Error(`Not a file: ${file}`)
    cpSync(join(example, file), join(directory, file))
  }

  const app = new App(directory, secrets)
  const { dependencies, devDependencies } = JSON.parse(app.read("package.json"))

  for (const dependency of Object.keys({ ...dependencies, ...devDependencies }))
    app.link(dependency, join(example, "node_modules", dependency))

  return app
}

/** The copy isn't next to the package, so its update-schema has to use the packed one. */
export function usePackedCLI(app: App): void {
  const source = app.read("package.json")
  const cli = "node ../../packages/auth/dist/cli.js"
  expect(source).toContain(cli)
  app.write("package.json", source.replace(cli, "auth-ts"))
}

export const getGeneratedMigrations = (app: App): string[] =>
  readdirSync(app.path("migrations"))
    .filter((name) => /^\d{14}_auth$/.test(name))
    .map((name) => `migrations/${name}`)

/** Every path of the app with what it has, when it last changed, and where the symlinks go. */
export function readAll(app: App): Record<string, string> {
  const all: Record<string, string> = {}

  function readFolder(folder: string) {
    for (const name of readdirSync(app.path(folder))) {
      const path = join(folder, name)
      const stats = lstatSync(app.path(path))
      if (path === "node_modules") continue

      if (stats.isDirectory()) {
        all[path] = "folder"
        readFolder(path)
      } else {
        all[path] = stats.isSymbolicLink()
          ? `link to ${readlinkSync(app.path(path))}`
          : `${stats.ctimeMs} ${readFileSync(app.path(path), "base64")}`
      }
    }
  }

  readFolder(".")
  return all
}

/** None of the commands may change anything, and each has to name the path. */
export async function expectRefusal(
  app: App,
  path: string,
  commands = ["pnpm check-reset", "pnpm update-schema"]
): Promise<void> {
  const before = readAll(app)

  for (const command of commands) {
    const { code, output } = await app.run(command)
    expect(code, output).not.toBe(0)
    expect(output).toContain(app.path(path))
    expect(output).toContain("Nothing was deleted.")
    expect(readAll(app)).toEqual(before)
  }
}

/** The check alone changes nothing, also if the reset is allowed. */
export async function expectCheckToPass(app: App): Promise<void> {
  const before = readAll(app)
  await app.runAll(["pnpm check-reset"])
  expect(readAll(app)).toEqual(before)
}
