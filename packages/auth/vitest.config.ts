import { basename } from "node:path"
import { defineConfig } from "vitest/config"
import { BaseSequencer, type TestSpecification } from "vitest/node"

// Over 10 seconds on GitHub, slowest first. Only the time depends on this list, and any file that
// isn't on it still runs.
const slowFiles = [
  "option_migrations_sqlite_stable.test.ts",
  "sessions.test.ts",
  "cli.test.ts",
  "cli_migrations_databases.test.ts",
  "option_migrations_postgres_stable.test.ts",
  "cli_migrations.test.ts",
  "option_migrations_sqlite.test.ts",
  "cli_migrations_copies.test.ts",
  "option_migrations_postgres.test.ts",
  "drizzle_push.test.ts",
  "pending_changes.test.ts",
  "databases.test.ts",
  "contact_verification.test.ts",
  "optional_columns.test.ts",
  "two_factor_methods.test.ts",
  "oauth_accounts.test.ts",
  "verification_index.test.ts",
  "database_adapter.test.ts"
]

function getRank({ moduleId }: TestSpecification): number {
  const index = slowFiles.indexOf(basename(moduleId))
  return index === -1 ? slowFiles.length : index
}

function slowestFirst(files: TestSpecification[]): TestSpecification[] {
  return files.toSorted((a, b) => getRank(a) - getRank(b))
}

// Vitest splits files by a hash of their path, and starts the largest ones first. Neither says how
// long they take.
class Sequencer extends BaseSequencer {
  // Every shard makes the same list and takes its own turns, so each file is in exactly one. The
  // order of the turns is reversed each round, so the shard with the slowest file isn't always first.
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!
    const byPath = files.toSorted((a, b) => (a.moduleId < b.moduleId ? -1 : 1))

    return slowestFirst(byPath).filter((_, position) => {
      const turn = position % (count * 2)
      return turn === index - 1 || turn === count * 2 - index
    })
  }

  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return slowestFirst(await super.sort(files))
  }
}

export default defineConfig({
  test: {
    globalSetup: ["tests/helpers/global_setup.ts"],
    setupFiles: ["tests/helpers/setup.ts"],
    sequence: { sequencer: Sequencer },
    // The tests on Postgres take a few seconds on GitHub.
    testTimeout: 20_000
  }
})
