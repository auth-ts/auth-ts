import { AuthApiError } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readBody } from "../../http/read-body"
import { validateAdditionalFields } from "../../http/validate-additional-fields"
import { insertRow } from "../../lib/insert-row"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import { issueSession } from "../../session/issue-session"
import { presentedSessions } from "../../session/presented-sessions"
import { resolveCallerSession } from "../../session/resolve-session"
import { readRefreshCookies } from "../../session/session-cookies"
import { isBearerTransport } from "../../shared/session-transport"

/** Body accepted by `POST /sign-in/guest`. */
export interface SignInAsGuestInput {
  additionalFields?: Record<string, unknown>
  headers?: Headers
}

/** How `POST /sign-in/guest` appears in the OpenAPI document. */
export const signInAsGuestDocs: EndpointDocs<SignInAsGuestInput> = {
  description: "Fails if this browser is already signed in.",
  tag: "Sign in",
  auth: "none",
  additionalFields: "nested",
  body: { type: "object", properties: {} },
  responses: {
    200: {
      description: "Signed in as a new guest.",
      setsCookie: "refresh",
      schema: "SignInResult"
    },
    409: "Conflict"
  }
}

/**
 * Sign in as a guest.
 *
 * A guest is a full user — real id, real session, real rows under row-level
 * security — which is what makes conversion later a rename rather than a
 * migration.
 *
 * Disabled unless `guest: true`. Worth telling users: a guest who loses the
 * cookie loses the account, until they connect a provider or verify an
 * identifier.
 */
export const signInAsGuest = defineEndpoint({
  method: "POST",
  path: "/sign-in/guest",
  requires: "guest",
  parse: async ({ request }): Promise<SignInAsGuestInput> => {
    const body = await readBody<SignInAsGuestInput>(request, [
      "additionalFields"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: SignInAsGuestInput) => {
    const { config } = internals

    const headers = input.headers ?? new Headers()

    // A browser that is signed in never becomes a guest on top of it: the
    // guest would displace or park a real account, and a guest parked behind
    // one is a row nothing will ever convert. A dead cookie does not count.
    const presented = await presentedSessions(
      internals,
      readRefreshCookies(internals, headers)
    )
    if (
      presented.some(({ session }) => session) ||
      (isBearerTransport(headers) &&
        (await resolveCallerSession(internals, { headers })))
    ) {
      throw new AuthApiError("guestRequiresSignOut")
    }

    const additionalFields = validateAdditionalFields(
      config.user.additionalFields,
      input.additionalFields
    )

    // A brand new row every time, never a lookup: an anonymous account has no
    // identifier to find it by, which is exactly what makes it anonymous.
    const user = await insertRow(internals, "users", {
      emailAddress: null,
      phoneNumber: null,
      name: null,
      image: null,
      primaryUserId: null,
      ...additionalFields,
      type: "guest"
    })

    const issued = await issueSession(internals, {
      user,
      headers,
      amr: ["anonymous"]
    })
    internals.log.info("guestSigninCompleted", {
      userId: user.id,
      authSessionId: issued.session.id
    })

    return {
      data: {
        user: issued.user,
        token: issued.token,
        ...(issued.sessionToken
          ? { sessionToken: issued.sessionToken, multiUser: issued.multiUser }
          : {})
      },
      headers: issued.headers
    }
  }
})
