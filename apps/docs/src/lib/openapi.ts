import { buildOpenAPIDocument } from "@auth-ts/core"
import type { OpenAPIOptions } from "fumadocs-openapi/server"
import { createOpenAPI } from "fumadocs-openapi/server"

// Served as /openapi.json; server stays relative.
export function apiDocument() {
  return buildOpenAPIDocument()
}

// Upstream reads the playground target from servers.
function renderedDocument() {
  const playgroundURL = import.meta.env.VITE_PLAYGROUND_API_URL as
    | string
    | undefined
  const built = buildOpenAPIDocument()

  return playgroundURL ? { ...built, servers: [{ url: playgroundURL }] } : built
}

// Upstream's stricter type is not exported.
const input = {
  "auth-ts": renderedDocument
} as unknown as OpenAPIOptions["input"]

export const openapi = createOpenAPI({ input })

export const tagOrder = apiDocument().tags.map((tag) => tag.name)

export function tagSlug(tag: string) {
  return tag.toLowerCase().replace(/\s+/g, "-")
}

export function routeSegments(path: string) {
  // A literal brace 404s once encoded.
  return path
    .split("/")
    .filter(Boolean)
    .map((segment) => segment.replace(/[{}]/g, "").replace(/^\.+/, ""))
}
