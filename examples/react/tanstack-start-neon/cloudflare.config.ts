import { bindings, defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: "tanstack-start-neon-example",
    compatibilityDate: "2026-08-21",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "@tanstack/react-start/server-entry",
    observability: {
      enabled: true
    },
    env: {
      DATABASE_URL: bindings.secret(),
      JWT_PRIVATE_KEY: bindings.secret(),
      AUTH_SECRET: bindings.secret(),
      GITHUB_CLIENT_ID: bindings.secret(),
      GITHUB_CLIENT_SECRET: bindings.secret()
    }
  }
})
