import type { AuthUser } from "../core/auth-database"
import { defineEndpoint } from "../http/define-endpoint"
import { selectOne } from "../lib/select-one"
import type { EndpointDocs } from "../openapi/endpoint-docs"
import type { CallerInput } from "../session/authenticate"
import { authenticateUser } from "../session/authenticate"
import {
  newestSessions,
  presentedSessions
} from "../session/presented-sessions"
import { readRefreshCookies } from "../session/session-cookies"

/** OpenAPI metadata for `GET /users`. */
export const listUsersDocs: EndpointDocs<never> = {
  description:
    "Read from this browser's refresh cookies, so parked accounts are listed too, not only the active one.",
  tag: "Users",
  auth: "bearer",
  responses: {
    200: {
      description: "Every user signed in to this browser.",
      schema: { type: "array", items: "User" }
    },
    401: "Unauthenticated"
  }
}

/** List the signed in users. */
export const listUsers = defineEndpoint({
  method: "GET",
  path: "/users",
  requires: "multiUser",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: async (internals, input: CallerInput) => {
    const headers = input.headers ?? new Headers()
    await authenticateUser(internals, input)

    // Read by session owner, not cookie name.
    const presented = await presentedSessions(
      internals,
      readRefreshCookies(internals, headers)
    )
    const users = await Promise.all(
      [...new Set(newestSessions(presented).map(({ userId }) => userId))].map(
        (id) => selectOne(internals, "users", { id: { eq: id } })
      )
    )

    return { data: users.filter((user): user is AuthUser => user !== null) }
  }
})
