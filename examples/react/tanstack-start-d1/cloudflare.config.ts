import { bindings, defineConfig } from "cf/config"

export default defineConfig(({ mode }) => ({
  worker: {
    name: "demo",
    compatibilityDate: "2026-08-21",
    domains: ["demo.authts.dev"],
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "@tanstack/react-start/server-entry",
    observability: {
      enabled: true
    },
    env: {
      // pnpm dev migrates this local id
      DB: bindings.d1(
        mode === "development"
          ? { id: "00000000-0000-4000-8000-000000000000" }
          : { name: "demo" }
      ),
      JWT_PRIVATE_KEY: bindings.secret(),
      AUTH_SECRET: bindings.secret(),
      GITHUB_CLIENT_ID: bindings.secret(),
      GITHUB_CLIENT_SECRET: bindings.secret()
    }
  }
}))
