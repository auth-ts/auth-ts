import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach } from "vitest"
import type { Dialect } from "../../src/database_names"
import { config, runCLI } from "./cli"
import { linkDrizzle } from "./migrations"

export let directory: string

// Everything below uses the last one.
export async function createDirectory(): Promise<string> {
  directory = await mkdtemp(join(tmpdir(), "auth-ts-"))
  await linkDrizzle(directory)
  return directory
}

beforeEach(async () => {
  await createDirectory()
})

afterEach(async () => {
  await rm(directory, { recursive: true })
})

export async function write(file: string, content: string): Promise<void> {
  await mkdir(dirname(join(directory, file)), { recursive: true })
  await writeFile(join(directory, file), content)
}

export const read = (file: string): Promise<string> => readFile(join(directory, file), "utf8")
export const run = (...parameters: string[]): ReturnType<typeof runCLI> =>
  runCLI(directory, "generate", ...parameters)

export const withPasskeys = (passkey = "{}", dialect: Dialect = "sqlite"): string =>
  withoutPasskeys(dialect).replace("rateLimit:", `passkey: ${passkey},\n  rateLimit:`)

export const withoutPasskeys = (dialect: Dialect = "sqlite"): string =>
  config.replace('dialect: "sqlite"', `dialect: "${dialect}"`)

export const authTables: string[] = ["session", "user", "verification"]
