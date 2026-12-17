import type { AuthUser } from "../core/auth-database"
import { AuthApiError } from "../http/auth-api-error"
import { defineEndpoint } from "../http/define-endpoint"
import { selectOne } from "../lib/select-one"
import type { EndpointDocs } from "../openapi/endpoint-docs"
import type { CallerInput } from "../session/authenticate"
import { authenticateUser } from "../session/authenticate"
import {
  newestSessions,
  presentedSessions
} from "../session/presented-sessions"
import type { RefreshCookie } from "../session/session-cookies"
import { readRefreshCookies } from "../session/session-cookies"
import { base64ToBytes } from "../shared/base64url"
import {
  isBearerTransport,
  MAX_SESSIONS,
  MAX_SESSIONS_LENGTH,
  SESSIONS_HEADER
} from "../shared/session-transport"

/** OpenAPI metadata for `GET /users`. */
export const listUsersDocs: EndpointDocs<never> = {
  description: `Read from this browser's refresh cookies, so parked accounts are listed too, not only the active one. Bearer transport reads the stored session credentials from \`${SESSIONS_HEADER}\` instead. Listing never extends a session.`,
  tag: "Users",
  auth: "bearer",
  headers: {
    [SESSIONS_HEADER]: {
      description: `Bearer transport only; ignored under cookie transport. The session credentials the app holds, each percent-encoded, comma-separated: at most ${MAX_SESSIONS}, ${MAX_SESSIONS_LENGTH} characters in all. Each session counts for the user its row names.`,
      schema: { type: "string" }
    }
  },
  responses: {
    200: {
      description:
        "Every user signed in to this browser, or named by a live credential in the header.",
      schema: { type: "array", items: "User" }
    },
    400: "InvalidField",
    401: "Unauthenticated"
  }
}

function headerSessions(headers: Headers): RefreshCookie[] {
  const value = headers.get(SESSIONS_HEADER) ?? ""
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
  if (value.length > MAX_SESSIONS_LENGTH || items.length > MAX_SESSIONS)
    throw new AuthApiError("invalidField")

  return items.map((item) => {
    let token: string
    try {
      token = decodeURIComponent(item)
    } catch {
      throw new AuthApiError("invalidField")
    }
    const separator = token.lastIndexOf(".")
    if (
      separator < 1 ||
      /\s/.test(item) ||
      base64ToBytes(token.slice(separator + 1))?.length !== 32
    )
      throw new AuthApiError("invalidField")
    // The session row names the owner.
    return { userId: "", sessionId: token.slice(0, separator), token }
  })
}

/** List the signed in users. */
export const listUsers = defineEndpoint({
  method: "GET",
  path: "/users",
  requires: "multiUser",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: async (internals, input: CallerInput) => {
    const headers = input.headers ?? new Headers()
    const bearer = isBearerTransport(headers)
    const credentials = bearer
      ? headerSessions(headers)
      : readRefreshCookies(internals, headers)
    await authenticateUser(internals, input)

    // Read by session owner, not cookie name.
    const presented = (await presentedSessions(internals, credentials)).map(
      (held) =>
        bearer && held.session ? { ...held, userId: held.session.userId } : held
    )
    const users = await Promise.all(
      [...new Set(newestSessions(presented).map(({ userId }) => userId))].map(
        (id) => selectOne(internals, "users", { id: { eq: id } })
      )
    )

    return { data: users.filter((user): user is AuthUser => user !== null) }
  }
})
