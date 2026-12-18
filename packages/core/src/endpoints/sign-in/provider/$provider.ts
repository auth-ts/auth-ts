import { AuthApiError, notFound } from "../../../http/auth-api-error"
import { defineEndpoint } from "../../../http/define-endpoint"
import { readBody } from "../../../http/read-body"
import { validateAdditionalFields } from "../../../http/validate-additional-fields"
import { getProvider } from "../../../oauth/providers/get-provider"
import { startProviderFlow } from "../../../oauth/start-provider-flow"
import type { EndpointDocs } from "../../../openapi/endpoint-docs"
import { isBearerTransport } from "../../../shared/session-transport"

/** Input for starting an OAuth sign-in. */
export interface SignInWithProviderInput {
  provider: string
  /** Path, or URL on a trusted origin, to return to; else `/`. */
  redirect?: string
  /** Where a failed flow returns to, with the code in `?error=`. */
  errorRedirect?: string
  additionalFields?: Record<string, unknown>
  headers?: Headers
  requestURL?: string
}

/** The authorize URL to navigate to. */
export interface AuthorizeURLResult {
  url: string
}

/** OpenAPI metadata for `POST /sign-in/provider/$provider`. */
export const signInWithProviderDocs: EndpointDocs<
  SignInWithProviderInput,
  "provider"
> = {
  description: "Navigate to the url. Do not fetch it.",
  tag: "Sign in",
  auth: "none",
  additionalFields: "nested",
  params: {
    provider: "The provider to sign in with. Must be one you configured."
  },
  body: {
    type: "object",
    properties: {
      redirect: {
        type: "string",
        description:
          "Path, or URL on a trusted origin, to return to; anything else falls back to `/`."
      },
      errorRedirect: {
        type: "string",
        description:
          "Path, or URL on a trusted origin, a failed flow returns to, with the code in `?error=`. Falls back to `/`."
      }
    }
  },
  responses: {
    200: {
      description: "The authorize URL to navigate to.",
      setsCookie: "state",
      schema: "AuthorizeURL"
    },
    400: {
      description:
        "`invalidField` for a redirect that is not a string, or under bearer transport, which drops the state cookie the callback needs.",
      schema: "AuthError"
    },
    404: "NotFound"
  }
}

/** Sign in with a provider. */
export const signInWithProvider = defineEndpoint({
  method: "POST",
  path: "/sign-in/provider/$provider",
  requires: "providers",
  parse: async ({ request, params }): Promise<SignInWithProviderInput> => {
    const body = await readBody<Omit<SignInWithProviderInput, "provider">>(
      request,
      ["redirect", "errorRedirect", "additionalFields"]
    )

    return {
      ...body,
      provider: params.provider ?? "",
      headers: request.headers,
      requestURL: request.url
    }
  },
  run: async (internals, input: SignInWithProviderInput) => {
    if (isBearerTransport(input.headers)) throw new AuthApiError("invalidField")
    const { config } = internals
    const configured = getProvider(config.providers, input.provider)
    if (!configured) throw notFound()

    const additionalFields = validateAdditionalFields(
      config.user.additionalFields,
      input.additionalFields
    )

    return startProviderFlow(internals, configured, input, {
      intent: "signIn",
      ...(Object.keys(additionalFields).length > 0 ? { additionalFields } : {})
    })
  }
})
