import { defineEndpoint } from "../../http/define-endpoint"
import { readBody } from "../../http/read-body"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import type { CallerInput } from "../../session/authenticate"
import { FLOW_TOKEN_SCHEMA, LOST_CLAIM } from "../../verification-code/flow"
import {
  cancelAction,
  PASSKEY_VERIFICATION_CHALLENGE_SCHEMA,
  startAction
} from "../../verification-code/identity"

/** Body of `POST /identities/connect/cancel`. */
export interface ProviderConnectionInput extends CallerInput {
  providerConnectionSessionToken?: string
}

const connectionToken = {
  providerConnectionSessionToken: FLOW_TOKEN_SCHEMA
} as const

/** OpenAPI metadata for `POST /identities/connect/start`. */
export const startProviderConnectionDocs: EndpointDocs<CallerInput> = {
  description:
    "Starts connecting a provider and its identity check. Continue with an identity check, then /identities/connect/{provider}. Guests sign in with the provider instead.",
  tag: "Identities",
  auth: "bearer",
  responses: {
    200: {
      description:
        "Started. Carries both flow tokens and the passkey challenge.",
      setsCookie: "flow",
      schema: {
        type: "object",
        properties: {
          ...connectionToken,
          identityVerificationSessionToken: FLOW_TOKEN_SCHEMA,
          passkeyVerificationChallenge: PASSKEY_VERIFICATION_CHALLENGE_SCHEMA
        },
        required: ["passkeyVerificationChallenge"]
      }
    },
    401: "Unauthenticated",
    409: "GuestCannotReceiveCode"
  }
}

/** Start connecting a provider. */
export const startProviderConnection = defineEndpoint({
  method: "POST",
  path: "/identities/connect/start",
  requires: "providers",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, "provider_connection")
})

/** OpenAPI metadata for `POST /identities/connect/cancel`. */
export const cancelProviderConnectionDocs: EndpointDocs<ProviderConnectionInput> =
  {
    description:
      "For a connection whose identity is verified. Before that, cancel with /user/verify/cancel.",
    tag: "Identities",
    auth: "bearer",
    body: { type: "object", properties: connectionToken },
    responses: {
      204: { description: "Cancelled." },
      401: "Unauthenticated",
      403: "VerificationRequired",
      409: LOST_CLAIM
    }
  }

/** Cancel connecting a provider. */
export const cancelProviderConnection = defineEndpoint({
  method: "POST",
  path: "/identities/connect/cancel",
  requires: "providers",
  parse: async ({ request }): Promise<ProviderConnectionInput> => {
    const body = await readBody<ProviderConnectionInput>(request, [
      "providerConnectionSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: (internals, input: ProviderConnectionInput) =>
    cancelAction(internals, input, "provider_connection")
})
