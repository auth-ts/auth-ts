import handler from "@tanstack/react-start/server-entry"
import { auth } from "./lib/auth"

declare module "@tanstack/react-start" {
  interface Register {
    server: { requestContext: { nonce: string } }
  }
}

export default {
  async fetch(request: Request): Promise<Response> {
    const authResponse = await auth.handleRequest(request)
    if (authResponse !== null) {
      return authResponse
    }

    const nonce = crypto.randomUUID()
    const page = await handler.fetch(request, { context: { nonce } })
    const response = new Response(page.body, page)
    response.headers.set("Cache-Control", "no-cache, no-store, must-revalidate")
    if (import.meta.env.PROD) {
      response.headers.set(
        "Content-Security-Policy",
        `default-src 'none'; script-src 'self' 'nonce-${nonce}'; base-uri 'none'; img-src 'self'; connect-src 'self'; style-src 'self'; frame-ancestors 'none'; form-action 'none'`
      )
    }
    return response
  },
  async scheduled(): Promise<void> {
    await auth.clearData()
  }
}
