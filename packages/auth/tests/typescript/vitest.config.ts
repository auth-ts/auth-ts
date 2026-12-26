import { availableParallelism } from "node:os"
import { defineConfig, type ViteUserConfig } from "vitest/config"

const config: ViteUserConfig = defineConfig({
  test: {
    include: ["tests/typescript/versions.ts"],
    globalSetup: ["tests/helpers/global_setup.ts"],
    setupFiles: ["tests/helpers/setup.ts"],
    // Each version runs two compilers at once.
    maxConcurrency: Math.max(1, Math.floor(availableParallelism() / 2)),
    testTimeout: 300_000,
    hookTimeout: 300_000
  }
})

export default config
