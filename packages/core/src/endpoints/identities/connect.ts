import { defineEndpoint } from "../../http/define-endpoint"
import { readValues } from "../../http/read-body"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import type { CallerInput } from "../../session/authenticate"
import { FLOW_TOKEN_SCHEMA, LOST_CLAIM } from "../../verification-code/flow"
import {
  cancelAction,
  PASSKEY_VERIFICATION_CHALLENGE_SCHEMA,
  startAction
} from "../../verification-code/identity"

/** Body of `cancel_provider_connection`. */
export interface ProviderConnectionInput extends CallerInput {
  providerConnectionSessionToken?: string
}

const connectionToken = {
  providerConnectionSessionToken: FLOW_TOKEN_SCHEMA
} as const

/** OpenAPI metadata for `start_provider_connection`. */
export const startProviderConnectionDocs: EndpointDocs<CallerInput> = {
  description:
    "Starts connecting a provider and its identity check. Continue with an identity check, then `start_provider_connection_provider_signin`. Guests sign in with the provider instead.",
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
  action: "start_provider_connection",
  requires: "providers",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, "provider_connection")
})

/** OpenAPI metadata for `cancel_provider_connection`. */
export const cancelProviderConnectionDocs: EndpointDocs<ProviderConnectionInput> =
  {
    description:
      "For a connection whose identity is verified. Before that, cancel with `cancel_identity_verification`.",
    tag: "Identities",
    auth: "bearer",
    body: { type: "object", properties: connectionToken },
    responses: {
      200: { description: "Cancelled." },
      401: "Unauthenticated",
      403: "VerificationRequired",
      409: LOST_CLAIM
    }
  }

/** Cancel connecting a provider. */
export const cancelProviderConnection = defineEndpoint({
  action: "cancel_provider_connection",
  requires: "providers",
  parse: ({ request, values }): ProviderConnectionInput => {
    const body = readValues<ProviderConnectionInput>(values, [
      "providerConnectionSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: (internals, input: ProviderConnectionInput) =>
    cancelAction(internals, input, "provider_connection")
})
