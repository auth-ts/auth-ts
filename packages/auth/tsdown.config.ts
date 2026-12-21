import { defineConfig } from "tsdown"

export default defineConfig({
  entry: ["src/index.ts", "src/client.ts"],
  platform: "neutral",
  dts: true
})
