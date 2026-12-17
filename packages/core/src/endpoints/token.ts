import type { AuthUser } from "../core/auth-database"
import { unauthenticated } from "../http/auth-api-error"
import { defineEndpoint } from "../http/define-endpoint"
import { readBody } from "../http/read-body"
import { selectOne } from "../lib/select-one"
import type { EndpointDocs } from "../openapi/endpoint-docs"
import { deleteSessions } from "../session/delete-sessions"
import { mintAccessToken } from "../session/issue-session"
import { presentedSessions } from "../session/presented-sessions"
import type { HeadersInput } from "../session/resolve-session"
import {
  resolveBearerSession,
  resolveSession,
  resolveSessionRowForUser
} from "../session/resolve-session"
import { isBearerTransport } from "../shared/session-transport"

/** A live access token and its user. */
export interface TokenResult {
  token: string
  multiUser?: boolean
  /**
   * The user the token was minted for.
   *
   * Minting reads this row for the `type` claim, so returning it costs nothing
   * and saves the caller a second request on the one call every client and
   * every server-rendered page starts from.
   */
  user: AuthUser
}

/** What `POST /token` is called with. */
export type TokenInput = HeadersInput

/** Documents cookie and bearer session exchange. */
export const getTokenDocs: EndpointDocs<TokenInput> = {
  description: "Answers 200 with null when nobody is signed in.",
  tag: "Session",
  auth: "session",
  responses: {
    401: "Unauthenticated",
    200: {
      description:
        "The access token and its user, or `null` when nobody is signed in.",
      schema: { oneOf: ["TokenResult", { type: "null" }] }
    }
  }
}

/** Get an access token. */
export const getToken = defineEndpoint({
  method: "POST",
  path: "/token",
  parse: async ({ request }): Promise<TokenInput> => {
    await readBody(request, [])
    return { headers: request.headers }
  },
  run: async (internals, input: TokenInput) => {
    const { config } = internals
    const bearer = isBearerTransport(input.headers)
    let resolved = bearer
      ? await resolveBearerSession(internals, input.headers)
      : await resolveSession(internals, input.headers)
    if (bearer && !resolved) throw unauthenticated()
    if (!resolved) {
      const parked = await Promise.all(
        (await presentedSessions(internals, input.headers)).map(
          async ({ userId, session: live }) => {
            if (live?.userId !== userId) return null

            const user = await selectOne(internals, "users", {
              id: { eq: userId }
            })
            if (user) return user
            // Orphaned session: its user row is gone
            await deleteSessions(internals, { id: { eq: live.id } })

            return null
          }
        )
      )
      // The hinted session ended; another is live
      const user = parked.find((found) => found !== null)
      const session =
        user &&
        (await resolveSessionRowForUser(internals, input.headers, user.id))
      if (session) resolved = { session, user }
    }
    if (!resolved) return { data: null, headers: new Headers() }

    return {
      data: {
        token: await mintAccessToken(
          internals,
          resolved.user,
          resolved.session
        ),
        user: resolved.user,
        ...(bearer ? { multiUser: config.multiUser } : {})
      } satisfies TokenResult,
      headers: new Headers()
    }
  }
})
