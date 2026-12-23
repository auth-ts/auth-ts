import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import type { Dialect } from "../../src/database_names"

// Runs the drizzle-kit of the example, so this is what an app gets.
const exampleModules = resolve(
  import.meta.dirname,
  "../../../../examples/tanstack-start-d1/node_modules"
)

// Returns the SQL of the new migrations. Drizzle-kit is only found in a directory with a link to it.
export async function runDrizzleKit(
  directory: string,
  dialect: Dialect,
  name: string,
  schema = "./auth-schema.ts",
  ...parameters: string[]
): Promise<string> {
  const migrations = join(directory, "migrations")
  const applied = existsSync(migrations) ? await readdir(migrations) : []

  await promisify(execFile)(
    process.execPath,
    [
      join(exampleModules, "drizzle-kit/bin.js"),
      "generate",
      `--dialect=${dialect}`,
      `--schema=${schema}`,
      "--out=./migrations",
      `--name=${name}`,
      ...parameters
    ],
    { cwd: directory }
  )

  const created = (await readdir(migrations)).filter((folder) => !applied.includes(folder))

  const files = created.map((folder) => readFile(join(migrations, folder, "migration.sql"), "utf8"))
  return (await Promise.all(files)).join("\n")
}

export async function linkDrizzle(directory: string): Promise<void> {
  await symlink(exampleModules, join(directory, "node_modules"), "dir")
}

// One migration for each schema, in order.
export async function generateMigrations(dialect: Dialect, schemas: string[]): Promise<string[]> {
  const directory = await mkdtemp(join(tmpdir(), "auth-ts-"))

  try {
    await linkDrizzle(directory)
    const statements: string[] = []

    for (const [index, schema] of schemas.entries()) {
      await writeFile(join(directory, "auth-schema.ts"), schema)
      // The time in front of it is in seconds, and drizzle-kit continues from the last one.
      statements.push(await runDrizzleKit(directory, dialect, String(index)))
    }

    return statements
  } finally {
    await rm(directory, { recursive: true })
  }
}
