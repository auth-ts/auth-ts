import { createFileRoute } from "@tanstack/react-router"
import { createFromSource } from "fumadocs-core/search/server"
import { source } from "~/lib/source"

const server = createFromSource(source)

// Prerendered to a file; see vite.config.ts.
export const Route = createFileRoute("/api/search")({
  server: {
    handlers: {
      GET: () => server.staticGET()
    }
  }
})
