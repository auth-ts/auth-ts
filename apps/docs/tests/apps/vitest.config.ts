import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    include: ["tests/apps/**/*.test.ts"],
    globalSetup: ["tests/apps/global_setup.ts"],
    // Each file starts servers and a browser.
    maxWorkers: 3,
    testTimeout: 90_000,
    hookTimeout: 90_000
  }
})
