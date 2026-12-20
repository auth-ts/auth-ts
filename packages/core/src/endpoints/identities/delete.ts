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

/** Body of `POST /identities/delete/cancel`. */
export interface CancelIdentityDeletionInput extends CallerInput {
  identityDeletionSessionToken?: string
}

/** OpenAPI metadata for `POST /identities/delete/start`. */
export const startIdentityDeletionDocs: EndpointDocs<CallerInput> = {
  description:
    "Starts disconnecting a provider and its identity check. Continue with an identity check, then DELETE /identities/{id}.",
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
  method: "POST",
  path: "/identities/delete/start",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, "identity_deletion")
})

/** OpenAPI metadata for `POST /identities/delete/cancel`. */
export const cancelIdentityDeletionDocs: EndpointDocs<CancelIdentityDeletionInput> =
  {
    description:
      "For a disconnection whose identity is verified. Before that, cancel with /user/verify/cancel.",
    tag: "Identities",
    auth: "bearer",
    body: {
      type: "object",
      properties: { identityDeletionSessionToken: FLOW_TOKEN_SCHEMA }
    },
    responses: {
      204: { description: "Cancelled." },
      401: "Unauthenticated",
      403: "VerificationRequired",
      409: LOST_CLAIM
    }
  }

/** Cancel disconnecting a provider. */
export const cancelIdentityDeletion = defineEndpoint({
  method: "POST",
  path: "/identities/delete/cancel",
  parse: async ({ request }): Promise<CancelIdentityDeletionInput> => {
    const body = await readBody<CancelIdentityDeletionInput>(request, [
      "identityDeletionSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: (internals, input: CancelIdentityDeletionInput) =>
    cancelAction(internals, input, "identity_deletion")
})
