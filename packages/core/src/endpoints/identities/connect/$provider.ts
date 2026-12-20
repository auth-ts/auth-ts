import { AuthApiError, notFound } from "../../../http/auth-api-error"
import { defineEndpoint } from "../../../http/define-endpoint"
import { readValues } from "../../../http/read-body"
import { getProvider } from "../../../oauth/providers/get-provider"
import { startProviderFlow } from "../../../oauth/start-provider-flow"
import type { EndpointDocs } from "../../../openapi/endpoint-docs"
import type { CallerInput } from "../../../session/authenticate"
import { isBearerTransport } from "../../../shared/session-transport"
import { requireVerifiedAction } from "../../../verification-code/identity"
import type { SignInWithProviderInput } from "../../sign-in/provider/$provider"

/** Input for connecting a provider. */
export interface ConnectProviderInput
  extends SignInWithProviderInput,
    CallerInput {}

/** OpenAPI metadata for `start_provider_connection_provider_signin`. */
export const connectProviderDocs: EndpointDocs<
  ConnectProviderInput,
  "provider"
> = {
  description:
    "Connects to the current user, unlike sign-in, once `start_provider_connection`'s identity check passed. Navigate to the url. The callback ends the connection.",
  tag: "Identities",
  auth: "bearer",
  params: { provider: "The provider to link. Must be one you configured." },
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
        "`invalid_field` for a redirect that is not a string, or under bearer transport, which drops the state cookie the callback needs.",
      schema: "AuthError"
    },
    401: {
      description:
        "`invalid_provider_connection_session_token` with no live connection; `invalid_auth_session_token` when not signed in.",
      schema: "AuthError"
    },
    403: {
      description:
        "`identity_not_verified` before the identity check passed; `session_mismatch` for a connection started from another session.",
      schema: "AuthError"
    },
    404: "NotFound"
  }
}

/** Connect a provider. */
export const connectProvider = defineEndpoint({
  action: "start_provider_connection_provider_signin",
  requires: "providers",
  parse: ({ request, values }): ConnectProviderInput => {
    const body = readValues<Partial<ConnectProviderInput>>(values, [
      "provider",
      "redirect",
      "errorRedirect"
    ])

    return {
      ...body,
      provider: String(body.provider ?? ""),
      headers: request.headers,
      requestURL: request.url
    }
  },
  run: async (internals, input: ConnectProviderInput) => {
    if (isBearerTransport(input.headers))
      throw new AuthApiError("invalid_field")
    const { caller, flow } = await requireVerifiedAction(
      internals,
      input,
      "provider_connection"
    )
    const configured = getProvider(internals.config.providers, input.provider)
    if (!configured) throw notFound()

    return startProviderFlow(internals, configured, input, {
      intent: "connect",
      userId: caller.userId,
      verificationId: flow.id
    })
  }
})
