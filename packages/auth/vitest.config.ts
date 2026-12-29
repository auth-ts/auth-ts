import { basename } from "node:path"
import { defineConfig } from "vitest/config"
import { BaseSequencer, type TestSpecification } from "vitest/node"

// Seconds on GitHub next to other files, the median of 12 runs. All other files take about 2. Only how
// long CI takes depends on these, and any file that isn't here still runs. A slow one that isn't here
// starts last and runs alone at the end of its shard, so add it.
const slowFiles: Record<string, number> = {
  "cli_migrations_databases.test.ts": 66,
  "cli_migrations_copies.test.ts": 64,
  "databases.test.ts": 63,
  "option_migrations_sqlite.test.ts": 61,
  "generated_ids_signin.test.ts": 57,
  "cli.test.ts": 54,
  "cli_migrations.test.ts": 52,
  "drizzle_push.test.ts": 50,
  "id_migrations.test.ts": 46,
  "option_migrations_postgres.test.ts": 46,
  "declarations.test.ts": 44,
  "option_migrations_sqlite_stable.test.ts": 41,
  "cli_ids.test.ts": 39,
  "option_migrations_postgres_stable.test.ts": 36,
  "cli_migrations_branches.test.ts": 34,
  "sessions.test.ts": 34,
  "generated_ids.test.ts": 31,
  "generated_ids_accounts.test.ts": 30,
  "oauth_signup_ids.test.ts": 24,
  "two_factor.test.ts": 22,
  "mongo_database.test.ts": 16,
  "oauth_accounts.test.ts": 15,
  "database_adapter.test.ts": 14,
  "two_factor_methods.test.ts": 14,
  "pending_changes.test.ts": 13,
  "account_switching.test.ts": 11,
  "contact_verification.test.ts": 11
}

function getSeconds({ moduleId }: TestSpecification): number {
  return slowFiles[basename(moduleId)] ?? 2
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
