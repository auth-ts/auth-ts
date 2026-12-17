import { checkRateLimit } from "../../http/check-rate-limit"
import { defineEndpoint } from "../../http/define-endpoint"
import { readBody } from "../../http/read-body"
import { selectOne } from "../../lib/select-one"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import { generateCode, sendCode } from "../../verification-code/code"
import {
  createFlow,
  FLOW_TOKEN_SCHEMA,
  flowName,
  issueFlowTokens
} from "../../verification-code/flow"
import type { IdentifierBody } from "../../verification-code/resolve-code-identifier"
import { resolveCodeIdentifier } from "../../verification-code/resolve-code-identifier"

/** Body of `POST /sign-in/send-code`. */
export interface SendSignInCodeInput extends IdentifierBody {
  headers?: Headers
}

/** OpenAPI metadata for `POST /sign-in/send-code`. */
export const sendSignInCodeDocs: EndpointDocs<SendSignInCodeInput> = {
  description:
    "Send either an email address or a phone number, not both. Each call starts a new attempt with its own code.",
  tag: "Sign in",
  auth: "none",
  body: {
    type: "object",
    properties: {
      emailAddress: {
        type: "string",
        format: "email",
        description:
          "Lowercase; letters, digits and . _ + - before one @, a dotted domain after; at most 100 characters. Taken as sent, never modified."
      },
      phoneNumber: {
        type: "string",
        description: "E.164, e.g. `+15551234567`."
      }
    }
  },
  responses: {
    200: {
      description:
        "Accepted for delivery, the same for a known and an unknown address. The code can only be verified with this attempt's token.",
      setsCookie: "flow",
      schema: {
        type: "object",
        properties: { signInSessionToken: FLOW_TOKEN_SCHEMA }
      }
    },
    400: "InvalidField",
    429: "RateLimited"
  }
}

/** Send a sign in code. */
export const sendSignInCode = defineEndpoint({
  method: "POST",
  path: "/sign-in/send-code",
  parse: async ({ request }): Promise<SendSignInCodeInput> => {
    const body = await readBody<IdentifierBody>(request, [
      "emailAddress",
      "phoneNumber"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: SendSignInCodeInput) => {
    const identifier = resolveCodeIdentifier(internals, input)
    const headers = input.headers ?? new Headers()

    const user = await selectOne(internals, "users", {
      [identifier.kind]: { eq: identifier.value }
    })
    await checkRateLimit(
      internals,
      `send:${identifier.value}`,
      internals.config.rateLimit.sends
    )

    const { code, stored } = await generateCode(internals, identifier.kind)
    const { flow, token } = await createFlow(
      internals,
      user
        ? {
            verifyingAction:
              identifier.kind === "emailAddress"
                ? "email_code_signin"
                : "phone_code_signin",
            userId: user.id,
            ...stored
          }
        : {
            verifyingAction: "signup",
            [identifier.kind]: identifier.value,
            ...stored
          }
    )
    const current = user
      ? await selectOne(internals, "users", { id: { eq: user.id } })
      : null
    if (user && current?.[identifier.kind] !== identifier.value) {
      await internals.db.delete({
        table: "verifications",
        where: { id: { eq: flow.id } }
      })
    } else {
      const name = flowName(flow.verifyingAction)
      internals.log.info(`${name}Started`, {
        [`${name}SessionId`]: flow.id,
        ...(user ? { userId: user.id } : {}),
        [identifier.kind]: identifier.value
      })
      await sendCode(internals, identifier, code, "signIn", headers)
    }

    return issueFlowTokens(internals, headers, { signInSessionToken: token })
  }
})
