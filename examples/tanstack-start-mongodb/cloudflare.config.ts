import { bindings, defineConfig, exports, triggers } from "cf/config"
import * as entrypoint from "./src/server" with { type: "cf-worker" }

export default defineConfig({
  worker: {
    name: "tanstack-start-mongodb",
    entrypoint,
    compatibilityDate: "2026-12-16",
    compatibilityFlags: ["nodejs_compat"],
    env: {
      MONGODB_URI: bindings.secret(),
      // Remove the ones you don't use before you deploy.
      GOOGLE_CLIENT_ID: bindings.secret(),
      GOOGLE_CLIENT_SECRET: bindings.secret(),
      GITHUB_CLIENT_ID: bindings.secret(),
      GITHUB_CLIENT_SECRET: bindings.secret(),
      TOTP_ENCRYPTION_KEY: bindings.secret()
    },
    exports: { MongoDBConnection: exports.durableObject({ storage: "sqlite" }) },
    triggers: [triggers.scheduled({ schedule: "0 0 * * *" })]
  }
})
