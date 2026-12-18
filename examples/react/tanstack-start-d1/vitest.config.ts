import { resolve } from "node:path"
import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    environment: "node",
    // Starts workerd outside the first test's timeout
    setupFiles: ["tests/cloudflare-workers.ts"],
    // Every test runs the whole app
    testTimeout: 30_000,
    hookTimeout: 30_000
  },
  resolve: {
    alias: [
      // Miniflare's local D1, migrated
      {
        find: "cloudflare:workers",
        replacement: resolve(import.meta.dirname, "tests/cloudflare-workers.ts")
      }
    ]
  }
})
