import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, expect } from "vitest"
import type { Dialect } from "../../src/database_names"
import { config, runCLI } from "./cli"
import { linkDrizzle } from "./migrations"

export let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "auth-ts-"))
  await linkDrizzle(directory)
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
  config
    .replace("createAuthDatabase({", `createAuthDatabase({ dialect: "${dialect}",`)
    .replace(
      "CodeEmail: send\n  },",
      "CodeEmail: send,\n    sendIdentityVerificationEmailCode: send\n  },"
    )

export async function expectCompared(result: ReturnType<typeof runCLI>): Promise<void> {
  const { code, output } = await result
  expect(code).toBe(0)

  expect(output).toMatch(
    /^Wrote auth-schema\.ts\nIt didn't exist, so your config was compared with migrations\/\w+\/snapshot\.json\./
  )
}

export const authTables: string[] = ["session", "user", "verification"]
