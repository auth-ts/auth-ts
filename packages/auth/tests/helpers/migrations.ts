import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import type { Dialect } from "../../src/database_names"

const packageModules = resolve(import.meta.dirname, "../../node_modules")

const exampleModules = resolve(
  import.meta.dirname,
  "../../../../examples/tanstack-start-d1/node_modules"
)

export type DrizzleVersion = "0.45" | "1.0"

export const drizzles: Record<DrizzleVersion, { orm: string; kit: string }> = {
  "0.45": {
    orm: join(packageModules, "drizzle-orm-stable"),
    kit: join(packageModules, "drizzle-kit-stable/bin.cjs")
  },
  // The ones of the example, so this is what an app gets.
  "1.0": {
    orm: join(exampleModules, "drizzle-orm"),
    kit: join(exampleModules, "drizzle-kit/bin.js")
  }
}

// Runs in the directory of an app with this version of Drizzle.
export async function inApp<Result>(
  version: DrizzleVersion,
  run: (directory: string) => Promise<Result>
): Promise<Result> {
  const directory = await mkdtemp(join(tmpdir(), "auth-ts-"))

  try {
    await mkdir(join(directory, "node_modules"))
    await symlink(drizzles[version].orm, join(directory, "node_modules/drizzle-orm"), "dir")
    return await run(directory)
  } finally {
    await rm(directory, { recursive: true })
  }
}

export async function execDrizzleKit(
  version: DrizzleVersion,
  directory: string,
  parameters: string[]
): Promise<string> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [drizzles[version].kit, ...parameters],
    { cwd: directory }
  )

  return stdout
}

// The tables of a schema, as the app imports them.
export async function importSchema(
  version: DrizzleVersion,
  schema: string
): Promise<Record<string, any>> {
  return await inApp(version, async (directory) => {
    const file = join(directory, "auth-schema.ts")
    await writeFile(file, schema)
    return (await import(file)) as Record<string, any>
  })
}

// Returns the SQL of the new migrations. It's empty if drizzle-kit found no changes.
async function generateMigration(
  version: DrizzleVersion,
  directory: string,
  parameters: string[]
): Promise<string> {
  const migrations = join(directory, "migrations")

  // Drizzle 1.0 has a folder for each migration.
  const list = async () =>
    existsSync(migrations)
      ? (await readdir(migrations, { recursive: true })).filter((name) => name.endsWith(".sql"))
      : []

  const applied = await list()

  const output = await execDrizzleKit(version, directory, [
    "generate",
    "--out=./migrations",
    ...parameters
  ])

  const created = (await list()).filter((name) => !applied.includes(name))

  // Version 0.31 can fail without an exit code.
  if (created.length === 0 && !output.includes("No schema changes")) {
    throw new Error(`drizzle-kit created no migration: ${output}`)
  }

  const files = created.map((name) => readFile(join(migrations, name), "utf8"))
  return (await Promise.all(files)).join("\n")
}

// Runs the drizzle-kit of the example. It's only found in a directory with a link to it.
export async function runDrizzleKit(
  directory: string,
  dialect: Dialect,
  name: string,
  schema = "./auth-schema.ts",
  ...parameters: string[]
): Promise<string> {
  return await generateMigration("1.0", directory, [
    `--dialect=${dialect}`,
    `--schema=${schema}`,
    `--name=${name}`,
    ...parameters
  ])
}

export async function linkDrizzle(directory: string): Promise<void> {
  await symlink(exampleModules, join(directory, "node_modules"), "dir")
}

// One migration for each schema, in order.
export async function generateMigrations(
  dialect: Dialect,
  schemas: string[],
  version: DrizzleVersion = "1.0"
): Promise<string[]> {
  return await inApp(version, async (directory) => {
    const statements: string[] = []

    for (const [index, schema] of schemas.entries()) {
      await writeFile(join(directory, "auth-schema.ts"), schema)

      statements.push(
        await generateMigration(version, directory, [
          `--dialect=${dialect}`,
          "--schema=./auth-schema.ts",
          // The time in front of it is in seconds, and drizzle-kit continues from the last one.
          `--name=${index}`
        ])
      )
    }

    return statements
  })
}
