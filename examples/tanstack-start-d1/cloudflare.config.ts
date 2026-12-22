import { bindings, defineConfig, triggers } from "cf/config"

export default defineConfig(({ mode }) => {
  // https://demo.authts.dev is built with `--mode demo`. Your app only needs the other values.
  const demo = mode === "demo"

  return {
    worker: {
      name: demo ? "demo" : "tanstack-start-d1",
      entrypoint: "./src/server.ts",
      compatibilityDate: "2026-12-16",
      compatibilityFlags: ["nodejs_compat"],
      domains: demo ? ["demo.authts.dev"] : undefined,
      env: {
        DB: demo
          ? bindings.d1({ id: "60d16f3a-5df8-435d-9da2-2222c3b065ba", name: "auth-ts-demo" })
          : bindings.d1({ id: "00000000-0000-4000-8000-000000000000", name: "tanstack-start-d1" }),
        // Remove the ones you don't use before you deploy.
        GOOGLE_CLIENT_ID: demo ? undefined : bindings.secret(),
        GOOGLE_CLIENT_SECRET: demo ? undefined : bindings.secret(),
        GITHUB_CLIENT_ID: bindings.secret(),
        GITHUB_CLIENT_SECRET: bindings.secret(),
        TOTP_ENCRYPTION_KEY: demo ? undefined : bindings.secret()
      },
      triggers: [triggers.scheduled({ schedule: "0 0 * * *" })]
    }
  }
})
