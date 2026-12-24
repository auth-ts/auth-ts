import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { beforeAll, expect } from "vitest"
import type { Dialect } from "../../src/database_names"
import { runCLI } from "./cli"
import { directory, withPasskeys } from "./cli_migrations"
import { linkDrizzle, runDrizzleKit } from "./migrations"

// Migrations with passkeys that drizzle-kit wrote, to put in different places.
export const histories = {} as Record<Dialect, string>

beforeAll(async () => {
  const parent = await mkdtemp(join(tmpdir(), "auth-ts-"))

  await Promise.all(
    (["sqlite", "postgresql"] as const).map(async (dialect) => {
      const history = join(parent, dialect)
      await mkdir(history)
      await linkDrizzle(history)
      await writeFile(join(history, "auth.ts"), withPasskeys("{}", dialect))
      expect((await runCLI(history, "generate")).code).toBe(0)
      await runDrizzleKit(history, dialect, "auth")
      histories[dialect] = join(history, "migrations")
    })
  )

  return () => rm(parent, { recursive: true })
}, 45_000)

export async function copyHistory(to: string, dialect: Dialect = "sqlite"): Promise<void> {
  await cp(histories[dialect], join(directory, to), { recursive: true })
}
