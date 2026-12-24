import { createRequire } from "node:module"
import { cloudflare } from "@cloudflare/vite-plugin"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import { defineConfig, type Rolldown } from "vite"

// The MongoDB driver needs this package, but the dev server takes it for the one in Node.js.
const punycode: Rolldown.Plugin = {
  name: "punycode",
  resolveId: {
    filter: { id: /^punycode\/$/ },
    handler: (id, importer) => createRequire(importer!).resolve(id)
  }
}

export default defineConfig({
  environments: { ssr: { optimizeDeps: { rolldownOptions: { plugins: [punycode] } } } },
  plugins: [cloudflare({ viteEnvironment: { name: "ssr" } }), tanstackStart(), viteReact()]
})
