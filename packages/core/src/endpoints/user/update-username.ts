import { AuthApiError } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readBody } from "../../http/read-body"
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

/** Body of `POST /user/update-username/set-new-username`. */
export interface SetNewUsernameInput extends UsernameUpdateInput {
  /** As typed; `null` removes the username. */
  newUsername: string | null
}

const updateToken = {
  type: "object",
  properties: { usernameUpdateSessionToken: FLOW_TOKEN_SCHEMA }
} as const

/** OpenAPI metadata for `POST /user/update-username/start`. */
export const startUsernameUpdateDocs: EndpointDocs<CallerInput> = {
  description:
    "Starts the update and its identity check. Continue with /user/verify/send-code and /user/verify, then set the new username. To change only its capitals, use POST /user.",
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
  method: "POST",
  path: "/user/update-username/start",
  requires: "password",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, "username_update")
})

/** OpenAPI metadata for `POST /user/update-username/cancel`. */
export const cancelUsernameUpdateDocs: EndpointDocs<UsernameUpdateInput> = {
  description:
    "For an update whose identity is verified. Before that, cancel with /user/verify/cancel.",
  tag: "User",
  auth: "bearer",
  body: updateToken,
  responses: {
    204: { description: "Cancelled." },
    401: "Unauthenticated",
    403: "VerificationRequired",
    409: LOST_CLAIM
  }
}

/** Cancel a username update. */
export const cancelUsernameUpdate = defineEndpoint({
  method: "POST",
  path: "/user/update-username/cancel",
  requires: "password",
  parse: async ({ request }): Promise<UsernameUpdateInput> => {
    const body = await readBody<UsernameUpdateInput>(request, [
      "usernameUpdateSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: (internals, input: UsernameUpdateInput) =>
    cancelAction(internals, input, "username_update")
})

/** OpenAPI metadata for `POST /user/update-username/set-new-username`. */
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
        "`invalidUsername` for a username outside the rules; `invalidField` for a missing one.",
      schema: "AuthError"
    },
    401: {
      description:
        "`invalidCode`: no live update; `unauthenticated` when not signed in.",
      schema: "AuthError"
    },
    403: "VerificationRequired",
    409: {
      description:
        "`usernameTaken` when another account has it, which leaves the update open; `conflict` when another request finished or cancelled the update, or took the username, at the same moment, or the account is gone. The update is then spent.",
      schema: "AuthError"
    }
  }
}

/** Set the update's new username. */
export const setNewUsername = defineEndpoint({
  method: "POST",
  path: "/user/update-username/set-new-username",
  requires: "password",
  parse: async ({ request }): Promise<SetNewUsernameInput> => {
    const body = await readBody<SetNewUsernameInput>(request, [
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
      throw new AuthApiError("usernameTaken")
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
