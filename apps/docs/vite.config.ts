import { readdirSync } from "node:fs"
import { cloudflare } from "@cloudflare/vite-plugin"
import tailwindcss from "@tailwindcss/vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import { fumadocsMdx } from "fumadocs-mdx/vite"
import { defineConfig } from "vite"

// Nothing links to these, so the crawler can't find them.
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
  // fumadocs recrawls ~10k package.json files per config load.
  const build = command === "build" || isPreview === true

  return {
    // Vite resolves the tsconfig `paths` itself; vite-tsconfig-paths was doing
    // this before the option existed and warns on every build now that it does.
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
      // No forcedConfig: the plugin imports source.config.ts by path on its own,
      // which is how the upstream example wires it. Passing the module meant
      // importing "./source.config" here, and a config file that Vite's native
      // loader will one day run under Node's ESM rules cannot use an
      // extensionless relative import.
      fumadocsMdx({ updateViteConfig: !build }),
      tailwindcss(),
      // Fully prerendered: the output is static files, served as the Worker's
      // assets. Nothing here needs a server at request time.
      tanstackStart({
        prerender: { enabled: true },
        pages: [
          { path: "/" },
          ...markdownPages,
          {
            // The search index, written once at build time. It is JSON rather
            // than a page, so it needs an explicit filename and must not be
            // crawled for links.
            path: "/api/search",
            prerender: {
              enabled: true,
              outputPath: "/api/search.json",
              crawlLinks: false
            }
          },
          // The two llms.txt documents, written once at build time for the same
          // reason: text, not pages, and nothing in them to crawl.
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
            // The spec as a downloadable file, written once at build time. JSON
            // rather than a page, so it needs an explicit filename.
            path: "/openapi.json",
            prerender: {
              enabled: true,
              outputPath: "/openapi.json",
              crawlLinks: false
            }
          },
          {
            // The Worker serves 404.html for anything that matches no file,
            // which is the only way the not-found component reaches a cold visit
            // to a dead link.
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
