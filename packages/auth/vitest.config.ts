import { basename } from "node:path"
import { defineConfig } from "vitest/config"
import { BaseSequencer, type TestSpecification } from "vitest/node"

// Seconds of CPU time, with the processes they start. All other files take about 5. Only how long
// CI takes depends on these, and any file that isn't here still runs.
const slowFiles: Record<string, number> = {
  "cli.test.ts": 67,
  "option_migrations_sqlite.test.ts": 64,
  "option_migrations_postgres.test.ts": 58,
  "cli_migrations.test.ts": 51,
  "cli_migrations_copies.test.ts": 48,
  "cli_migrations_databases.test.ts": 48,
  "option_migrations_sqlite_stable.test.ts": 47,
  "drizzle_push.test.ts": 42,
  "option_migrations_postgres_stable.test.ts": 42,
  "declarations.test.ts": 40,
  "id_migrations.test.ts": 40,
  "databases.test.ts": 25,
  "generated_ids_accounts.test.ts": 20,
  "generated_ids_signin.test.ts": 20,
  "generated_ids.test.ts": 12,
  "oauth_signup_ids.test.ts": 12
}

function getSeconds({ moduleId }: TestSpecification): number {
  return slowFiles[basename(moduleId)] ?? 5
}

function slowestFirst(files: TestSpecification[]): TestSpecification[] {
  return files.toSorted((a, b) => getSeconds(b) - getSeconds(a))
}

// Vitest splits files by a hash of their path, and starts the largest ones first. Neither says how
// long they take.
class Sequencer extends BaseSequencer {
  // Gives each file to the shard with the least to do. Every shard makes the same list, so each
  // file is in exactly one.
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!
    const shards = Array.from({ length: count }, () => ({ seconds: 0, files: [] as typeof files }))
    const byPath = files.toSorted((a, b) => (a.moduleId < b.moduleId ? -1 : 1))

    for (const file of slowestFirst(byPath)) {
      const shard = shards.reduce((least, other) => (other.seconds < least.seconds ? other : least))
      shard.seconds += getSeconds(file)
      shard.files.push(file)
    }

    return shards[index - 1]!.files
  }

  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = await super.sort(files)
    return this.ctx.config.shard ? slowestFirst(sorted) : sorted
  }
}

// Such as mongodb-7, to run the tests on MongoDB with an older driver.
const { MONGODB_DRIVER: mongodb = "mongodb" } = process.env

export default defineConfig({
  resolve: { alias: { mongodb } },
  test: {
    globalSetup: ["tests/helpers/global_setup.ts"],
    setupFiles: ["tests/helpers/setup.ts"],
    sequence: { sequencer: Sequencer },
    // The tests on Postgres take a few seconds on GitHub.
    testTimeout: 20_000
  }
})
