import { createCodeUsageGeneratorRegistry } from "fumadocs-openapi/requests/generators"
import { curl } from "fumadocs-openapi/requests/generators/curl"
import { javascript } from "fumadocs-openapi/requests/generators/javascript"
import { createOpenAPIPage } from "fumadocs-openapi/ui"

const codeUsages = createCodeUsageGeneratorRegistry()
codeUsages.add("curl", curl)
codeUsages.add("js", javascript)

// Not from lib/openapi: it touches the filesystem.
const apiURL = import.meta.env.VITE_PLAYGROUND_API_URL as string | undefined

export const OpenAPIPage = createOpenAPIPage({
  codeUsages,
  playground: {
    enabled: Boolean(apiURL),
    fetchOptions: {
      // Cross-origin requests MUST include browser session cookies.
      onRequestInit: (init) => ({ ...init, credentials: "include" })
    }
  }
})
