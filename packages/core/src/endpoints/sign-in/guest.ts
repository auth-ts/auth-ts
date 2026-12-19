import { AuthApiError } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readBody } from "../../http/read-body"
import { validateAdditionalFields } from "../../http/validate-additional-fields"
import { insertRow } from "../../lib/insert-row"
import { errorName } from "../../lib/logger"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import { issueSession } from "../../session/issue-session"
import { presentedSessions } from "../../session/presented-sessions"
import { resolveCallerSession } from "../../session/resolve-session"
import { readRefreshCookies } from "../../session/session-cookies"
import { isBearerTransport } from "../../shared/session-transport"
import { undoUser } from "../../user/find-or-create-user"

/** Body accepted by `POST /sign-in/guest`. */
export interface SignInAsGuestInput {
  additionalFields?: Record<string, unknown>
  headers?: Headers
}

/** OpenAPI metadata for `POST /sign-in/guest`. */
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

/** Sign in as a guest. */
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

    // Guests behind real accounts never convert.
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
    }).catch(async (error: unknown) => {
      await undoUser(internals, user).catch((undo: unknown) => {
        internals.log.error("guest sign-in restore failed", {
          errorName: errorName(undo)
        })
      })
      throw error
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
