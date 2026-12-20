import { notFound } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readValues } from "../../http/read-body"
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

/** Body accepted by `switch_user`. */
export interface SwitchUserInput extends CallerInput {
  userId: string
}

/** OpenAPI metadata for `switch_user`. */
export const switchUserDocs: EndpointDocs<SwitchUserInput> = {
  tag: "Users",
  auth: "bearer",
  body: {
    type: "object",
    properties: {
      userId: {
        type: "string",
        description: "The user to make active, from `get_users`."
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
  action: "switch_user",
  requires: "multiUser",
  parse: ({ request, values }): SwitchUserInput => {
    const body = readValues<{ userId?: string }>(values, ["userId"])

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
