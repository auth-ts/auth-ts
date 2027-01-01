import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    include: ["benchmarks/d1.ts", "benchmarks/cleanup.ts"],
    globalSetup: ["tests/helpers/global_setup.ts"],
    setupFiles: ["tests/helpers/setup.ts"],
    testTimeout: 60_000,
    disableConsoleIntercept: true
  }
})
