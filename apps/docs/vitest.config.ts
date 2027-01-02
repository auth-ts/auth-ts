import { defineConfig } from "vitest/config"

export default defineConfig({
  // The tests run code of the examples, which can have their own copy of these packages, even with
  // the same version. Without this, `vi.mock` would only replace the copy of the docs.
  resolve: { dedupe: ["@tanstack/react-router", "@tanstack/react-start"] },
  test: {
    include: ["tests/**/*.test.ts"],
    // These start servers and a browser. `pnpm test:apps` runs them.
    exclude: ["tests/apps/**"]
  }
})
