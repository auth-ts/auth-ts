import { createFileRoute } from "@tanstack/react-router"
import { pageIndex } from "~/lib/source"

export const Route = createFileRoute("/api/pages.json")({
  server: {
    handlers: {
      GET: () => Response.json(pageIndex)
    }
  }
})
