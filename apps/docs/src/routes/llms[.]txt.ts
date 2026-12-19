import { createFileRoute } from "@tanstack/react-router"
import { llms } from "fumadocs-core/source"
import { source } from "~/lib/source"

// Prerendered to a file; see vite.config.ts.
export const Route = createFileRoute("/llms.txt")({
  server: {
    handlers: {
      GET: async () =>
        new Response(await llms(source).index(), {
          headers: { "content-type": "text/plain; charset=utf-8" }
        })
    }
  }
})
