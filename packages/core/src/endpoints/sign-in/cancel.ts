import { AuthApiError } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readBody } from "../../http/read-body"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import {
  clearFlowTokens,
  FLOW_TOKEN_SCHEMA,
  LOST_CLAIM,
  readFlowToken,
  SIGN_IN_ACTIONS,
  validateFlowToken
} from "../../verification-code/flow"

/** Body of `POST /sign-in/cancel`. */
export interface CancelSignInInput {
  signInSessionToken?: string
  headers?: Headers
}

/** OpenAPI metadata for `POST /sign-in/cancel`. */
export const cancelSignInDocs: EndpointDocs<CancelSignInInput> = {
  description: "Deletes the attempt, so its code stops working.",
  tag: "Sign in",
  auth: "none",
  body: {
    type: "object",
    properties: { signInSessionToken: FLOW_TOKEN_SCHEMA }
  },
  responses: {
    204: { description: "Cancelled.", setsCookie: "cleared" },
    401: {
      description: "`invalidCode`: no such attempt.",
      schema: "AuthError"
    },
    409: LOST_CLAIM
  }
}

/** Cancel a sign in. */
export const cancelSignIn = defineEndpoint({
  method: "POST",
  path: "/sign-in/cancel",
  parse: async ({ request }): Promise<CancelSignInInput> => {
    const body = await readBody<CancelSignInInput>(request, [
      "signInSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: CancelSignInInput) => {
    const flow = await validateFlowToken(
      internals,
      readFlowToken(internals, input, "signInSessionToken"),
      SIGN_IN_ACTIONS
    )
    const [deleted] = await internals.db.delete({
      table: "verifications",
      where: { id: { eq: flow.id } }
    })
    if (!deleted) throw new AuthApiError("conflict")

    return {
      data: undefined,
      status: 204,
      headers: clearFlowTokens(internals, ["signInSessionToken"])
    }
  }
})
