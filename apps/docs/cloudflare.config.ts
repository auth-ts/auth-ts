import { defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: "auth-ts",
    compatibilityDate: "2026-08-21",
    domains: ["authts.dev"],
    assets: {
      htmlHandling: "drop-trailing-slash",
      notFoundHandling: "404-page"
    }
  }
})
