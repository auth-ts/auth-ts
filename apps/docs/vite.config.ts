import { readdirSync } from "node:fs"
import { cloudflare } from "@cloudflare/vite-plugin"
import tailwindcss from "@tailwindcss/vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import { fumadocsMdx } from "fumadocs-mdx/vite"
import { defineConfig } from "vite"

// Unlinked pages; the crawler can't find them.
const markdownPages = readdirSync(new URL("content/docs", import.meta.url), {
  recursive: true,
  encoding: "utf8"
})
  .filter((file) => file.endsWith(".mdx"))
  .map((file) => {
    const slug = file
      .replace(/\.mdx$/, "")
      .split("/")
      .filter((segment) => !segment.startsWith("(") && segment !== "index")
      .join("/")
    const path = `/llms.mdx/docs${slug ? `/${slug}` : ""}.md`

    return {
      path,
      prerender: { enabled: true, outputPath: path, crawlLinks: false }
    }
  })

export default defineConfig(({ command, isPreview }) => {
  // fumadocs recrawls ~10k package.json files per load.
  const build = command === "build" || isPreview === true

  return {
    resolve: {
      tsconfigPaths: true,
      alias: build
        ? [{ find: /^use-sync-external-store\/shim$/, replacement: "react" }]
        : []
    },
    plugins: [
      cloudflare(
        build
          ? {
              prerenderWorker: {
                viteEnvironment: { name: "ssr" },
                config: ({ entryWorkerConfig }) => ({
                  name: `${entryWorkerConfig.name}-prerender`,
                  compatibilityDate: entryWorkerConfig.compatibilityDate,
                  compatibilityFlags: ["nodejs_compat"],
                  entrypoint: "./src/prerender.ts"
                })
              }
            }
          : {
              // Only dev renders at request time.
              config: (config) => ({
                ...config,
                worker: {
                  ...config.worker,
                  compatibilityFlags: ["nodejs_compat"],
                  entrypoint: "@tanstack/react-start/server-entry"
                }
              })
            }
      ),
      // No forcedConfig: Node ESM rejects extensionless imports.
      fumadocsMdx({ updateViteConfig: !build }),
      tailwindcss(),
      tanstackStart({
        prerender: { enabled: true },
        pages: [
          { path: "/" },
          ...markdownPages,
          {
            path: "/api/search",
            prerender: {
              enabled: true,
              outputPath: "/api/search.json",
              crawlLinks: false
            }
          },
          {
            path: "/llms.txt",
            prerender: {
              enabled: true,
              outputPath: "/llms.txt",
              crawlLinks: false
            }
          },
          {
            path: "/llms-full.txt",
            prerender: {
              enabled: true,
              outputPath: "/llms-full.txt",
              crawlLinks: false
            }
          },
          {
            path: "/api/pages.json",
            prerender: {
              enabled: true,
              outputPath: "/api/pages.json",
              crawlLinks: false
            }
          },
          {
            path: "/openapi.json",
            prerender: {
              enabled: true,
              outputPath: "/openapi.json",
              crawlLinks: false
            }
          },
          {
            // Worker serves 404.html for unmatched paths.
            path: "/404",
            prerender: {
              enabled: true,
              outputPath: "/404.html",
              crawlLinks: false
            }
          }
        ]
      }),
      react()
    ],
    environments: {
      ssr: {
        optimizeDeps: {
          // The scanner misses imports fumadocs generates.
          include: [
            "fumadocs-core/server",
            "fumadocs-core/source/schema",
            "fumadocs-mdx/runtime/macro"
          ]
        }
      }
    },
    server: { port: 3000 }
  }
})
