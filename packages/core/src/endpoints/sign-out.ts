import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import type { ParseContext } from "../http/define-endpoint"
import { defineEndpoint } from "../http/define-endpoint"
import { readValues } from "../http/read-body"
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

/** Values accepted by `sign_out` and `sign_out_all_devices`. */
export interface SignOutInput extends CallerInput {
  /**
   * Under `multiUser`, the one user in this browser to sign out.
   * Omit it to sign out every user here. An id not signed in here is a 404.
   */
  userId?: string
}

/** OpenAPI metadata for `sign_out`. */
export const signOutDocs: EndpointDocs<SignOutInput> = {
  description: "Ends the sessions signed in on this device.",
  tag: "Session",
  auth: "bearer",
  body: {
    type: "object",
    properties: {
      userId: {
        type: "string",
        description:
          "Under `multiUser`, the one user to sign out. Omit it and every user signed in here goes."
      }
    }
  },
  responses: {
    200: { description: "Signed out.", setsCookie: "signedOut" },
    400: "InvalidField",
    401: {
      description:
        "`invalid_auth_session_token`: not signed in, or the session is revoked or expired. Its cookie is cleared.",
      setsCookie: "signedOut",
      schema: "AuthError"
    },
    404: "NotFound"
  }
}

/** OpenAPI metadata for `sign_out_all_devices`. */
export const signOutAllDevicesDocs: EndpointDocs<SignOutInput> = {
  ...signOutDocs,
  description: "Ends every session of each user signed out, on every device."
}

const parseSignOut = ({ request, values }: ParseContext): SignOutInput => ({
  ...readValues<SignOutInput>(values, ["userId"]),
  headers: request.headers
})

/** Sign out. */
export const signOut = defineEndpoint({
  action: "sign_out",
  parse: parseSignOut,
  run: (internals, input: SignOutInput) =>
    signOutSessions(internals, input, "local")
})

/** Sign out of all devices. */
export const signOutAllDevices = defineEndpoint({
  action: "sign_out_all_devices",
  parse: parseSignOut,
  run: (internals, input: SignOutInput) =>
    signOutSessions(internals, input, "global")
})

async function signOutSessions(
  internals: AuthInternals,
  input: SignOutInput,
  scope: "local" | "global"
) {
  const headers = input.headers ?? new Headers()
  const caller = await authenticate(internals, input)
  const live = await selectOne(internals, "sessions", {
    id: { eq: caller.sessionId },
    ...sessionAge(internals).live
  })
  if (!live) {
    throw new AuthApiError("invalid_auth_session_token", {
      headers: cookieHeaders(
        await clearedRefreshCookies(internals, {
          headers,
          sessionId: caller.sessionId
        })
      )
    })
  }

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
  if (targets.length === 0) throw new AuthApiError("not_found")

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
    headers: cookieHeaders(
      await clearedRefreshCookies(internals, {
        headers,
        ...(input.userId === undefined ? {} : { userIds: [input.userId] })
      })
    )
  }
}

function cookieHeaders(cookies: string[]) {
  const headers = new Headers()
  for (const cookie of cookies) headers.append("set-cookie", cookie)

  return headers
}
