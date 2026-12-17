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

/**
 * How far a sign-out reaches, for each user it applies to.
 *
 * `"local"` is the default because the alternative is a well-known footgun:
 * signing out on a shared computer should not kill the session on your phone.
 */
export type SignOutScope = "local" | "global"

/** Body accepted by `POST /sign-out`. */
export interface SignOutInput extends CallerInput {
  scope?: SignOutScope
  /**
   * Which of this browser's users to sign out, under `multiUser`.
   *
   * Omit it and every user signed in here goes — the person clicking "sign
   * out" on a shared computer means *everyone*, and a button that quietly left
   * four others one click away would be the surprising behaviour. Name one and
   * only that user goes, whether it is the active one or a parked one; this is
   * what the switcher's per-row sign-out needs, and it is the same id
   * `users/switch` takes.
   *
   * An id that is not signed in here is a 404 rather than a silent no-op.
   */
  userId?: string
}

/** How `POST /sign-out` appears in the OpenAPI document. */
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
    401: {
      description:
        "`unauthenticated`: not signed in, or the session is revoked or expired. Its cookie is cleared.",
      setsCookie: "signedOut",
      schema: "AuthError"
    },
    404: "NotFound"
  }
}

/**
 * Sign out.
 *
 * Two axes, which compose: `scope` says how far each affected user is signed
 * out — this device or everywhere — and `userId` says whether that applies to
 * the active user alone or to every user parked in this browser.
 *
 * There is no "every device but this one": from a stolen session that is the
 * scope that locks the owner out while the thief stays in. `global` costs the
 * thief their session too, and revoking one device sits behind identity
 * verification.
 *
 * Worth stating wherever the button is built: revoked devices keep working until
 * their current access token expires, so "signed out everywhere" means within
 * `jwt.ttl`. That is the same bound the data plane has, by design.
 */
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
    const headers = input.headers ?? new Headers()
    const caller = await authenticate(internals, input)
    const live = await selectOne(internals, "sessions", {
      id: { eq: caller.sessionId },
      ...sessionAge(internals).live
    })
    if (!live) {
      throw new AuthApiError("unauthenticated", {
        headers: cookieHeaders(
          clearedRefreshCookies(internals, {
            headers,
            userIds: [caller.userId]
          })
        )
      })
    }

    const scope = input.scope ?? "local"

    // Every user this browser presented, read without sliding: a session on
    // its way out should not have its life extended by the request ending it.
    // The row's own userId settles whose it is, exactly as the resolver would;
    // a cookie under a name its row does not carry — or whose session is gone —
    // contributes nothing to revoke but still has a cookie worth clearing.
    const fromCookies = (
      await presentedSessions(internals, readRefreshCookies(internals, headers))
    ).map(({ userId, session }) => ({
      userId,
      session: session?.userId === userId ? session : undefined
    }))
    // The caller always counts, cookie or not: a bearer-only client — a native
    // app, a server calling in-process — presents none, and signing out is the
    // one thing it must still be able to do. Its session comes from the token,
    // which is authoritative even where the cookie has since been overwritten.
    const signedIn = fromCookies.some(({ userId }) => userId === caller.userId)
      ? fromCookies
      : [...fromCookies, { userId: caller.userId, session: undefined }]

    const targets =
      input.userId === undefined
        ? signedIn
        : signedIn.filter(({ userId }) => userId === input.userId)
    if (targets.length === 0) throw new AuthApiError("notFound")

    // A session id is what proves the target is this caller's to revoke: it
    // comes from the token, or from a cookie whose own row named the same user.
    // `global` is no exception — deleting by `userId` alone would revoke
    // whoever a forged cookie name pointed at.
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
        clearedRefreshCookies(internals, {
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
