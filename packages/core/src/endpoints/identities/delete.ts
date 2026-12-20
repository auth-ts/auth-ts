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

/** Body of `cancel_identity_deletion`. */
export interface CancelIdentityDeletionInput extends CallerInput {
  identityDeletionSessionToken?: string
}

/** OpenAPI metadata for `start_identity_deletion`. */
export const startIdentityDeletionDocs: EndpointDocs<CallerInput> = {
  description:
    "Starts disconnecting a provider and its identity check. Continue with an identity check, then `confirm_identity_deletion`.",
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
          identityDeletionSessionToken: FLOW_TOKEN_SCHEMA,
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

/** Start disconnecting a provider. */
export const startIdentityDeletion = defineEndpoint({
  action: "start_identity_deletion",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, "identity_deletion")
})

/** OpenAPI metadata for `cancel_identity_deletion`. */
export const cancelIdentityDeletionDocs: EndpointDocs<CancelIdentityDeletionInput> =
  {
    description:
      "For a disconnection whose identity is verified. Before that, cancel with `cancel_identity_verification`.",
    tag: "Identities",
    auth: "bearer",
    body: {
      type: "object",
      properties: { identityDeletionSessionToken: FLOW_TOKEN_SCHEMA }
    },
    responses: {
      200: { description: "Cancelled." },
      401: "Unauthenticated",
      403: "VerificationRequired",
      409: LOST_CLAIM
    }
  }

/** Cancel disconnecting a provider. */
export const cancelIdentityDeletion = defineEndpoint({
  action: "cancel_identity_deletion",
  parse: ({ request, values }): CancelIdentityDeletionInput => {
    const body = readValues<CancelIdentityDeletionInput>(values, [
      "identityDeletionSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: (internals, input: CancelIdentityDeletionInput) =>
    cancelAction(internals, input, "identity_deletion")
})
