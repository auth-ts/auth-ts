import { createFileRoute } from "@tanstack/react-router"
import { apiDocument } from "~/lib/openapi"

// Prerendered to a file; see vite.config.ts.
export const Route = createFileRoute("/openapi.json")({
  server: {
    handlers: {
      GET: () => Response.json(apiDocument())
    }
  }
})
