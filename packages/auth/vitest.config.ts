import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    globalSetup: ["tests/helpers/global_setup.ts"],
    setupFiles: ["tests/helpers/setup.ts"],
    // The tests on Postgres take a few seconds on GitHub.
    testTimeout: 20_000
  }
})
