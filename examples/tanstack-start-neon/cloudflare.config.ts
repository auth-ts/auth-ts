import { bindings, defineConfig, triggers } from "cf/config"

export default defineConfig({
  worker: {
    name: "tanstack-start-neon",
    entrypoint: "./src/server.ts",
    compatibilityDate: "2026-12-16",
    compatibilityFlags: ["nodejs_compat"],
    env: {
      DATABASE_URL: bindings.secret()
    },
    triggers: [triggers.scheduled({ schedule: "0 0 * * *" })]
  }
})
