import { createMiddleware, createStart } from "@tanstack/react-start"
import { TRUSTED_ORIGINS } from "./lib/trusted-origins"

const CORS_HEADERS = {
  "access-control-allow-credentials": "true",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers":
    "content-type, authorization, x-auth-transport, x-auth-sessions",
  "access-control-max-age": "600"
}

const cors = createMiddleware().server(async ({ next, request }) => {
  const origin = request.headers.get("origin")
  const trusted = origin !== null && TRUSTED_ORIGINS.includes(origin)

  if (trusted && request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...CORS_HEADERS,
        "access-control-allow-origin": origin,
        vary: "origin"
      }
    })
  }

  const result = await next()
  result.response.headers.append("vary", "origin")
  if (trusted) {
    result.response.headers.set("access-control-allow-origin", origin)
    for (const [name, value] of Object.entries(CORS_HEADERS)) {
      result.response.headers.set(name, value)
    }
  }

  return result
})

const DATA_API_ORIGIN = new URL(import.meta.env.VITE_NEON_DATA_API_URL).origin

const csp = createMiddleware().server(async ({ next }) => {
  const nonce = crypto.randomUUID()
  const result = await next({ context: { nonce } })
  if (!result.response.headers.has("content-security-policy")) {
    result.response.headers.set(
      "content-security-policy",
      [
        "default-src 'none'",
        `script-src 'self' 'nonce-${nonce}'`,
        "style-src 'self'",
        "img-src 'self' data: https://avatars.githubusercontent.com",
        `connect-src 'self' ${DATA_API_ORIGIN}`,
        "manifest-src 'self'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "form-action 'none'",
        // Vite reconnects through a blob worker
        ...(process.env.NODE_ENV === "development" ? ["worker-src blob:"] : [])
      ].join("; ")
    )
  }

  return result
})

export const startInstance = createStart(() => ({
  requestMiddleware: [cors, csp]
}))
