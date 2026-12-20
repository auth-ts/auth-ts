import { AuthApiError } from "../http/auth-api-error"
import { checkRateLimit } from "../http/check-rate-limit"
import { defineEndpoint } from "../http/define-endpoint"
import { readValues } from "../http/read-body"
import { errorName } from "../lib/logger"
import { selectOne } from "../lib/select-one"
import type { EndpointDocs } from "../openapi/endpoint-docs"
import {
  hashUserPassword,
  NEW_PASSWORD_SCHEMA,
  notifyPasswordUpdated,
  selectUserPassword,
  setUserPassword,
  verifyNewUserPassword
} from "../password/password"
import { deleteSessionFlows, deleteSessions } from "../session/delete-sessions"
import { issueSession } from "../session/issue-session"
import { resolveCallerSession } from "../session/resolve-session"
import {
  generateCode,
  requireCode,
  sendCode,
  verifyCode
} from "../verification-code/code"
import {
  createFlow,
  FLOW_TOKEN_SCHEMA,
  invalidSessionToken,
  issueFlowTokens,
  readFlowToken,
  validateFlowToken
} from "../verification-code/flow"
import { resolveCodeIdentifier } from "../verification-code/resolve-code-identifier"

/** Body of `start_password_reset`. */
export interface StartPasswordResetInput {
  email: string
  headers?: Headers
}

/** Body of the password reset steps. */
export interface PasswordResetInput {
  passwordResetSessionToken?: string
  headers?: Headers
}

/** Body of `verify_password_reset_email_code`. */
export interface VerifyPasswordResetInput extends PasswordResetInput {
  code: string
}

/** Body of `set_password_reset_new_password`. */
export interface SetPasswordResetNewPasswordInput extends PasswordResetInput {
  newPassword: string
}

const invalidToken = {
  description:
    "`invalid_password_reset_session_token`: the reset is missing, expired, cancelled or already used.",
  schema: "AuthError"
} as const

/** OpenAPI metadata for `start_password_reset`. */
export const startPasswordResetDocs: EndpointDocs<StartPasswordResetInput> = {
  description:
    "Emails a code to the account with that address. An account with no password gets its first one this way.",
  tag: "Sign in",
  auth: "none",
  body: {
    type: "object",
    properties: { email: { type: "string", format: "email" } },
    required: ["email"]
  },
  responses: {
    200: {
      description: "The code is sent.",
      setsCookie: "flow",
      schema: {
        type: "object",
        properties: { passwordResetSessionToken: FLOW_TOKEN_SCHEMA }
      }
    },
    400: "InvalidField",
    404: {
      description: "`user_not_found`: no account has that address.",
      schema: "AuthError"
    },
    429: "RateLimited"
  }
}

/** Start a password reset. */
export const startPasswordReset = defineEndpoint({
  action: "start_password_reset",
  requires: "password",
  parse: ({ request, values }): StartPasswordResetInput => {
    const body = readValues<StartPasswordResetInput>(values, ["email"])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: StartPasswordResetInput) => {
    const headers = input.headers ?? new Headers()
    const identifier = resolveCodeIdentifier(internals, {
      email: input.email
    })
    const email = identifier.value

    const user = await selectOne(internals, "users", {
      email: { eq: email }
    })
    if (!user) throw new AuthApiError("user_not_found")
    await checkRateLimit(internals, "sends", `send:${email}`)

    const { code, stored } = await generateCode(internals, identifier)
    const { flow, token } = await createFlow(internals, {
      verifyingAction: "password_reset",
      userId: user.id,
      ...stored
    })
    const current = await selectOne(internals, "users", {
      id: { eq: user.id }
    })
    if (current?.email !== email) {
      await internals.db.delete({
        table: "verifications",
        where: { id: { eq: flow.id } }
      })
      throw new AuthApiError("user_not_found")
    }
    internals.log.info("passwordResetStarted", {
      passwordResetSessionId: flow.id,
      userId: user.id,
      email
    })
    await sendCode(internals, identifier, code, "passwordReset", headers)

    return issueFlowTokens(internals, headers, {
      passwordResetSessionToken: token
    })
  }
})

/** OpenAPI metadata for `cancel_password_reset`. */
export const cancelPasswordResetDocs: EndpointDocs<PasswordResetInput> = {
  description: "Deletes the reset, so its code stops working.",
  tag: "Sign in",
  auth: "none",
  body: {
    type: "object",
    properties: { passwordResetSessionToken: FLOW_TOKEN_SCHEMA }
  },
  responses: {
    200: { description: "Cancelled." },
    401: invalidToken
  }
}

/** Cancel a password reset. */
export const cancelPasswordReset = defineEndpoint({
  action: "cancel_password_reset",
  requires: "password",
  parse: ({ request, values }): PasswordResetInput => {
    const body = readValues<PasswordResetInput>(values, [
      "passwordResetSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: PasswordResetInput) => {
    const flow = await validateFlowToken(
      internals,
      readFlowToken(internals, input, "passwordResetSessionToken"),
      ["password_reset"]
    )
    const [deleted] = await internals.db.delete({
      table: "verifications",
      where: { id: { eq: flow.id } }
    })
    if (!deleted) throw invalidSessionToken(flow)

    return { data: undefined }
  }
})

/** OpenAPI metadata for `verify_password_reset_email_code`. */
export const verifyPasswordResetDocs: EndpointDocs<VerifyPasswordResetInput> = {
  description:
    "Verifies the emailed code, once. The reset can then set a new password.",
  tag: "Sign in",
  auth: "none",
  body: {
    type: "object",
    properties: {
      code: { type: "string", description: "Spaces and hyphens are ignored." },
      passwordResetSessionToken: FLOW_TOKEN_SCHEMA
    },
    required: ["code"]
  },
  responses: {
    200: { description: "Verified." },
    400: "InvalidField",
    401: {
      description:
        "`incorrect_email_code` for a wrong code; `invalid_password_reset_session_token` when the reset is missing, expired, cancelled or already used.",
      schema: "AuthError"
    },
    409: {
      description:
        "`identity_verification_already_completed`: set the new password. `conflict`: the account is gone.",
      schema: "AuthError"
    },
    429: "RateLimited"
  }
}

/** Verify a password reset. */
export const verifyPasswordReset = defineEndpoint({
  action: "verify_password_reset_email_code",
  requires: "password",
  parse: ({ request, values }): VerifyPasswordResetInput => {
    const body = readValues<VerifyPasswordResetInput>(values, [
      "code",
      "passwordResetSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: VerifyPasswordResetInput) => {
    const code = requireCode(input.code)
    const flow = await validateFlowToken(
      internals,
      readFlowToken(internals, input, "passwordResetSessionToken"),
      ["password_reset"]
    )
    if (flow.identityVerified) {
      throw new AuthApiError("identity_verification_already_completed")
    }
    const user = flow.userId
      ? await selectOne(internals, "users", { id: { eq: flow.userId } })
      : null
    if (!user) throw new AuthApiError("conflict")
    const tags = {
      passwordResetSessionId: flow.id,
      userId: user.id,
      email: user.email
    }
    const checkedCode = await verifyCode(
      internals,
      flow,
      code,
      `reset:${user.id}`,
      "passwordResetCodeVerificationFailed",
      tags,
      "resetGuesses"
    )

    const [verified] = await internals.db.update({
      table: "verifications",
      where: {
        id: { eq: flow.id },
        identityVerified: { eq: false },
        ...checkedCode
      },
      values: { identityVerified: true, updatedAt: new Date() }
    })
    if (!verified) throw invalidSessionToken(flow)
    internals.log.info("passwordResetCodeVerified", tags)

    return { data: undefined }
  }
})

/** OpenAPI metadata for `set_password_reset_new_password`. */
export const setPasswordResetNewPasswordDocs: EndpointDocs<SetPasswordResetNewPasswordInput> =
  {
    description:
      "Sets the account's password and signs in. A refused password leaves the reset open. Attempts are limited per account, together with password sign-in. Every other session of the account is signed out, and its other resets end. If it fails, start a new reset.",
    tag: "Sign in",
    auth: "none",
    body: {
      type: "object",
      properties: {
        newPassword: NEW_PASSWORD_SCHEMA,
        passwordResetSessionToken: FLOW_TOKEN_SCHEMA
      },
      required: ["newPassword"]
    },
    responses: {
      200: {
        description: "The password is set, and this client is signed in.",
        setsCookie: "refresh",
        schema: "SignInResult"
      },
      400: {
        description:
          "`invalid_password` for a password outside the rules; `weak_password` for one found in a breach; `invalid_field` for a missing one.",
        schema: "AuthError"
      },
      401: invalidToken,
      403: {
        description: "`identity_not_verified`: verify the code first.",
        schema: "AuthError"
      },
      409: {
        description:
          "`conflict`: the account is gone, or another request finished or cancelled the reset, or set the account's password, at the same moment.",
        schema: "AuthError"
      },
      429: "RateLimited"
    }
  }

/** Set the reset's new password. */
export const setPasswordResetNewPassword = defineEndpoint({
  action: "set_password_reset_new_password",
  requires: "password",
  parse: ({ request, values }): SetPasswordResetNewPasswordInput => {
    const body = readValues<SetPasswordResetNewPasswordInput>(values, [
      "newPassword",
      "passwordResetSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: SetPasswordResetNewPasswordInput) => {
    const started = new Date()
    const headers = input.headers ?? new Headers()
    const [flow, active] = await Promise.all([
      validateFlowToken(
        internals,
        readFlowToken(internals, input, "passwordResetSessionToken"),
        ["password_reset"]
      ),
      resolveCallerSession(internals, input)
    ])
    if (!flow.identityVerified) throw new AuthApiError("identity_not_verified")
    const user = flow.userId
      ? await selectOne(internals, "users", { id: { eq: flow.userId } })
      : null
    if (!user) throw new AuthApiError("conflict")
    await checkRateLimit(internals, "passwords", `password:${user.id}`)
    const replaced = await selectUserPassword(internals, user.id)
    const password = await hashUserPassword(
      internals,
      await verifyNewUserPassword(internals, input.newPassword)
    )

    const [claimed] = await internals.db.delete({
      table: "verifications",
      where: { id: { eq: flow.id }, identityVerified: { eq: true } }
    })
    if (!claimed) throw new AuthApiError("conflict")
    // Refuses an account deleted meanwhile
    const [account] = await internals.db.update({
      table: "users",
      where: { id: { eq: user.id } },
      values: { updatedAt: new Date() }
    })
    if (!account) throw new AuthApiError("conflict")
    const owned = { userId: { eq: user.id } }
    const [older] = await setUserPassword(
      internals,
      account.id,
      password,
      replaced,
      (write) => [
        // Before the write: a crash keeps none
        {
          delete: {
            table: "sessions",
            where: { ...owned, createdAt: { lt: started } }
          }
        },
        {
          delete: {
            table: "verifications",
            where: { ...owned, verifyingAction: { eq: "password_reset" } }
          }
        },
        write
      ]
    )
    await notifyPasswordUpdated(internals, account, headers)
    // The reset stands even if these fail
    const settled = await Promise.allSettled([
      deleteSessionFlows(internals, older),
      deleteSessions(internals, owned)
    ])
    for (const result of settled) {
      if (result.status === "rejected") {
        internals.log.error("password reset cleanup failed", {
          errorName: errorName(result.reason)
        })
      }
    }

    const issued = await issueSession(internals, {
      user: account,
      headers,
      amr: ["otp"],
      caller: active
    })
    internals.log.info("passwordResetCompleted", {
      passwordResetSessionId: flow.id,
      userId: account.id,
      email: account.email,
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
