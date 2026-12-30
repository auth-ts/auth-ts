import { defineConfig } from "tsdown"

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/client.ts",
    "src/cli.ts",
    "src/adapters.ts",
    "src/adapters/drizzle.ts",
    "src/adapters/mongodb.ts",
    "src/adapters/sql.ts"
  ],
  platform: "neutral",
  dts: true
})
