import { AuthApiError } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import { joinBasePath } from "../../shared/base-path"

/** OpenAPI metadata for `GET /.well-known/openid-configuration`. */
export const getDiscoveryDocs: EndpointDocs<never> = {
  description:
    "For verifiers that take an issuer URL and find the keys themselves.",
  tag: "Discovery",
  auth: "none",
  responses: {
    200: { description: "The discovery document.", schema: { type: "object" } }
  }
}

/** Get the OIDC discovery document. */
export const getDiscovery = defineEndpoint({
  method: "GET",
  path: "/.well-known/openid-configuration",
  head: true,
  requires: "baseURL",
  run: async (internals) => {
    const { issuer, basePath, baseURL, jwks } = internals.config
    if (!issuer || !baseURL) throw new AuthApiError("not_found")

    // The fallback is where `keygen` writes it.
    const jwksUri =
      jwks?.url ??
      (jwks?.json !== undefined
        ? `${baseURL}${joinBasePath(basePath, "/jwks")}`
        : `${baseURL}/jwks.json`)

    return {
      data: {
        issuer,
        jwks_uri: jwksUri,
        response_types_supported: ["id_token"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: [internals.config.jwt.alg]
      }
    }
  }
})
