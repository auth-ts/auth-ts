import type { AuthUser } from "../../core/auth-database"
import { AuthApiError } from "../../http/auth-api-error"
import { checkRateLimit } from "../../http/check-rate-limit"
import { defineEndpoint } from "../../http/define-endpoint"
import { readBody } from "../../http/read-body"
import { validateAdditionalFields } from "../../http/validate-additional-fields"
import { insertedRow, stampRow } from "../../lib/insert-row"
import { errorName } from "../../lib/logger"
import { stampAfter } from "../../lib/row-stamp"
import { selectOne } from "../../lib/select-one"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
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
import { findOrCreateUser, undoUser } from "../../user/find-or-create-user"
import {
  clearFlowTokens,
  FLOW_TOKEN_SCHEMA,
  readFlowToken,
  validateFlowToken
} from "../../verification-code/flow"
import { resolveCodeIdentifier } from "../../verification-code/resolve-code-identifier"

/** Body of `POST /sign-in/password`. */
export interface SignInWithPasswordInput {
  emailAddress: string
  password: string
  headers?: Headers
}

/** Body of `POST /sign-in/set-password`. */
export interface SetSignupPasswordInput {
  password: string
  signInSessionToken?: string
  /** Applied to the new account. */
  additionalFields?: Record<string, unknown>
  headers?: Headers
}

/** OpenAPI metadata for `POST /sign-in/password`. */
export const signInWithPasswordDocs: EndpointDocs<SignInWithPasswordInput> = {
  description:
    "Says whether the address or the password was wrong. Attempts are limited per account.",
  tag: "Sign in",
  auth: "none",
  body: {
    type: "object",
    properties: {
      emailAddress: { type: "string", format: "email" },
      password: { type: "string" }
    },
    required: ["emailAddress", "password"]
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
        "`incorrectPassword`: a wrong password, an account with none, or a password replaced during the sign-in.",
      schema: "AuthError"
    },
    404: {
      description: "`userNotFound`: no account has that address.",
      schema: "AuthError"
    },
    429: "RateLimited"
  }
}

/** Sign in with a password. */
export const signInWithPassword = defineEndpoint({
  method: "POST",
  path: "/sign-in/password",
  requires: "password",
  parse: async ({ request }): Promise<SignInWithPasswordInput> => {
    const body = await readBody<SignInWithPasswordInput>(request, [
      "emailAddress",
      "password"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: SignInWithPasswordInput) => {
    const headers = input.headers ?? new Headers()
    const { value } = resolveCodeIdentifier(internals, {
      emailAddress: input.emailAddress
    })
    const [checked, active] = await Promise.all([
      verifyUserPassword(
        internals,
        { emailAddress: { eq: value } },
        input.password
      ),
      resolveCallerSession(internals, input)
    ])
    if (!checked) throw new AuthApiError("userNotFound")
    if (!checked.correct) {
      internals.log.info("signinPasswordVerificationFailed", {
        userId: checked.userId
      })
      throw new AuthApiError("incorrectPassword")
    }
    const user = await selectOne(internals, "users", {
      id: { eq: checked.userId }
    })
    if (!user) throw new AuthApiError("userNotFound")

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
              input.password
            )
          )?.correct
        ) {
          throw new AuthApiError("incorrectPassword")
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

/** OpenAPI metadata for `POST /sign-in/set-password`. */
export const setSignupPasswordDocs: EndpointDocs<SetSignupPasswordInput> = {
  description:
    "Creates the account for an address /sign-in/code verified, and signs in. A refused password leaves the sign-up open. Attempts are limited per address.",
  tag: "Sign in",
  auth: "none",
  additionalFields: "nested",
  body: {
    type: "object",
    properties: {
      password: NEW_PASSWORD_SCHEMA,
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
        "`invalidPassword` for a password outside the rules; `weakPassword` for one found in a breach; `invalidField` for a missing one.",
      schema: "AuthError"
    },
    401: {
      description:
        "`invalidCode`: the sign-up is missing, expired, cancelled or already used.",
      schema: "AuthError"
    },
    403: {
      description: "`emailAddressNotVerified`: verify the code first.",
      schema: "AuthError"
    },
    409: {
      description:
        "`emailTaken`: an account was created for the address after this sign-up started; `conflict`: another request finished or cancelled this sign-up, took the address, or reset the new account's password, at the same moment.",
      schema: "AuthError"
    },
    429: "RateLimited"
  }
}

/** Set the sign-up's password. */
export const setSignupPassword = defineEndpoint({
  method: "POST",
  path: "/sign-in/set-password",
  requires: "password",
  parse: async ({ request }): Promise<SetSignupPasswordInput> => {
    const body = await readBody<SetSignupPasswordInput>(request, [
      "password",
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
    const [flow, active] = await Promise.all([
      validateFlowToken(
        internals,
        readFlowToken(internals, input, "signInSessionToken"),
        ["signup"]
      ),
      resolveCallerSession(internals, input)
    ])
    const { emailAddress } = flow
    if (!flow.emailAddressVerified || !emailAddress) {
      throw new AuthApiError("emailAddressNotVerified")
    }
    await checkRateLimit(internals, "passwords", `password:${emailAddress}`)
    const checked = await verifyNewUserPassword(internals, input.password)
    if (
      await selectOne(internals, "users", {
        emailAddress: { eq: emailAddress }
      })
    ) {
      throw new AuthApiError("emailTaken")
    }
    const password = await hashUserPassword(internals, checked)

    const [claimed] = await internals.db.delete({
      table: "verifications",
      where: { id: { eq: flow.id }, emailAddressVerified: { eq: true } }
    })
    if (!claimed) throw new AuthApiError("conflict")
    const identity = {
      identifier: { kind: "emailAddress" as const, value: emailAddress },
      additionalFields
    }
    const guest = active?.user.type === "guest" ? active.user : undefined
    let leftover: Awaited<ReturnType<typeof selectUserPassword>>
    const restore = async (
      userId: string,
      error: unknown,
      undo?: () => Promise<unknown>
    ) => {
      const stored = await selectUserPassword(internals, userId).catch(
        (reread: unknown) => {
          internals.log.error("password sign-up restore failed", {
            errorName: errorName(reread)
          })
          throw error
        }
      )
      // Committed, though its reply was lost
      if (stored?.passwordHash === password.passwordHash) return stored
      // An interrupted earlier sign-up may have left it
      if (stored?.passwordHash && !leftover && userId === guest?.id) {
        leftover = stored
        return undefined
      }
      if (stored) throw new AuthApiError("conflict")
      await undo?.().catch((undone: unknown) => {
        internals.log.error("password sign-up restore failed", {
          errorName: errorName(undone)
        })
      })
      throw error
    }
    const link: UserLink = {
      claim: async (userId) => {
        if (userId !== guest?.id) throw new AuthApiError("conflict")
        return insertUserPassword(internals, userId, password).catch(
          (error: unknown) => restore(userId, error)
        )
      },
      create: async (values) => {
        const row = await stampRow(internals, "users", values)
        const { id } = row
        if (internals.db.transaction && id !== undefined) {
          try {
            const [user] = await setUserPassword(
              internals,
              id,
              password,
              undefined,
              (write) => [{ insert: { table: "users", values: row } }, write]
            )
            return user
          } catch (error) {
            await restore(id, error)
            const user = await selectOne(internals, "users", { id: { eq: id } })
            if (!user) throw error
            return user
          }
        }

        let user: AuthUser
        try {
          user = insertedRow(
            "users",
            await internals.db.insert({ table: "users", values: row })
          )
        } catch (error) {
          // Only a generated id proves ownership
          const found =
            id === undefined
              ? null
              : await selectOne(internals, "users", { id: { eq: id } })
          if (!found) throw error
          user = found
        }
        await insertUserPassword(internals, user.id, password).catch(
          (error: unknown) =>
            restore(user.id, error, () => undoUser(internals, user))
        )
        return user
      }
    }
    const signedUp = guest
      ? await convertGuest(internals, guest, identity, link)
      : await findOrCreateUser(internals, identity, link)
    if (!signedUp.created) throw new AuthApiError("conflict")
    if (leftover?.passwordHash && leftover.userId === signedUp.user.id) {
      const { id, userId, passwordHash, updatedAt } = leftover
      try {
        const [replaced] = await internals.db.update({
          table: "identities",
          where: { id: { eq: id }, passwordHash: { eq: passwordHash } },
          values: { ...password, updatedAt: stampAfter(updatedAt) }
        })
        if (!replaced) throw new AuthApiError("conflict")
      } catch (error) {
        await restore(userId, error)
      }
    }

    const issued = await issueSession(internals, {
      user: signedUp.user,
      headers,
      amr: ["otp"],
      caller: active,
      confirm: async () => {
        const current = await selectUserPassword(internals, signedUp.user.id)
        if (current?.passwordHash !== password.passwordHash) {
          throw new AuthApiError("conflict")
        }
      }
    })
    internals.log.info("signupCompleted", {
      signupSessionId: flow.id,
      emailAddress,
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
      headers: clearFlowTokens(
        internals,
        ["signInSessionToken"],
        issued.headers
      )
    }
  }
})
