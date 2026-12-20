import { notFound } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readValues } from "../../http/read-body"
import { selectOne } from "../../lib/select-one"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import type { CallerInput } from "../../session/authenticate"
import { deleteSessions } from "../../session/delete-sessions"
import { FLOW_TOKEN_SCHEMA, LOST_CLAIM } from "../../verification-code/flow"
import {
  claimAction,
  requireVerifiedAction
} from "../../verification-code/identity"

/** Input for revoking one session. */
export interface RevokeSessionInput extends CallerInput {
  /** The session's id, from your `sessions` table. */
  id: string
  sessionRevocationSessionToken?: string
}

/** OpenAPI metadata for `confirm_session_revocation`. */
export const revokeSessionDocs: EndpointDocs<RevokeSessionInput, "id"> = {
  description:
    "Confirms a revocation started with `start_session_revocation`, once its identity is verified. One verified revocation revokes one session. To sign this device out, call `sign_out` instead: only that clears the cookie.",
  tag: "User",
  auth: "bearer",
  params: { id: "The session's id, from your `sessions` table." },
  body: {
    type: "object",
    properties: { sessionRevocationSessionToken: FLOW_TOKEN_SCHEMA }
  },
  responses: {
    200: { description: "Revoked." },
    401: {
      description:
        "`invalid_session_revocation_session_token`: no live revocation; `invalid_auth_session_token` when not signed in.",
      schema: "AuthError"
    },
    403: "VerificationRequired",
    404: "NotFound",
    409: LOST_CLAIM
  }
}

/** Revoke a session. */
export const revokeSession = defineEndpoint({
  action: "confirm_session_revocation",
  parse: ({ request, values }): RevokeSessionInput => {
    const body = readValues<Partial<RevokeSessionInput>>(values, [
      "id",
      "sessionRevocationSessionToken"
    ])

    return { ...body, id: String(body.id ?? ""), headers: request.headers }
  },
  run: async (internals, input: RevokeSessionInput) => {
    const { caller, flow } = await requireVerifiedAction(
      internals,
      input,
      "session_revocation"
    )
    const target = {
      id: { eq: input.id },
      userId: { eq: caller.userId }
    }
    if (!(await selectOne(internals, "sessions", target))) throw notFound()

    await claimAction(internals, flow.id)
    const [revoked] = await deleteSessions(internals, target)
    if (!revoked) throw notFound()
    internals.log.info("sessionRevocationCompleted", {
      authSessionId: caller.sessionId,
      userId: caller.userId,
      sessionRevocationSessionId: flow.id,
      revokedAuthSessionId: input.id
    })

    return { data: undefined }
  }
})
