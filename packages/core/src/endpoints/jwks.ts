import { AuthApiError } from "../http/auth-api-error"
import { defineEndpoint } from "../http/define-endpoint"
import type { EndpointDocs } from "../openapi/endpoint-docs"

/** OpenAPI metadata for `GET /jwks`. */
export const getJwksDocs: EndpointDocs<never> = {
  description: "Only served when jwks.json is configured.",
  tag: "Discovery",
  auth: "none",
  responses: {
    200: {
      description: "The public key set, as given.",
      schema: { type: "object" }
    }
  }
}

/** Get the public key set. */
export const getJwks = defineEndpoint({
  method: "GET",
  path: "/jwks",
  head: true,
  requires: "jwks",
  run: async (internals) => {
    const json = internals.config.jwks?.json
    if (json === undefined) throw new AuthApiError("not_found")

    // The only cacheable response here.
    return {
      data: json,
      headers: new Headers({ "cache-control": "public, max-age=3600" })
    }
  }
})
