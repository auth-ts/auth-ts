import { notFound } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readBody } from "../../http/read-body"
import { selectOne } from "../../lib/select-one"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import type { CallerInput } from "../../session/authenticate"
import { deleteSessions } from "../../session/delete-sessions"
import {
  clearFlowTokens,
  FLOW_TOKEN_SCHEMA,
  LOST_CLAIM
} from "../../verification-code/flow"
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

/** OpenAPI metadata for `DELETE /sessions/$id`. */
export const revokeSessionDocs: EndpointDocs<RevokeSessionInput, "id"> = {
  description:
    "Confirms a revocation started with /sessions/revoke/start, once its identity is verified. One verified revocation revokes one session. To sign this device out, call /sign-out instead: only that clears the cookie.",
  tag: "User",
  auth: "bearer",
  params: { id: "The session's id, from your `sessions` table." },
  body: {
    type: "object",
    properties: { sessionRevocationSessionToken: FLOW_TOKEN_SCHEMA }
  },
  responses: {
    204: { description: "Revoked.", setsCookie: "cleared" },
    401: {
      description:
        "`invalidCode`: no live revocation; `unauthenticated` when not signed in.",
      schema: "AuthError"
    },
    403: "VerificationRequired",
    404: "NotFound",
    409: LOST_CLAIM
  }
}

/** Revoke a session. */
export const revokeSession = defineEndpoint({
  method: "DELETE",
  path: "/sessions/$id",
  parse: async ({ request, params }): Promise<RevokeSessionInput> => {
    const body = await readBody<{ sessionRevocationSessionToken?: string }>(
      request,
      ["sessionRevocationSessionToken"]
    )

    return { ...body, id: params.id ?? "", headers: request.headers }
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

    return {
      data: undefined,
      status: 204,
      headers: clearFlowTokens(internals, ["sessionRevocationSessionToken"])
    }
  }
})
