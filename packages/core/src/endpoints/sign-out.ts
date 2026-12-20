import { AuthApiError } from "../http/auth-api-error"
import { defineEndpoint } from "../http/define-endpoint"
import { readBody } from "../http/read-body"
import { selectOne } from "../lib/select-one"
import type { EndpointDocs } from "../openapi/endpoint-docs"
import type { CallerInput } from "../session/authenticate"
import { authenticate } from "../session/authenticate"
import { deleteSessions } from "../session/delete-sessions"
import { presentedSessions } from "../session/presented-sessions"
import {
  clearedRefreshCookies,
  readRefreshCookies
} from "../session/session-cookies"
import { sessionAge } from "../session/session-token"

/** This device (`"local"`, the default) or every device (`"global"`). */
export type SignOutScope = "local" | "global"

/** Body accepted by `POST /sign-out`. */
export interface SignOutInput extends CallerInput {
  scope?: SignOutScope
  /**
   * Under `multiUser`, the one user in this browser to sign out.
   * Omit it to sign out every user here. An id not signed in here is a 404.
   */
  userId?: string
}

/** OpenAPI metadata for `POST /sign-out`. */
export const signOutDocs: EndpointDocs<SignOutInput> = {
  tag: "Session",
  auth: "bearer",
  body: {
    type: "object",
    properties: {
      scope: {
        type: "string",
        enum: ["local", "global"],
        description: "This device or everywhere. Defaults to `local`."
      },
      userId: {
        type: "string",
        description:
          "Under `multiUser`, the one user to sign out. Omit it and every user signed in here goes."
      }
    }
  },
  responses: {
    204: { description: "Signed out.", setsCookie: "signedOut" },
    400: "InvalidField",
    401: {
      description:
        "`unauthenticated`: not signed in, or the session is revoked or expired. Its cookie is cleared.",
      setsCookie: "signedOut",
      schema: "AuthError"
    },
    404: "NotFound"
  }
}

/** Sign out. */
export const signOut = defineEndpoint({
  method: "POST",
  path: "/sign-out",
  parse: async ({ request }): Promise<SignOutInput> => {
    const body = await readBody<{ scope?: SignOutScope; userId?: string }>(
      request,
      ["scope", "userId"]
    )

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: SignOutInput) => {
    if (
      input.scope !== undefined &&
      input.scope !== "local" &&
      input.scope !== "global"
    ) {
      throw new AuthApiError("invalidField")
    }
    const headers = input.headers ?? new Headers()
    const caller = await authenticate(internals, input)
    const live = await selectOne(internals, "sessions", {
      id: { eq: caller.sessionId },
      ...sessionAge(internals).live
    })
    if (!live) {
      throw new AuthApiError("unauthenticated", {
        headers: cookieHeaders(
          await clearedRefreshCookies(internals, {
            headers,
            sessionId: caller.sessionId
          })
        )
      })
    }

    const scope = input.scope ?? "local"

    // Read without sliding; row's userId must match.
    const fromCookies = (
      await presentedSessions(
        internals,
        await readRefreshCookies(internals, headers)
      )
    ).map(({ userId, session }) => ({
      userId,
      session: session?.userId === userId ? session : undefined
    }))
    // Bearer-only clients present no cookie but count.
    const signedIn = fromCookies.some(({ userId }) => userId === caller.userId)
      ? fromCookies
      : [...fromCookies, { userId: caller.userId, session: undefined }]

    const targets =
      input.userId === undefined
        ? signedIn
        : signedIn.filter(({ userId }) => userId === input.userId)
    if (targets.length === 0) throw new AuthApiError("notFound")

    // Names are forgeable; revoke only proven sessions.
    const proven = targets.flatMap(({ userId, session }) => [
      ...(session ? [{ userId, sessionId: session.id }] : []),
      ...(userId === caller.userId
        ? [{ userId, sessionId: caller.sessionId }]
        : [])
    ])
    await Promise.all(
      [
        ...new Set(
          proven.map(({ userId, sessionId }) =>
            scope === "global" ? userId : sessionId
          )
        )
      ].map((id) =>
        deleteSessions(
          internals,
          scope === "global" ? { userId: { eq: id } } : { id: { eq: id } }
        )
      )
    )

    internals.log.info("signedOut", {
      authSessionId: caller.sessionId,
      userId: caller.userId,
      scope,
      users: [...new Set(targets.map(({ userId }) => userId))]
    })

    // Each session clears only its own cookie
    return {
      data: undefined,
      status: 204,
      headers: cookieHeaders(
        await clearedRefreshCookies(internals, {
          headers,
          ...(input.userId === undefined ? {} : { userIds: [input.userId] })
        })
      )
    }
  }
})

function cookieHeaders(cookies: string[]) {
  const headers = new Headers()
  for (const cookie of cookies) headers.append("set-cookie", cookie)

  return headers
}
