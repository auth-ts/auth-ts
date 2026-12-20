import { AuthApiError, unauthenticated } from "../http/auth-api-error"
import { defineEndpoint } from "../http/define-endpoint"
import { readBody } from "../http/read-body"
import { validateAdditionalFields } from "../http/validate-additional-fields"
import { normalizeUsername } from "../lib/normalize-identifiers"
import type { EndpointDocs } from "../openapi/endpoint-docs"
import type { CallerInput } from "../session/authenticate"
import { authenticateUser } from "../session/authenticate"
import { clearedRefreshCookies } from "../session/session-cookies"
// Aliased: this file exports `updateUser` and `deleteUser`.
import { deleteUser as deleteUserAndRows } from "../user/delete-user"
import { updateUser as updateUserFields } from "../user/update-user"
import { FLOW_TOKEN_SCHEMA, LOST_CLAIM } from "../verification-code/flow"
import {
  cancelAction,
  claimAction,
  PASSKEY_VERIFICATION_CHALLENGE_SCHEMA,
  requireVerifiedAction,
  startAction
} from "../verification-code/identity"

/** Body of `POST /user`. Additional fields go at the top level. */
export interface UpdateUserInput extends CallerInput {
  name?: string
  image?: string
  /** The username in other capitals. */
  displayUsername?: string
  [field: string]: unknown
}

/** OpenAPI metadata for `POST /user`. */
export const updateUserDocs: EndpointDocs<UpdateUserInput> = {
  description:
    "Additional fields go at the top level. Email, phone and username cannot be changed here; `displayUsername` changes only the username's capitals.",
  tag: "User",
  auth: "bearer",
  additionalFields: "flat",
  body: {
    type: "object",
    properties: {
      name: { type: "string" },
      image: { type: "string" },
      displayUsername: {
        type: "string",
        description: "The username in other capitals."
      }
    }
  },
  responses: {
    200: { description: "The updated user.", schema: "User" },
    400: {
      description:
        "`usernameMismatch` when `displayUsername` does not lowercase to the username; `invalidUsername` or `invalidField` for a field outside the rules.",
      schema: "AuthError"
    },
    401: "Unauthenticated",
    409: {
      description: "`conflict`: the username changed at the same moment.",
      schema: "AuthError"
    }
  }
}

/** Update the current user. */
export const updateUser = defineEndpoint({
  method: "POST",
  path: "/user",
  parse: async ({ request, internals }): Promise<UpdateUserInput> => {
    const body = await readBody<UpdateUserInput>(request, [
      "name",
      "image",
      "displayUsername",
      ...Object.keys(internals.config.user.additionalFields)
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: UpdateUserInput) => {
    const { user: current } = await authenticateUser(internals, input)

    const {
      headers: _headers,
      token: _token,
      requestURL: _requestURL,
      name,
      image,
      displayUsername,
      ...rest
    } = input
    for (const value of [name, image]) {
      if (value !== undefined && typeof value !== "string") {
        throw new AuthApiError("invalidField")
      }
    }
    for (const rejected of [
      "email",
      "phoneNumber",
      "username",
      "type",
      "id",
      "primaryUserId"
    ]) {
      if (rejected in rest) {
        throw new AuthApiError("invalidField")
      }
    }

    const additionalFields = validateAdditionalFields(
      internals.config.user.additionalFields,
      rest
    )

    if (
      name === undefined &&
      image === undefined &&
      displayUsername === undefined &&
      Object.keys(additionalFields).length === 0
    ) {
      throw new AuthApiError("invalidField")
    }
    const recased =
      displayUsername === undefined
        ? undefined
        : normalizeUsername(displayUsername)
    if (recased && recased.username !== current.username) {
      throw new AuthApiError("usernameMismatch")
    }

    const user = await updateUserFields(
      internals,
      current,
      {
        name,
        image,
        displayUsername: recased?.displayUsername,
        ...additionalFields
      },
      recased ? { username: { eq: recased.username } } : {}
    )
    if (!user) throw recased ? new AuthApiError("conflict") : unauthenticated()

    return { data: user }
  }
})

/** Body of the account deletion steps. */
export interface DeleteUserInput extends CallerInput {
  accountDeletionSessionToken?: string
}

const deletionToken = {
  type: "object",
  properties: { accountDeletionSessionToken: FLOW_TOKEN_SCHEMA }
} as const

/** OpenAPI metadata for `POST /user/delete/start`. */
export const startUserDeletionDocs: EndpointDocs<CallerInput> = {
  description:
    "Starts the deletion and its identity check. Continue with /user/verify/send-code and /user/verify, then DELETE /user.",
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
          accountDeletionSessionToken: FLOW_TOKEN_SCHEMA,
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

/** Start deleting the current user. */
export const startUserDeletion = defineEndpoint({
  method: "POST",
  path: "/user/delete/start",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, "account_deletion")
})

/** OpenAPI metadata for `POST /user/delete/cancel`. */
export const cancelUserDeletionDocs: EndpointDocs<DeleteUserInput> = {
  description:
    "For a deletion whose identity is verified. Before that, cancel with /user/verify/cancel.",
  tag: "User",
  auth: "bearer",
  body: deletionToken,
  responses: {
    204: { description: "Cancelled." },
    401: "Unauthenticated",
    403: "VerificationRequired",
    409: LOST_CLAIM
  }
}

/** Cancel deleting the current user. */
export const cancelUserDeletion = defineEndpoint({
  method: "POST",
  path: "/user/delete/cancel",
  parse: async ({ request }): Promise<DeleteUserInput> => {
    const body = await readBody<DeleteUserInput>(request, [
      "accountDeletionSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: (internals, input: DeleteUserInput) =>
    cancelAction(internals, input, "account_deletion")
})

/** OpenAPI metadata for `DELETE /user`. */
export const deleteUserDocs: EndpointDocs<DeleteUserInput> = {
  description:
    "Confirms a deletion started with /user/delete/start, once its identity is verified. Only 204 means deleted.",
  tag: "User",
  auth: "bearer",
  body: deletionToken,
  responses: {
    204: { description: "Deleted.", setsCookie: "signedOut" },
    401: {
      description:
        "`invalidCode`: no live deletion; `unauthenticated` when not signed in.",
      schema: "AuthError"
    },
    403: "VerificationRequired",
    409: LOST_CLAIM
  }
}

/** Delete the current user. */
export const deleteUser = defineEndpoint({
  method: "DELETE",
  path: "/user",
  parse: async ({ request }): Promise<DeleteUserInput> => {
    const body = await readBody<DeleteUserInput>(request, [
      "accountDeletionSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: DeleteUserInput) => {
    const headers = input.headers ?? new Headers()
    const { caller, user, flow } = await requireVerifiedAction(
      internals,
      input,
      "account_deletion"
    )
    await claimAction(internals, flow.id)
    await deleteUserAndRows(internals, user)
    internals.log.info("accountDeletionCompleted", {
      authSessionId: caller.sessionId,
      userId: user.id,
      accountDeletionSessionId: flow.id
    })

    const cleared = await clearedRefreshCookies(internals, {
      headers,
      userIds: [user.id]
    })

    return {
      data: undefined,
      status: 204,
      headers: new Headers(cleared.map((cookie) => ["set-cookie", cookie]))
    }
  }
})
