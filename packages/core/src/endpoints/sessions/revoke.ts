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

/** Body of `cancel_session_revocation`. */
export interface CancelSessionRevocationInput extends CallerInput {
  sessionRevocationSessionToken?: string
}

/** OpenAPI metadata for `start_session_revocation`. */
export const startSessionRevocationDocs: EndpointDocs<CallerInput> = {
  description:
    "Starts a revocation and its identity check. Continue with `issue_identity_verification_email_code` and `verify_identity_verification_email_code`, then `confirm_session_revocation`.",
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
  action: "start_session_revocation",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, "session_revocation")
})

/** OpenAPI metadata for `cancel_session_revocation`. */
export const cancelSessionRevocationDocs: EndpointDocs<CancelSessionRevocationInput> =
  {
    description:
      "For a revocation whose identity is verified. Before that, cancel with `cancel_identity_verification`.",
    tag: "User",
    auth: "bearer",
    body: {
      type: "object",
      properties: { sessionRevocationSessionToken: FLOW_TOKEN_SCHEMA }
    },
    responses: {
      200: { description: "Cancelled." },
      401: "Unauthenticated",
      403: "VerificationRequired",
      409: LOST_CLAIM
    }
  }

/** Cancel revoking a session. */
export const cancelSessionRevocation = defineEndpoint({
  action: "cancel_session_revocation",
  parse: ({ request, values }): CancelSessionRevocationInput => {
    const body = readValues<CancelSessionRevocationInput>(values, [
      "sessionRevocationSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: (internals, input: CancelSessionRevocationInput) =>
    cancelAction(internals, input, "session_revocation")
})
