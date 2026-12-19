import type { AuthUser } from "../core/auth-database"
import { unauthenticated } from "../http/auth-api-error"
import { defineEndpoint } from "../http/define-endpoint"
import { readBody } from "../http/read-body"
import type { EndpointDocs } from "../openapi/endpoint-docs"
import { mintAccessToken } from "../session/issue-session"
import type {
  CookieSessions,
  HeadersInput,
  ResolvedSession
} from "../session/resolve-session"
import {
  resolveBearerSession,
  resolveSession
} from "../session/resolve-session"
import {
  clearRefreshCookie,
  hintCookie,
  refreshCookie
} from "../session/session-cookies"
import { readHints, winningHint } from "../shared/hint-cookie"
import { isBearerTransport } from "../shared/session-transport"

/** A live access token and its user. */
export interface TokenResult {
  token: string
  multiUser?: boolean
  /** The user the token was minted for. */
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
      setsCookie: "renewed",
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
    const headers = new Headers()
    let resolved: ResolvedSession | null
    let token: string | null
    if (bearer) {
      resolved = await resolveBearerSession(internals, input.headers)
      token =
        resolved &&
        (await mintAccessToken(internals, resolved.user, resolved.session))
      if (!token) throw unauthenticated()
    } else {
      let cookies: CookieSessions
      // A session ending mid-signing reads as expired
      do {
        cookies = await resolveSession(internals, input.headers)
        token =
          cookies.resolved &&
          (await mintAccessToken(
            internals,
            cookies.resolved.user,
            cookies.resolved.session
          ))
      } while (cookies.resolved && !token)
      resolved = cookies.resolved
      for (const cookie of cookies.gone)
        headers.append("set-cookie", clearRefreshCookie(internals, cookie))
      const hints = readHints(input.headers.get("cookie"))
      const hint = winningHint(hints)
      // Renews a hint naming any user
      const kept =
        cookies.resolved && hint?.userId !== undefined ? hint : undefined
      const stale = new Set(
        hints
          .filter(({ stamp, userId }) =>
            cookies.resolved ? kept && stamp < kept.stamp : userId !== undefined
          )
          .map(({ name }) => name)
      )
      for (const name of stale)
        headers.append("set-cookie", hintCookie(internals, name))
      // Presented names only; never a new stamp
      if (cookies.resolved)
        headers.append(
          "set-cookie",
          refreshCookie(internals, cookies.resolved.cookie)
        )
      if (kept)
        headers.append(
          "set-cookie",
          hintCookie(internals, kept.name, kept.value)
        )
    }
    if (!resolved || !token) return { data: null, headers }

    return {
      data: {
        token,
        user: resolved.user,
        ...(bearer ? { multiUser: config.multiUser } : {})
      } satisfies TokenResult,
      headers
    }
  }
})
