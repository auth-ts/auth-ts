import { AuthApiError } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readValues } from "../../http/read-body"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import {
  FLOW_TOKEN_SCHEMA,
  LOST_CLAIM,
  readFlowToken,
  signInActions,
  validateFlowToken
} from "../../verification-code/flow"

/** Body of `cancel_email_code_signin`. */
export interface CancelSignInInput {
  signInSessionToken?: string
  headers?: Headers
}

/** OpenAPI metadata for `cancel_email_code_signin`. */
export const cancelSignInDocs: EndpointDocs<CancelSignInInput> = {
  description: "Deletes the attempt, so its code stops working.",
  tag: "Sign in",
  auth: "none",
  body: {
    type: "object",
    properties: { signInSessionToken: FLOW_TOKEN_SCHEMA }
  },
  responses: {
    200: { description: "Cancelled." },
    401: {
      description:
        "`invalid_email_code_signin_session_token` or `invalid_phone_code_signin_session_token`: no such attempt.",
      schema: "AuthError"
    },
    409: LOST_CLAIM
  }
}

/** Cancel a sign in. */
export const cancelSignIn = defineEndpoint({
  action: ["cancel_email_code_signin", "cancel_phone_code_signin"],
  parse: ({ request, values }): CancelSignInInput => {
    const body = readValues<CancelSignInInput>(values, ["signInSessionToken"])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: CancelSignInInput, action) => {
    const flow = await validateFlowToken(
      internals,
      readFlowToken(internals, input, "signInSessionToken"),
      signInActions(action)
    )
    const [deleted] = await internals.db.delete({
      table: "verifications",
      where: { id: { eq: flow.id } }
    })
    if (!deleted) throw new AuthApiError("conflict")

    return { data: undefined }
  }
})
