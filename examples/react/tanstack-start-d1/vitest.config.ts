import { resolve } from "node:path"
import { defineConfig } from "vitest/config"

export default defineConfig({
  // Starts workerd outside the first test's timeout
  test: { environment: "node", setupFiles: ["tests/cloudflare-workers.ts"] },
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
