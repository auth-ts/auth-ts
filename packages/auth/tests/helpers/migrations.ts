import { execFile } from "node:child_process"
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

// One migration for each schema, in order.
export async function generateMigrations(dialect: Dialect, schemas: string[]): Promise<string[]> {
  const directory = await mkdtemp(join(tmpdir(), "auth-ts-"))
  const migrations = join(directory, "migrations")

  try {
    await symlink(exampleModules, join(directory, "node_modules"), "dir")
    const applied: string[] = []
    const statements: string[] = []

    for (const [index, schema] of schemas.entries()) {
      await writeFile(join(directory, "auth-schema.ts"), schema)

      await promisify(execFile)(
        process.execPath,
        [
          join(exampleModules, "drizzle-kit/bin.js"),
          "generate",
          `--dialect=${dialect}`,
          "--schema=./auth-schema.ts",
          "--out=./migrations",
          // The time in front of it is in seconds, and drizzle-kit continues from the last one.
          `--name=${index}`
        ],
        { cwd: directory }
      )

      const created = (await readdir(migrations)).filter((name) => !applied.includes(name))
      applied.push(...created)

      const files = created.map((name) => readFile(join(migrations, name, "migration.sql"), "utf8"))
      statements.push((await Promise.all(files)).join("\n"))
    }

    return statements
  } finally {
    await rm(directory, { recursive: true })
  }
}
