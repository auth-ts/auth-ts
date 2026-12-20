import { resolve } from "node:path"
import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: {
    // Test core's source, so no rebuild needed.
    alias: {
      "@auth-ts/core/testing": resolve(
        import.meta.dirname,
        "../core/src/testing.ts"
      ),
      "@auth-ts/core": resolve(import.meta.dirname, "../core/src/index.ts")
    }
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Each test spawns the CLI several times
    testTimeout: 30_000
  }
})
