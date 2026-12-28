import { defineConfig } from "tsdown"

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/client.ts",
    "src/cli.ts",
    "src/adapters.ts",
    "src/adapters/mongodb.ts"
  ],
  platform: "neutral",
  dts: true
})
