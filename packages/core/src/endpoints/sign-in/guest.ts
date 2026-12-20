import { AuthApiError } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readValues } from "../../http/read-body"
import { validateAdditionalFields } from "../../http/validate-additional-fields"
import { insertRow } from "../../lib/insert-row"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import { issueSession } from "../../session/issue-session"
import { presentedSessions } from "../../session/presented-sessions"
import { resolveCallerSession } from "../../session/resolve-session"
import { readRefreshCookies } from "../../session/session-cookies"
import { isBearerTransport } from "../../shared/session-transport"

/** Body accepted by `sign_in_as_guest`. */
export interface SignInAsGuestInput {
  additionalFields?: Record<string, unknown>
  headers?: Headers
}

/** OpenAPI metadata for `sign_in_as_guest`. */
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
  action: "sign_in_as_guest",
  requires: "guest",
  parse: ({ request, values }): SignInAsGuestInput => {
    const body = readValues<SignInAsGuestInput>(values, ["additionalFields"])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: SignInAsGuestInput) => {
    const { config } = internals

    const headers = input.headers ?? new Headers()

    // Guests behind real accounts never convert.
    const presented = await presentedSessions(
      internals,
      await readRefreshCookies(internals, headers)
    )
    if (
      presented.some(({ session }) => session) ||
      (isBearerTransport(headers) &&
        (await resolveCallerSession(internals, { headers })))
    ) {
      throw new AuthApiError("guest_requires_sign_out")
    }

    const additionalFields = validateAdditionalFields(
      config.user.additionalFields,
      input.additionalFields
    )

    const user = await insertRow(internals, "users", {
      email: null,
      phoneNumber: null,
      username: null,
      displayUsername: null,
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
