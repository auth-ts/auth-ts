import { AuthApiError } from "../http/auth-api-error"
import { defineEndpoint } from "../http/define-endpoint"
import { readBody } from "../http/read-body"
import { validateAdditionalFields } from "../http/validate-additional-fields"
import type { EndpointDocs } from "../openapi/endpoint-docs"
import type { CallerInput } from "../session/authenticate"
import { authenticateUser } from "../session/authenticate"
import { clearedRefreshCookies } from "../session/session-cookies"
// Aliased: this file owns the HTTP names `updateUser` and `deleteUser`.
import { deleteUser as deleteUserAndRows } from "../user/delete-user"
import { updateUser as updateUserFields } from "../user/update-user"
import {
  clearFlowTokens,
  FLOW_TOKEN_SCHEMA,
  LOST_CLAIM
} from "../verification-code/flow"
import {
  cancelAction,
  claimAction,
  PASSKEY_VERIFICATION_CHALLENGE_SCHEMA,
  requireVerifiedAction,
  startAction
} from "../verification-code/identity"

/**
 * The flat body accepted by `POST /user`.
 *
 * Flat because for this endpoint the whole payload *is* user fields — there are
 * no credentials mixed in, unlike sign-up, which is why sign-up keeps
 * `additionalFields` nested and this does not.
 */
export interface UpdateUserInput extends CallerInput {
  name?: string
  image?: string
  [field: string]: unknown
}

/** How `POST /user` appears in the OpenAPI document. */
export const updateUserDocs: EndpointDocs<UpdateUserInput> = {
  description:
    "Additional fields go at the top level. Email and phone cannot be changed here.",
  tag: "User",
  auth: "bearer",
  additionalFields: "flat",
  body: {
    type: "object",
    properties: { name: { type: "string" }, image: { type: "string" } }
  },
  responses: {
    200: { description: "The updated user.", schema: "User" },
    400: "InvalidField",
    401: "Unauthenticated"
  }
}

/**
 * Update the current user.
 *
 * `emailAddress` and `phoneNumber` are rejected rather than updated. An identifier is
 * the anchor every sign-in resolves to, so changing one re-keys the account —
 * that is a ceremony with a code verified at the *new* address, not a field you
 * can post. `type` is rejected for the obvious reason: it would be
 * self-promotion to admin.
 */
export const updateUser = defineEndpoint({
  method: "POST",
  path: "/user",
  parse: async ({ request, internals }): Promise<UpdateUserInput> => {
    const body = await readBody<UpdateUserInput>(request, [
      "name",
      "image",
      ...Object.keys(internals.config.user.additionalFields)
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: UpdateUserInput) => {
    const { user: current } = await authenticateUser(internals, input)

    const { headers: _headers, token: _token, name, image, ...rest } = input
    for (const [field, value] of [
      ["name", name],
      ["image", image]
    ] as const) {
      if (value !== undefined && typeof value !== "string") {
        throw new AuthApiError("invalidField", {
          message: `${field} must be a string.`
        })
      }
    }
    for (const rejected of [
      "emailAddress",
      "phoneNumber",
      "type",
      "id",
      "primaryUserId"
    ]) {
      if (rejected in rest) {
        throw new AuthApiError("invalidField", {
          message: `${rejected} cannot be changed here.`
        })
      }
    }

    const additionalFields = validateAdditionalFields(
      internals.config.user.additionalFields,
      rest
    )

    // An update that changes nothing is a client mistake, and saying so beats a
    // 200 that looks like success. Core would skip the write rather than send
    // an empty `SET`, so this is about answering the caller honestly rather
    // than about protecting the database.
    if (
      name === undefined &&
      image === undefined &&
      Object.keys(additionalFields).length === 0
    ) {
      throw new AuthApiError("invalidField", {
        message: "Provide at least one field to update."
      })
    }

    const user = await updateUserFields(internals, current, {
      name,
      image,
      ...additionalFields
    })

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
    204: { description: "Cancelled.", setsCookie: "cleared" },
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

    const responseHeaders = clearFlowTokens(internals, [
      "accountDeletionSessionToken"
    ])
    for (const cookie of clearedRefreshCookies(internals, {
      headers,
      userIds: [user.id]
    })) {
      responseHeaders.append("set-cookie", cookie)
    }

    return { data: undefined, status: 204, headers: responseHeaders }
  }
})
