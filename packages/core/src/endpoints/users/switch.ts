import { notFound } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readBody } from "../../http/read-body"
import { selectOne } from "../../lib/select-one"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import type { CallerInput } from "../../session/authenticate"
import { authenticateUser } from "../../session/authenticate"
import { mintAccessToken } from "../../session/issue-session"
import { resolveSessionRowForUser } from "../../session/resolve-session"
import {
  activeCookie,
  readRefreshCookies,
  refreshCookie
} from "../../session/session-cookies"

/** Body accepted by `POST /users/switch`. */
export interface SwitchUserInput extends CallerInput {
  userId: string
}

/** OpenAPI metadata for `POST /users/switch`. */
export const switchUserDocs: EndpointDocs<SwitchUserInput> = {
  tag: "Users",
  auth: "bearer",
  body: {
    type: "object",
    properties: {
      userId: {
        type: "string",
        description: "The user to make active, from `GET /users`."
      }
    },
    required: ["userId"]
  },
  responses: {
    200: {
      description: "Switched. The new active user and its token.",
      setsCookie: "switched",
      schema: "TokenResult"
    },
    401: "Unauthenticated",
    404: "NotFound"
  }
}

/** Switch to another signed in user. */
export const switchUser = defineEndpoint({
  method: "POST",
  path: "/users/switch",
  requires: "multiUser",
  parse: async ({ request }): Promise<SwitchUserInput> => {
    const body = await readBody<{ userId?: string }>(request, ["userId"])

    return { userId: body.userId ?? "", headers: request.headers }
  },
  run: async (internals, input: SwitchUserInput) => {
    const headers = input.headers ?? new Headers()
    await authenticateUser(internals, input)

    const cookies = await readRefreshCookies(internals, headers)
    const held = await resolveSessionRowForUser(
      internals,
      headers,
      input.userId,
      cookies
    )
    if (!held) throw notFound()
    const { session } = held

    // The session's owner, not the requested id.
    const user = await selectOne(internals, "users", {
      id: { eq: session.userId }
    })
    if (!user) throw notFound()

    const token = await mintAccessToken(internals, user, session)
    if (!token) throw notFound()

    return {
      data: { user, token },
      headers: new Headers([
        ...cookies
          .filter(
            ({ ownCookieMissing, sessionId }) =>
              ownCookieMissing && sessionId !== held.sessionId
          )
          .map((cookie): [string, string] => [
            "set-cookie",
            refreshCookie(internals, cookie)
          ]),
        ["set-cookie", refreshCookie(internals, held)],
        ["set-cookie", activeCookie(internals, held.token)]
      ])
    }
  }
})
