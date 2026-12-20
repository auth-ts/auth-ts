import { AuthApiError } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readValues } from "../../http/read-body"
import {
  normalizeUsername,
  USERNAME_SCHEMA
} from "../../lib/normalize-identifiers"
import { selectOne } from "../../lib/select-one"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import type { CallerInput } from "../../session/authenticate"
import { FLOW_TOKEN_SCHEMA, LOST_CLAIM } from "../../verification-code/flow"
import {
  cancelAction,
  claimAction,
  PASSKEY_VERIFICATION_CHALLENGE_SCHEMA,
  requireVerifiedAction,
  startAction
} from "../../verification-code/identity"

/** Body of the username update steps. */
export interface UsernameUpdateInput extends CallerInput {
  usernameUpdateSessionToken?: string
}

/** Body of `set_username_update_new_username`. */
export interface SetNewUsernameInput extends UsernameUpdateInput {
  /** As typed; `null` removes the username. */
  newUsername: string | null
}

const updateToken = {
  type: "object",
  properties: { usernameUpdateSessionToken: FLOW_TOKEN_SCHEMA }
} as const

/** OpenAPI metadata for `start_username_update`. */
export const startUsernameUpdateDocs: EndpointDocs<CallerInput> = {
  description:
    "Starts the update and its identity check. Continue with `issue_identity_verification_email_code` and `verify_identity_verification_email_code`, then set the new username. To change only its capitals, use `update_user`.",
  tag: "User",
  auth: "bearer",
  responses: {
    200: {
      description:
        "Started. Carries both flow tokens and the passkey challenge.",
      setsCookie: "flow",
      schema: {
        type: "object",
        properties: {
          usernameUpdateSessionToken: FLOW_TOKEN_SCHEMA,
          identityVerificationSessionToken: FLOW_TOKEN_SCHEMA,
          passkeyVerificationChallenge: PASSKEY_VERIFICATION_CHALLENGE_SCHEMA
        },
        required: ["passkeyVerificationChallenge"]
      }
    },
    401: "Unauthenticated",
    409: "GuestCannotReceiveCode"
  }
}

/** Start a username update. */
export const startUsernameUpdate = defineEndpoint({
  action: "start_username_update",
  requires: "password",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, "username_update")
})

/** OpenAPI metadata for `cancel_username_update`. */
export const cancelUsernameUpdateDocs: EndpointDocs<UsernameUpdateInput> = {
  description:
    "For an update whose identity is verified. Before that, cancel with `cancel_identity_verification`.",
  tag: "User",
  auth: "bearer",
  body: updateToken,
  responses: {
    200: { description: "Cancelled." },
    401: "Unauthenticated",
    403: "VerificationRequired",
    409: LOST_CLAIM
  }
}

/** Cancel a username update. */
export const cancelUsernameUpdate = defineEndpoint({
  action: "cancel_username_update",
  requires: "password",
  parse: ({ request, values }): UsernameUpdateInput => {
    const body = readValues<UsernameUpdateInput>(values, [
      "usernameUpdateSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: (internals, input: UsernameUpdateInput) =>
    cancelAction(internals, input, "username_update")
})

/** OpenAPI metadata for `set_username_update_new_username`. */
export const setNewUsernameDocs: EndpointDocs<SetNewUsernameInput> = {
  description:
    "Sets or removes the username, once the update's identity is verified. A taken or invalid username leaves the update open; `conflict` means it is spent.",
  tag: "User",
  auth: "bearer",
  body: {
    type: "object",
    properties: {
      newUsername: {
        oneOf: [USERNAME_SCHEMA, { type: "null" }],
        description: "`null` removes the username."
      },
      usernameUpdateSessionToken: FLOW_TOKEN_SCHEMA
    },
    required: ["newUsername"]
  },
  responses: {
    200: {
      description: "The user, carrying the new username.",
      schema: "User"
    },
    400: {
      description:
        "`invalid_username` for a username outside the rules; `invalid_field` for a missing one.",
      schema: "AuthError"
    },
    401: {
      description:
        "`invalid_username_update_session_token`: no live update; `invalid_auth_session_token` when not signed in.",
      schema: "AuthError"
    },
    403: "VerificationRequired",
    409: {
      description:
        "`username_taken` when another account has it, which leaves the update open; `conflict` when another request finished or cancelled the update, or took the username, at the same moment, or the account is gone. The update is then spent.",
      schema: "AuthError"
    }
  }
}

/** Set the update's new username. */
export const setNewUsername = defineEndpoint({
  action: "set_username_update_new_username",
  requires: "password",
  parse: ({ request, values }): SetNewUsernameInput => {
    const body = readValues<SetNewUsernameInput>(values, [
      "newUsername",
      "usernameUpdateSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: SetNewUsernameInput) => {
    const { caller, user, flow } = await requireVerifiedAction(
      internals,
      input,
      "username_update"
    )
    const values =
      input.newUsername === null
        ? { username: null, displayUsername: null }
        : normalizeUsername(input.newUsername)
    const owner = async () =>
      values.username === null
        ? undefined
        : selectOne(internals, "users", { username: { eq: values.username } })
    const current = await owner()
    if (current && current.id !== user.id) {
      throw new AuthApiError("username_taken")
    }

    await claimAction(internals, flow.id)
    const [updated] = await internals.db
      .update({
        table: "users",
        where: { id: { eq: user.id } },
        values: { ...values, updatedAt: new Date() }
      })
      .catch(async (error: unknown) => {
        if (await owner()) throw new AuthApiError("conflict")
        throw error
      })
    if (!updated) throw new AuthApiError("conflict")
    internals.log.info("usernameUpdateCompleted", {
      authSessionId: caller.sessionId,
      userId: user.id,
      usernameUpdateSessionId: flow.id
    })

    return { data: updated }
  }
})
