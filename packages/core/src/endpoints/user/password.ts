import { defineEndpoint } from "../../http/define-endpoint"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import type { CallerInput } from "../../session/authenticate"
import { authenticateUser } from "../../session/authenticate"

/** OpenAPI metadata for `GET /user/password`. */
export const hasPasswordDocs: EndpointDocs<never> = {
  description:
    "Says whether the account has a password, never the password. An account without one sets it with a reset or an update.",
  tag: "User",
  auth: "bearer",
  responses: {
    200: {
      description: "Whether the user has a password.",
      schema: {
        type: "object",
        properties: { hasPassword: { type: "boolean" } },
        required: ["hasPassword"]
      }
    },
    401: "Unauthenticated"
  }
}

/** Check whether the user has a password. */
export const hasPassword = defineEndpoint({
  method: "GET",
  path: "/user/password",
  requires: "password",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: async (internals, input: CallerInput) => {
    const { caller } = await authenticateUser(internals, input)
    // internals.db hides the password columns
    const [stored] = await internals.config.db.select({
      table: "users",
      where: { id: { eq: caller.userId } },
      limit: 1,
      orderBy: { id: "asc" }
    })

    return { data: { hasPassword: Boolean(stored?.passwordHash) } }
  }
})
