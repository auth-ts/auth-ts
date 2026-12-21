import { bindings, defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: "tanstack-start-d1",
    entrypoint: "./src/server.ts",
    compatibilityDate: "2026-12-16",
    compatibilityFlags: ["nodejs_compat"],
    env: {
      DB: bindings.d1({ name: "tanstack-start-d1" })
    }
  }
})
