import { AuthApiError, notFound } from "../../../http/auth-api-error"
import { defineEndpoint } from "../../../http/define-endpoint"
import { readBody } from "../../../http/read-body"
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

/** OpenAPI metadata for `POST /identities/connect/$provider`. */
export const connectProviderDocs: EndpointDocs<
  ConnectProviderInput,
  "provider"
> = {
  description:
    "Connects to the current user, unlike sign-in, once /identities/connect/start's identity check passed. Navigate to the url. The callback ends the connection.",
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
        "`invalidField` for a redirect that is not a string, or under bearer transport, which drops the state cookie the callback needs.",
      schema: "AuthError"
    },
    401: {
      description:
        "`invalidCode` with no live connection; `unauthenticated` when not signed in.",
      schema: "AuthError"
    },
    403: {
      description:
        "`verificationRequired` before the identity check passed; `sessionMismatch` for a connection started from another session.",
      schema: "AuthError"
    },
    404: "NotFound"
  }
}

/** Connect a provider. */
export const connectProvider = defineEndpoint({
  method: "POST",
  path: "/identities/connect/$provider",
  requires: "providers",
  parse: async ({ request, params }): Promise<ConnectProviderInput> => {
    const body = await readBody<Omit<ConnectProviderInput, "provider">>(
      request,
      ["redirect", "errorRedirect"]
    )

    return {
      ...body,
      provider: params.provider ?? "",
      headers: request.headers,
      requestURL: request.url
    }
  },
  run: async (internals, input: ConnectProviderInput) => {
    if (isBearerTransport(input.headers)) throw new AuthApiError("invalidField")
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
