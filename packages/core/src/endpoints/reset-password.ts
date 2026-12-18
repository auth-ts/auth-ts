import { AuthApiError } from "../http/auth-api-error"
import { checkRateLimit } from "../http/check-rate-limit"
import { defineEndpoint } from "../http/define-endpoint"
import { readBody } from "../http/read-body"
import { errorName } from "../lib/logger"
import { selectOne } from "../lib/select-one"
import type { EndpointDocs } from "../openapi/endpoint-docs"
import {
  hashUserPassword,
  NEW_PASSWORD_SCHEMA,
  notifyPasswordUpdated,
  selectUserPassword,
  setUserPassword,
  verifyNewUserPassword,
  verifyUserPassword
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
  clearFlowTokens,
  createFlow,
  FLOW_TOKEN_SCHEMA,
  issueFlowTokens,
  readFlowToken,
  validateFlowToken
} from "../verification-code/flow"
import { resolveCodeIdentifier } from "../verification-code/resolve-code-identifier"

/** Body of `POST /reset-password/start`. */
export interface StartPasswordResetInput {
  emailAddress: string
  headers?: Headers
}

/** Body of the password reset steps. */
export interface PasswordResetInput {
  passwordResetSessionToken?: string
  headers?: Headers
}

/** Body of `POST /reset-password/verify`. */
export interface VerifyPasswordResetInput extends PasswordResetInput {
  code: string
}

/** Body of `POST /reset-password/set-new-password`. */
export interface SetPasswordResetNewPasswordInput extends PasswordResetInput {
  newPassword: string
}

const invalidToken = {
  description:
    "`invalidCode`: the reset is missing, expired, cancelled or already used.",
  schema: "AuthError"
} as const

/** OpenAPI metadata for `POST /reset-password/start`. */
export const startPasswordResetDocs: EndpointDocs<StartPasswordResetInput> = {
  description:
    "Emails a code to the account with that address. An account with no password gets its first one this way.",
  tag: "Sign in",
  auth: "none",
  body: {
    type: "object",
    properties: { emailAddress: { type: "string", format: "email" } },
    required: ["emailAddress"]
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
      description: "`userNotFound`: no account has that address.",
      schema: "AuthError"
    },
    429: "RateLimited"
  }
}

/** Start a password reset. */
export const startPasswordReset = defineEndpoint({
  method: "POST",
  path: "/reset-password/start",
  requires: "password",
  parse: async ({ request }): Promise<StartPasswordResetInput> => {
    const body = await readBody<StartPasswordResetInput>(request, [
      "emailAddress"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: StartPasswordResetInput) => {
    const headers = input.headers ?? new Headers()
    const identifier = resolveCodeIdentifier(internals, {
      emailAddress: input.emailAddress
    })
    const emailAddress = identifier.value

    const user = await selectOne(internals, "users", {
      emailAddress: { eq: emailAddress }
    })
    if (!user) throw new AuthApiError("userNotFound")
    await checkRateLimit(internals, "sends", `send:${emailAddress}`)

    const { code, stored } = await generateCode(internals, "emailAddress")
    const { flow, token } = await createFlow(internals, {
      verifyingAction: "password_reset",
      userId: user.id,
      ...stored
    })
    const current = await selectOne(internals, "users", {
      id: { eq: user.id }
    })
    if (current?.emailAddress !== emailAddress) {
      await internals.db.delete({
        table: "verifications",
        where: { id: { eq: flow.id } }
      })
      throw new AuthApiError("userNotFound")
    }
    internals.log.info("passwordResetStarted", {
      passwordResetSessionId: flow.id,
      userId: user.id,
      emailAddress
    })
    await sendCode(internals, identifier, code, "passwordReset", headers)

    return issueFlowTokens(internals, headers, {
      passwordResetSessionToken: token
    })
  }
})

/** OpenAPI metadata for `POST /reset-password/cancel`. */
export const cancelPasswordResetDocs: EndpointDocs<PasswordResetInput> = {
  description: "Deletes the reset, so its code stops working.",
  tag: "Sign in",
  auth: "none",
  body: {
    type: "object",
    properties: { passwordResetSessionToken: FLOW_TOKEN_SCHEMA }
  },
  responses: {
    204: { description: "Cancelled.", setsCookie: "cleared" },
    401: invalidToken
  }
}

/** Cancel a password reset. */
export const cancelPasswordReset = defineEndpoint({
  method: "POST",
  path: "/reset-password/cancel",
  requires: "password",
  parse: async ({ request }): Promise<PasswordResetInput> => {
    const body = await readBody<PasswordResetInput>(request, [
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
    if (!deleted) throw new AuthApiError("invalidCode")

    return {
      data: undefined,
      status: 204,
      headers: clearFlowTokens(internals, ["passwordResetSessionToken"])
    }
  }
})

/** OpenAPI metadata for `POST /reset-password/verify`. */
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
    204: { description: "Verified." },
    400: "InvalidField",
    401: {
      description:
        "`incorrectCode` for a wrong code; `invalidCode` when the reset is missing, expired, cancelled or already used.",
      schema: "AuthError"
    },
    409: {
      description:
        "`userIdentityAlreadyVerified`: set the new password. `conflict`: the account is gone.",
      schema: "AuthError"
    },
    429: "RateLimited"
  }
}

/** Verify a password reset. */
export const verifyPasswordReset = defineEndpoint({
  method: "POST",
  path: "/reset-password/verify",
  requires: "password",
  parse: async ({ request }): Promise<VerifyPasswordResetInput> => {
    const body = await readBody<VerifyPasswordResetInput>(request, [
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
      throw new AuthApiError("userIdentityAlreadyVerified")
    }
    const user = flow.userId
      ? await selectOne(internals, "users", { id: { eq: flow.userId } })
      : null
    if (!user) throw new AuthApiError("conflict")
    const tags = {
      passwordResetSessionId: flow.id,
      userId: user.id,
      emailAddress: user.emailAddress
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
      values: { identityVerified: true }
    })
    if (!verified) throw new AuthApiError("invalidCode")
    internals.log.info("passwordResetCodeVerified", tags)

    return { data: undefined, status: 204 }
  }
})

/** OpenAPI metadata for `POST /reset-password/set-new-password`. */
export const setPasswordResetNewPasswordDocs: EndpointDocs<SetPasswordResetNewPasswordInput> =
  {
    description:
      "Sets the account's password and signs in. A refused password leaves the reset open. Attempts are limited per account, together with password sign-in. Every other session of the account is signed out, and its other resets end. If saving the password fails, the password is unchanged and the reset stays open. If signing in fails after the password is set, sending the same password again only signs in.",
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
          "`invalidPassword` for a password outside the rules; `weakPassword` for one found in a breach; `invalidField` for a missing one.",
        schema: "AuthError"
      },
      401: invalidToken,
      403: {
        description: "`verificationRequired`: verify the code first.",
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
  method: "POST",
  path: "/reset-password/set-new-password",
  requires: "password",
  parse: async ({ request }): Promise<SetPasswordResetNewPasswordInput> => {
    const body = await readBody<SetPasswordResetNewPasswordInput>(request, [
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
    if (!flow.identityVerified) throw new AuthApiError("verificationRequired")
    const user = flow.userId
      ? await selectOne(internals, "users", { id: { eq: flow.userId } })
      : null
    if (!user) throw new AuthApiError("conflict")
    const { emailCodeHash } = flow
    const reopen = (row: typeof flow) =>
      internals.db
        .insert({ table: "verifications", values: row })
        .catch((error: unknown) => {
          internals.log.error("password reset restore failed", {
            errorName: errorName(error)
          })
        })
    let account = user
    if (emailCodeHash === null) {
      const stored = await verifyUserPassword(
        internals,
        { id: { eq: user.id } },
        input.newPassword
      )
      if (!stored?.correct) throw new AuthApiError("invalidCode")
      const [claimed] = await internals.db.delete({
        table: "verifications",
        where: { id: { eq: flow.id }, identityVerified: { eq: true } }
      })
      if (!claimed) throw new AuthApiError("invalidCode")
    } else {
      await checkRateLimit(internals, "passwords", `password:${user.id}`)
      const replaced = await selectUserPassword(internals, user.id)
      const password = await hashUserPassword(
        internals,
        await verifyNewUserPassword(internals, input.newPassword)
      )

      const [claimed] = await internals.db.delete({
        table: "verifications",
        where: {
          id: { eq: flow.id },
          identityVerified: { eq: true },
          emailCodeHash: { eq: emailCodeHash }
        }
      })
      if (!claimed) throw new AuthApiError("conflict")
      const restore = async (error: unknown): Promise<[]> => {
        // Another write may have ended this reset
        const current = await selectUserPassword(internals, user.id).catch(
          (reread: unknown) => {
            internals.log.error("password reset restore failed", {
              errorName: errorName(reread)
            })
            throw error
          }
        )
        // Committed, though its reply was lost
        if (current?.passwordHash === password.passwordHash) return []
        if (current?.passwordHash === replaced?.passwordHash) await reopen(flow)
        throw error
      }
      // Refuses an account deleted meanwhile
      const [updated] = await internals.db
        .update({
          table: "users",
          where: { id: { eq: user.id } },
          values: { updatedAt: new Date() }
        })
        .catch(restore)
      if (!updated) throw new AuthApiError("conflict")
      account = updated
      const owned = { userId: { eq: user.id } }
      const [older] = await setUserPassword(
        internals,
        updated.id,
        password,
        replaced,
        (write) => [
          // Before the write, so a crash keeps none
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
      ).catch(restore)
      await notifyPasswordUpdated(internals, updated, headers)
      // The reset stands even if these fail
      const settled = await Promise.allSettled([
        older
          ? deleteSessionFlows(internals, older)
          : // A lost reply hides which sessions ended
            (async () => {
              const read = new Set<string>()
              const checked = new Set<string>()
              let after: Date | undefined
              let past = false
              while (true) {
                const flows = await internals.db.select({
                  table: "verifications",
                  where: after
                    ? {
                        ...owned,
                        // Rereads the last millisecond for ties
                        createdAt: {
                          gt: past ? after : new Date(after.getTime() - 1)
                        }
                      }
                    : owned,
                  limit: 100,
                  orderBy: { createdAt: "asc" }
                })
                const fresh = flows.filter(({ id }) => !read.has(id))
                if (!fresh.length) {
                  if (past || flows.length < 100) return
                  // A full tied page skips its millisecond
                  past = true
                  continue
                }
                past = false
                const ended = await Promise.all(
                  fresh.map(async ({ id, sessionId }) => {
                    read.add(id)
                    if (!sessionId || checked.has(sessionId)) return []
                    checked.add(sessionId)
                    const [live] = await internals.db.select({
                      table: "sessions",
                      where: { id: { eq: sessionId } },
                      limit: 1,
                      orderBy: { createdAt: "desc" }
                    })
                    return live ? [] : [{ id: sessionId }]
                  })
                )
                await deleteSessionFlows(internals, ended.flat())
                if (flows.length < 100) return
                after = flows.at(-1)?.createdAt
              }
            })(),
        deleteSessions(internals, owned)
      ])
      for (const result of settled) {
        if (result.status === "rejected") {
          internals.log.error("password reset cleanup failed", {
            errorName: errorName(result.reason)
          })
        }
      }
    }

    const issued = await issueSession(internals, {
      user: account,
      headers,
      amr: ["otp"],
      caller: active
    }).catch(async (error: unknown) => {
      await reopen({ ...flow, emailCodeHash: null, emailCodeSalt: null })
      throw error
    })
    internals.log.info("passwordResetCompleted", {
      passwordResetSessionId: flow.id,
      userId: account.id,
      emailAddress: account.emailAddress,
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
      headers: clearFlowTokens(
        internals,
        ["passwordResetSessionToken"],
        issued.headers
      )
    }
  }
})
