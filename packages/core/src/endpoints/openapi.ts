import type { AuthConfig } from "../core/auth-config"
import { defineEndpoint } from "../http/define-endpoint"
import { buildOpenAPIDocument } from "../openapi/build-document"

const documents = new WeakMap<
  AuthConfig,
  ReturnType<typeof buildOpenAPIDocument>
>()

/** Get the OpenAPI document. */
export const getOpenAPIDocument = defineEndpoint({
  method: "GET",
  path: "/openapi.json",
  head: true,
  requires: "openapi",
  run: async (internals) => {
    let document = documents.get(internals.config)
    if (!document) {
      document = buildOpenAPIDocument(internals.config)
      documents.set(internals.config, document)
    }

    return { data: document }
  }
})
