import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PGlite } from "@electric-sql/pglite"
import type { TestProject } from "vitest/node"

declare module "vitest" {
  export interface ProvidedContext {
    emptyPostgresFile: string
  }
}

// Loading a copy of an empty database is much faster than creating one.
export default async function createEmptyPostgres({
  provide
}: TestProject): Promise<() => Promise<void>> {
  const directory = await mkdtemp(join(tmpdir(), "auth-ts-"))
  const file = join(directory, "postgres.tar")
  const client = await PGlite.create()
  const data = await client.dumpDataDir("none")
  await client.close()
  await writeFile(file, data.stream())
  provide("emptyPostgresFile", file)
  return () => rm(directory, { recursive: true })
}
