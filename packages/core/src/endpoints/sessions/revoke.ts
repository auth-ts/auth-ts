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

/** Body of `POST /sessions/revoke/cancel`. */
export interface CancelSessionRevocationInput extends CallerInput {
  sessionRevocationSessionToken?: string
}

/** OpenAPI metadata for `POST /sessions/revoke/start`. */
export const startSessionRevocationDocs: EndpointDocs<CallerInput> = {
  description:
    "Starts a revocation and its identity check. Continue with /user/verify/send-code and /user/verify, then DELETE /sessions/{id}.",
  tag: "User",
  auth: "bearer",
  responses: {
    200: {
      description:
        "Started. Carries both flow tokens and the passkey challenge.",
      setsCookie: "flow",
      schema: {
        type: "object",
        properties: {
          sessionRevocationSessionToken: FLOW_TOKEN_SCHEMA,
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

/** Start revoking a session. */
export const startSessionRevocation = defineEndpoint({
  method: "POST",
  path: "/sessions/revoke/start",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, "session_revocation")
})

/** OpenAPI metadata for `POST /sessions/revoke/cancel`. */
export const cancelSessionRevocationDocs: EndpointDocs<CancelSessionRevocationInput> =
  {
    description:
      "For a revocation whose identity is verified. Before that, cancel with /user/verify/cancel.",
    tag: "User",
    auth: "bearer",
    body: {
      type: "object",
      properties: { sessionRevocationSessionToken: FLOW_TOKEN_SCHEMA }
    },
    responses: {
      204: { description: "Cancelled.", setsCookie: "cleared" },
      401: "Unauthenticated",
      403: "VerificationRequired",
      409: LOST_CLAIM
    }
  }

/** Cancel revoking a session. */
export const cancelSessionRevocation = defineEndpoint({
  method: "POST",
  path: "/sessions/revoke/cancel",
  parse: async ({ request }): Promise<CancelSessionRevocationInput> => {
    const body = await readBody<CancelSessionRevocationInput>(request, [
      "sessionRevocationSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: (internals, input: CancelSessionRevocationInput) =>
    cancelAction(internals, input, "session_revocation")
})
