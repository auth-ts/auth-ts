import handler from "@tanstack/react-start/server-entry"
import { auth } from "./lib/auth"

export { MongoDBConnection } from "./lib/mongodb-connection"

declare module "@tanstack/react-start" {
  interface Register {
    server: { requestContext: { nonce: string } }
  }
}

export default {
  async fetch(request: Request): Promise<Response> {
    const nonce = crypto.randomUUID()
    const page = await handler.fetch(request, { context: { nonce } })
    const response = new Response(page.body, page)
    response.headers.set("Cache-Control", "no-cache, no-store, must-revalidate")
    response.headers.set("X-Content-Type-Options", "nosniff")

    if (response.headers.get("Referrer-Policy") !== "no-referrer") {
      response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin")
    }

    if (import.meta.env.PROD) {
      response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")

      response.headers.set(
        "Content-Security-Policy",
        `default-src 'none'; script-src 'self' 'nonce-${nonce}'; base-uri 'none'; object-src 'none'; img-src 'self' https://avatars.githubusercontent.com https://lh3.googleusercontent.com; connect-src 'self'; style-src 'self'; frame-ancestors 'none'; form-action 'none'`
      )
    }

    return response
  },
  async scheduled(): Promise<void> {
    await auth.cleanDatabase()
  }
}
