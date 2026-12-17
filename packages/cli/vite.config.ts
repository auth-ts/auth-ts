import { chmodSync } from "node:fs"
import { resolve } from "node:path"
import { defineConfig } from "vite"

// Node bin: dependencies install alongside, stay external.
export default defineConfig({
  build: {
    lib: { entry: { cli: "src/cli.ts" }, formats: ["es"] },
    target: "node20",
    minify: false,
    rollupOptions: {
      external: [/^node:/, "jose", /^@auth-ts\/core/],
      output: { banner: "#!/usr/bin/env node" }
    }
  },
  plugins: [
    {
      // Workspace links skip npm's chmod.
      name: "executable-bin",
      writeBundle() {
        chmodSync(resolve(import.meta.dirname, "dist/cli.js"), 0o755)
      }
    }
  ]
})
