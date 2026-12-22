import { bindings, defineConfig, triggers } from "cf/config"

export default defineConfig({
  worker: {
    name: "tanstack-start-neon",
    entrypoint: "./src/server.ts",
    compatibilityDate: "2026-12-16",
    compatibilityFlags: ["nodejs_compat"],
    env: {
      DATABASE_URL: bindings.secret(),
      // Remove the ones you don't use before you deploy.
      GOOGLE_CLIENT_ID: bindings.secret(),
      GOOGLE_CLIENT_SECRET: bindings.secret(),
      GITHUB_CLIENT_ID: bindings.secret(),
      GITHUB_CLIENT_SECRET: bindings.secret(),
      TOTP_ENCRYPTION_KEY: bindings.secret()
    },
    triggers: [triggers.scheduled({ schedule: "0 0 * * *" })]
  }
})
