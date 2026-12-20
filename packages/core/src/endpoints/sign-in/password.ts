import { AuthApiError } from "../../http/auth-api-error"
import { checkRateLimit } from "../../http/check-rate-limit"
import { defineEndpoint } from "../../http/define-endpoint"
import { readValues } from "../../http/read-body"
import { validateAdditionalFields } from "../../http/validate-additional-fields"
import { insertedRow, stampRow } from "../../lib/insert-row"
import {
  normalizeUsername,
  USERNAME_SCHEMA
} from "../../lib/normalize-identifiers"
import { selectOne } from "../../lib/select-one"
import type { AnyEndpointDocs, EndpointDocs } from "../../openapi/endpoint-docs"
import {
  hashUserPassword,
  insertUserPassword,
  NEW_PASSWORD_SCHEMA,
  selectUserPassword,
  setUserPassword,
  verifyNewUserPassword,
  verifyUserPassword
} from "../../password/password"
import { convertGuest } from "../../session/convert-guest"
import { issueSession } from "../../session/issue-session"
import { notifySignedIn } from "../../session/notify-signed-in"
import { resolveCallerSession } from "../../session/resolve-session"
import type { UserLink } from "../../user/find-or-create-user"
import { findOrCreateUser } from "../../user/find-or-create-user"
import {
  FLOW_TOKEN_SCHEMA,
  readFlowToken,
  validateFlowToken
} from "../../verification-code/flow"
import { resolveCodeIdentifier } from "../../verification-code/resolve-code-identifier"

/** Body of `sign_in`: an email address or a username, not both. */
export type SignInWithPasswordInput = (
  | { email: string; username?: never }
  | { username: string; email?: never }
) & {
  password: string
  headers?: Headers
}

/** Body of `set_signup_password`. */
export interface SetSignupPasswordInput {
  password: string
  /** As typed; stored lowercase beside it. */
  username?: string
  signInSessionToken?: string
  /** Applied to the new account. */
  additionalFields?: Record<string, unknown>
  headers?: Headers
}

/** OpenAPI metadata for `sign_in`. */
export const signInWithPasswordDocs: AnyEndpointDocs = {
  description:
    "Send either an email address or a username, not both. Says whether the account or the password was wrong. Attempts are limited per account.",
  tag: "Sign in",
  auth: "none",
  body: {
    type: "object",
    properties: {
      email: { type: "string", format: "email" },
      username: USERNAME_SCHEMA,
      password: { type: "string" }
    },
    required: ["password"],
    oneOf: [{ required: ["email"] }, { required: ["username"] }]
  },
  responses: {
    200: {
      description: "Signed in.",
      setsCookie: "refresh",
      schema: "SignInResult"
    },
    400: "InvalidField",
    401: {
      description:
        "`incorrect_password`: a wrong password, an account with none, or a password replaced during the sign-in.",
      schema: "AuthError"
    },
    404: {
      description: "`user_not_found`: no account has that address or username.",
      schema: "AuthError"
    },
    429: "RateLimited"
  }
}

/** Sign in with a password. */
export const signInWithPassword = defineEndpoint({
  action: "sign_in",
  requires: "password",
  parse: ({ request, values }): SignInWithPasswordInput => {
    const body = readValues<SignInWithPasswordInput>(values, [
      "email",
      "username",
      "password"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: SignInWithPasswordInput) => {
    const headers = input.headers ?? new Headers()
    if ((input.email === undefined) === (input.username === undefined)) {
      throw new AuthApiError("invalid_field")
    }
    const where =
      input.username === undefined
        ? {
            email: {
              eq: resolveCodeIdentifier(internals, { email: input.email }).value
            }
          }
        : { username: { eq: normalizeUsername(input.username).username } }
    const [checked, active] = await Promise.all([
      verifyUserPassword(internals, where, input.password),
      resolveCallerSession(internals, input)
    ])
    if (!checked) throw new AuthApiError("user_not_found")
    if (!checked.correct) {
      internals.log.info("signinPasswordVerificationFailed", {
        userId: checked.userId
      })
      throw new AuthApiError("incorrect_password")
    }
    const user = await selectOne(internals, "users", {
      id: { eq: checked.userId }
    })
    if (!user) throw new AuthApiError("user_not_found")

    const issued = await issueSession(internals, {
      user,
      headers,
      amr: ["pwd"],
      caller: active,
      // A password replaced meanwhile must still match
      confirm: async () => {
        const current = await selectUserPassword(internals, user.id)
        if (
          current?.passwordHash !== checked.passwordHash &&
          !(
            await verifyUserPassword(
              internals,
              { id: { eq: user.id } },
              input.password,
              { rateLimited: false }
            )
          )?.correct
        ) {
          throw new AuthApiError("incorrect_password")
        }
      }
    })
    internals.log.info("signedIn", {
      userId: user.id,
      authSessionId: issued.session.id
    })
    await notifySignedIn(internals, { ...issued, headers })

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

/** OpenAPI metadata for `set_signup_password`. */
export const setSignupPasswordDocs: EndpointDocs<SetSignupPasswordInput> = {
  description:
    "Creates the account for an address `verify_email_code_signin_email_code` verified, and signs in. A refused password leaves the sign-up open. Attempts are limited per address.",
  tag: "Sign in",
  auth: "none",
  additionalFields: "nested",
  body: {
    type: "object",
    properties: {
      password: NEW_PASSWORD_SCHEMA,
      username: USERNAME_SCHEMA,
      signInSessionToken: FLOW_TOKEN_SCHEMA
    },
    required: ["password"]
  },
  responses: {
    200: {
      description: "Signed in to the new account.",
      setsCookie: "refresh",
      schema: "SignInResult"
    },
    400: {
      description:
        "`invalid_password` for a password outside the rules; `weak_password` for one found in a breach; `invalid_username` for a username outside the rules; `invalid_field` for a missing password.",
      schema: "AuthError"
    },
    401: {
      description:
        "`invalid_signup_session_token`: the sign-up is missing, expired, cancelled or already used.",
      schema: "AuthError"
    },
    403: {
      description: "`email_address_not_verified`: verify the code first.",
      schema: "AuthError"
    },
    409: {
      description:
        "`email_address_already_used`: an account was created for the address after this sign-up started; `username_taken`: another account has the username, which leaves the sign-up open; `conflict`: another request finished or cancelled this sign-up, or took the address or username, at the same moment; the sign-up is spent.",
      schema: "AuthError"
    },
    429: "RateLimited"
  }
}

/** Set the sign-up's password. */
export const setSignupPassword = defineEndpoint({
  action: "set_signup_password",
  requires: "password",
  parse: ({ request, values }): SetSignupPasswordInput => {
    const body = readValues<SetSignupPasswordInput>(values, [
      "password",
      "username",
      "signInSessionToken",
      "additionalFields"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: SetSignupPasswordInput) => {
    const headers = input.headers ?? new Headers()
    const additionalFields = validateAdditionalFields(
      internals.config.user.additionalFields,
      input.additionalFields
    )
    const username =
      input.username === undefined
        ? undefined
        : normalizeUsername(input.username)
    const [flow, active] = await Promise.all([
      validateFlowToken(
        internals,
        readFlowToken(internals, input, "signInSessionToken"),
        ["signup"]
      ),
      resolveCallerSession(internals, input)
    ])
    const { email } = flow
    if (!flow.identityVerified || !email) {
      throw new AuthApiError("email_address_not_verified")
    }
    await checkRateLimit(internals, "passwords", `password:${email}`)
    const checked = await verifyNewUserPassword(internals, input.password)
    if (
      await selectOne(internals, "users", {
        email: { eq: email }
      })
    ) {
      throw new AuthApiError("email_address_already_used")
    }
    const usernameTaken = () =>
      username &&
      selectOne(internals, "users", {
        username: { eq: username.username }
      })
    if (await usernameTaken()) throw new AuthApiError("username_taken")
    const password = await hashUserPassword(internals, checked)

    const [claimed] = await internals.db.delete({
      table: "verifications",
      where: { id: { eq: flow.id }, identityVerified: { eq: true } }
    })
    if (!claimed) throw new AuthApiError("conflict")
    const identity = {
      identifier: { kind: "email" as const, value: email },
      additionalFields,
      username
    }
    const guest = active?.user.type === "guest" ? active.user : undefined
    const link: UserLink = {
      claim: async (userId) => {
        if (
          userId !== guest?.id ||
          !(await selectOne(internals, "users", {
            id: { eq: userId },
            type: { eq: "guest" }
          }))
        ) {
          throw new AuthApiError("conflict")
        }
        return insertUserPassword(internals, userId, password).catch(
          async (error: unknown) => {
            if (await selectUserPassword(internals, userId)) {
              throw new AuthApiError("conflict")
            }
            throw error
          }
        )
      },
      create: async (values) => {
        const row = await stampRow(internals, "users", values)
        if (internals.db.transaction && row.id !== undefined) {
          const [user] = await setUserPassword(
            internals,
            row.id,
            password,
            undefined,
            (write) => [{ insert: { table: "users", values: row } }, write]
          )
          return user
        }

        const user = insertedRow(
          "users",
          await internals.db.insert({ table: "users", values: row })
        )
        // Rolls back like a transaction would
        await insertUserPassword(internals, user.id, password).catch(
          async (error: unknown) => {
            await internals.db
              .delete({ table: "users", where: { id: { eq: user.id } } })
              .catch(() => {})
            throw error
          }
        )
        return user
      }
    }
    const signedUp = await (guest
      ? convertGuest(internals, guest, identity, link)
      : findOrCreateUser(internals, identity, link)
    ).catch(async (error: unknown) => {
      if (await usernameTaken()) throw new AuthApiError("conflict")
      throw error
    })
    if (!signedUp.created) throw new AuthApiError("conflict")

    const issued = await issueSession(internals, {
      user: signedUp.user,
      headers,
      amr: ["otp"],
      caller: active
    })
    internals.log.info("signupCompleted", {
      signupSessionId: flow.id,
      email,
      userId: issued.user.id,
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
