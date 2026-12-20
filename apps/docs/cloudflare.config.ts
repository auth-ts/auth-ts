import { defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: "authts-dev",
    compatibilityDate: "2026-08-21",
    assets: {
      htmlHandling: "drop-trailing-slash",
      notFoundHandling: "404-page"
    }
  }
})
