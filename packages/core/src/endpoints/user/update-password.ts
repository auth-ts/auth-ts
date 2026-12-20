import { AuthApiError } from "../../http/auth-api-error"
import { checkRateLimit } from "../../http/check-rate-limit"
import { defineEndpoint } from "../../http/define-endpoint"
import { readValues } from "../../http/read-body"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import {
  hashUserPassword,
  NEW_PASSWORD_SCHEMA,
  notifyPasswordUpdated,
  selectUserPassword,
  setUserPassword,
  verifyNewUserPassword
} from "../../password/password"
import type { CallerInput } from "../../session/authenticate"
import { FLOW_TOKEN_SCHEMA, LOST_CLAIM } from "../../verification-code/flow"
import {
  cancelAction,
  claimAction,
  PASSKEY_VERIFICATION_CHALLENGE_SCHEMA,
  requireVerifiedAction,
  startAction
} from "../../verification-code/identity"

/** Body of the password update steps. */
export interface PasswordUpdateInput extends CallerInput {
  passwordUpdateSessionToken?: string
}

/** Body of `set_password_update_new_password`. */
export interface SetPasswordUpdateNewPasswordInput extends PasswordUpdateInput {
  newPassword: string
}

const updateToken = {
  type: "object",
  properties: { passwordUpdateSessionToken: FLOW_TOKEN_SCHEMA }
} as const

/** OpenAPI metadata for `start_password_update`. */
export const startPasswordUpdateDocs: EndpointDocs<CallerInput> = {
  description:
    "Starts the update and its identity check. Verify with the current password at `verify_identity_verification_user_password`, an emailed code or a passkey, then set the new password.",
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
          passwordUpdateSessionToken: FLOW_TOKEN_SCHEMA,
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

/** Start a password update. */
export const startPasswordUpdate = defineEndpoint({
  action: "start_password_update",
  requires: "password",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, "password_update")
})

/** OpenAPI metadata for `cancel_password_update`. */
export const cancelPasswordUpdateDocs: EndpointDocs<PasswordUpdateInput> = {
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

/** Cancel a password update. */
export const cancelPasswordUpdate = defineEndpoint({
  action: "cancel_password_update",
  requires: "password",
  parse: ({ request, values }): PasswordUpdateInput => {
    const body = readValues<PasswordUpdateInput>(values, [
      "passwordUpdateSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: (internals, input: PasswordUpdateInput) =>
    cancelAction(internals, input, "password_update")
})

/** OpenAPI metadata for `set_password_update_new_password`. */
export const setPasswordUpdateNewPasswordDocs: EndpointDocs<SetPasswordUpdateNewPasswordInput> =
  {
    description:
      "Sets the password, once the update's identity is verified. A refused password leaves the update open. Attempts are limited per account, together with password sign-in. Every session stays signed in. The account's password resets end.",
    tag: "User",
    auth: "bearer",
    body: {
      type: "object",
      properties: {
        newPassword: NEW_PASSWORD_SCHEMA,
        passwordUpdateSessionToken: FLOW_TOKEN_SCHEMA
      },
      required: ["newPassword"]
    },
    responses: {
      200: { description: "The password is set." },
      400: {
        description:
          "`invalid_password` for a password outside the rules; `weak_password` for one found in a breach; `invalid_field` for a missing one.",
        schema: "AuthError"
      },
      401: {
        description:
          "`invalid_password_update_session_token`: no live update; `invalid_auth_session_token` when not signed in.",
        schema: "AuthError"
      },
      403: "VerificationRequired",
      409: {
        description:
          "`conflict`: another request finished or cancelled the update, or set the account's password, at the same moment, or the account is gone.",
        schema: "AuthError"
      },
      429: "RateLimited"
    }
  }

/** Set the update's new password. */
export const setPasswordUpdateNewPassword = defineEndpoint({
  action: "set_password_update_new_password",
  requires: "password",
  parse: ({ request, values }): SetPasswordUpdateNewPasswordInput => {
    const body = readValues<SetPasswordUpdateNewPasswordInput>(values, [
      "newPassword",
      "passwordUpdateSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: SetPasswordUpdateNewPasswordInput) => {
    const { caller, user, flow } = await requireVerifiedAction(
      internals,
      input,
      "password_update"
    )
    await checkRateLimit(internals, "passwords", `password:${user.id}`)
    const replaced = await selectUserPassword(internals, user.id)
    const password = await hashUserPassword(
      internals,
      await verifyNewUserPassword(internals, input.newPassword)
    )

    await claimAction(internals, flow.id)
    // Refuses an account deleted meanwhile
    const [updated] = await internals.db.update({
      table: "users",
      where: { id: { eq: user.id } },
      values: { updatedAt: new Date() }
    })
    if (!updated) throw new AuthApiError("conflict")
    await setUserPassword(
      internals,
      updated.id,
      password,
      replaced,
      (write) => [
        // First, so no reset outlives it
        {
          delete: {
            table: "verifications",
            where: {
              userId: { eq: user.id },
              verifyingAction: { eq: "password_reset" }
            }
          }
        },
        write
      ]
    )
    internals.log.info("passwordUpdateCompleted", {
      authSessionId: caller.sessionId,
      userId: user.id,
      passwordUpdateSessionId: flow.id
    })
    await notifyPasswordUpdated(
      internals,
      updated,
      input.headers ?? new Headers()
    )

    return { data: undefined }
  }
})
