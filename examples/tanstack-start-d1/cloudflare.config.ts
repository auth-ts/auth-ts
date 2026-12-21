import { bindings, defineConfig, triggers } from "cf/config"

export default defineConfig({
  worker: {
    name: "tanstack-start-d1",
    entrypoint: "./src/server.ts",
    compatibilityDate: "2026-12-16",
    compatibilityFlags: ["nodejs_compat"],
    env: {
      DB: bindings.d1({ id: "00000000-0000-4000-8000-000000000000", name: "tanstack-start-d1" })
    },
    triggers: [triggers.scheduled({ schedule: "0 0 * * *" })]
  }
})
