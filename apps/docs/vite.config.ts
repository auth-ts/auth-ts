import { readdirSync } from "node:fs"
import tailwindcss from "@tailwindcss/vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import { fumadocsMdx } from "fumadocs-mdx/vite"
import { defineConfig } from "vite"

const pages = readdirSync("content/docs", { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith(".mdx"))
  .map((path) => "/docs/" + path.replace(/\.mdx$/, "").replace(/(^|\/)index$/, ""))
  .map((path) => path.replace(/\/$/, ""))

export default defineConfig(({ command }) => ({
  resolve: {
    tsconfigPaths: true,
    alias: [{ find: /^use-sync-external-store\/shim$/, replacement: "react" }]
  },
  css: {
    postcss: {
      plugins: [
        {
          // Fontsource uses `swap`, so text changes font when Inter arrives late, on a slow
          // connection. With `optional`, the page keeps its first font until it's loaded again.
          postcssPlugin: "optional-fonts",
          Declaration: {
            "font-display": (declaration) => {
              declaration.value = "optional"
            }
          }
        }
      ]
    }
  },
  plugins: [
    fumadocsMdx({ updateViteConfig: command === "serve" }),
    tailwindcss(),
    tanstackStart({
      prerender: { enabled: true, crawlLinks: false, failOnError: true, concurrency: 4 },
      pages: [
        ...["/", ...pages].map((path) => ({ path })),
        ...["/pages.json", "/search.json"].map((path) => ({
          path,
          prerender: { enabled: true, outputPath: path }
        }))
      ]
    }),
    react()
  ],
  environments: {
    ssr: {
      optimizeDeps: {
        include: [
          "fumadocs-core/server",
          "fumadocs-core/source/schema",
          "fumadocs-mdx/runtime/macro"
        ]
      }
    }
  },
  server: { port: 3018 },
  // Prerendering starts this server. `localhost` can be two addresses, and a busy computer may try
  // the wrong one.
  preview: { host: "127.0.0.1" }
}))
