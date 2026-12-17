import { createFileRoute } from "@tanstack/react-router"
import { getLLMFullText } from "~/lib/source"

// Prerendered to a file; see vite.config.ts.
export const Route = createFileRoute("/llms-full.txt")({
  server: {
    handlers: {
      GET: async () =>
        new Response(await getLLMFullText(), {
          headers: { "content-type": "text/plain; charset=utf-8" }
        })
    }
  }
})
