import { createFileRoute } from "@tanstack/react-router"
import { auth } from "../../lib/auth"

export const Route = createFileRoute("/auth/action")({
  server: {
    handlers: {
      ANY: auth.handleRequest
    }
  }
})
