import type { AuthUser } from "../../core/auth-database"
import { AuthApiError } from "../../http/auth-api-error"
import type { EndpointResult } from "../../http/define-endpoint"
import { defineEndpoint } from "../../http/define-endpoint"
import { readValues } from "../../http/read-body"
import { validateAdditionalFields } from "../../http/validate-additional-fields"
import { selectOne } from "../../lib/select-one"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import { convertGuest } from "../../session/convert-guest"
import { issueSession } from "../../session/issue-session"
import { notifySignedIn } from "../../session/notify-signed-in"
import { resolveCallerSession } from "../../session/resolve-session"
import { findOrCreateUser } from "../../user/find-or-create-user"
import { requireCode, verifyCode } from "../../verification-code/code"
import {
  FLOW_TOKEN_SCHEMA,
  flowName,
  invalidSessionToken,
  readFlowToken,
  signInActions,
  validateFlowToken
} from "../../verification-code/flow"
import type { CodeIdentifier } from "../../verification-code/resolve-code-identifier"

/** Body of `verify_email_code_signin_email_code`. */
export interface SignInWithCodeInput {
  code: string
  signInSessionToken?: string
  /** Applied only when this creates the account. */
  additionalFields?: Record<string, unknown>
  headers?: Headers
}

/** Told to set the sign-up's password. */
export interface PasswordRequiredResult {
  passwordRequired: true
}

/** What `verify_email_code_signin_email_code` answers. */
export type SignInWithCodeResult =
  | PasswordRequiredResult
  | {
      user: AuthUser
      token: string
      sessionToken?: string
      multiUser?: boolean
    }

/** OpenAPI metadata for `verify_email_code_signin_email_code`. */
export const signInWithCodeDocs: EndpointDocs<SignInWithCodeInput> = {
  description:
    "Signs in, creating the account when the address is new. With `password` on, a new email address is verified instead, and `set_signup_password` creates the account. A rejected body does not use up the code.",
  tag: "Sign in",
  auth: "none",
  additionalFields: "nested",
  body: {
    type: "object",
    properties: {
      code: { type: "string", description: "Spaces and hyphens are ignored." },
      signInSessionToken: FLOW_TOKEN_SCHEMA
    },
    required: ["code"]
  },
  responses: {
    200: {
      description:
        "Signed in, or `passwordRequired` when the new account needs its password set.",
      setsCookie: "refresh",
      schema: {
        oneOf: [
          "SignInResult",
          {
            type: "object",
            properties: { passwordRequired: { type: "boolean" } },
            required: ["passwordRequired"]
          }
        ]
      }
    },
    400: "InvalidField",
    401: {
      description:
        "`incorrect_email_code` or `incorrect_phone_code` for a wrong code; `invalid_email_code_signin_session_token` or `invalid_phone_code_signin_session_token` when the attempt is missing, expired, cancelled or already used, or `invalid_signup_session_token` when the sign-up is.",
      schema: "AuthError"
    },
    409: {
      description:
        "`email_address_already_used` or `phone_number_taken`: an account was created for the address after this attempt started. Start again. `email_address_already_verified`: set the password. `conflict`: another request finished or cancelled this sign-in at the same moment, or the account is gone.",
      schema: "AuthError"
    },
    429: "RateLimited"
  }
}

const EVENTS = {
  email: {
    signupVerified: "signupEmailVerified",
    signupFailed: "signupEmailVerificationFailed",
    signInFailed: "emailCodeSigninEmailCodeVerificationFailed"
  },
  phoneNumber: {
    signupVerified: "signupPhoneNumberVerified",
    signupFailed: "signupPhoneNumberVerificationFailed",
    signInFailed: "phoneCodeSigninPhoneCodeVerificationFailed"
  }
} as const

/** Sign in with a code. */
export const signInWithCode = defineEndpoint({
  action: [
    "verify_email_code_signin_email_code",
    "verify_phone_code_signin_phone_code"
  ],
  parse: ({ request, values }): SignInWithCodeInput => {
    const body = readValues<SignInWithCodeInput>(values, [
      "code",
      "signInSessionToken",
      "additionalFields"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (
    internals,
    input: SignInWithCodeInput,
    action
  ): Promise<EndpointResult<SignInWithCodeResult>> => {
    const headers = input.headers ?? new Headers()
    const code = requireCode(input.code)
    const additionalFields = validateAdditionalFields(
      internals.config.user.additionalFields,
      input.additionalFields
    )

    const [flow, active] = await Promise.all([
      validateFlowToken(
        internals,
        readFlowToken(internals, input, "signInSessionToken"),
        signInActions(action)
      ),
      resolveCallerSession(internals, input)
    ])
    const kind: CodeIdentifier["kind"] = flow.email ? "email" : "phoneNumber"
    const address = flow[kind]
    const guessKey = flow.userId ?? address
    if (!guessKey) throw invalidSessionToken(flow)
    const name = flowName(flow.verifyingAction)
    const tags = {
      [`${name}SessionId`]: flow.id,
      ...(flow.userId ? { userId: flow.userId } : { [kind]: address })
    }
    if (flow.identityVerified) {
      throw new AuthApiError("email_address_already_verified")
    }
    const checkedCode = await verifyCode(
      internals,
      flow,
      code,
      `guess:${guessKey}`,
      EVENTS[kind][flow.userId ? "signInFailed" : "signupFailed"],
      tags,
      flow.userId ? "guesses" : "addressGuesses"
    )

    if (internals.config.password.enabled && !flow.userId && kind === "email") {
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
      internals.log.info(EVENTS[kind].signupVerified, tags)

      return { data: { passwordRequired: true } }
    }

    const [claimed] = await internals.db.delete({
      table: "verifications",
      where: { id: { eq: flow.id } }
    })
    if (!claimed) {
      throw flow.userId
        ? new AuthApiError("conflict")
        : invalidSessionToken(flow)
    }
    if (!flow.userId) internals.log.info(EVENTS[kind].signupVerified, tags)

    const guest = active?.user.type === "guest" ? active.user : null
    let user: AuthUser
    if (flow.userId) {
      const existing = await selectOne(internals, "users", {
        id: { eq: flow.userId }
      })
      if (!existing) throw new AuthApiError("conflict")
      user = existing
    } else {
      const taken =
        kind === "email" ? "email_address_already_used" : "phone_number_taken"
      if (!address) throw invalidSessionToken(flow)
      if (await selectOne(internals, "users", { [kind]: { eq: address } })) {
        throw new AuthApiError(taken)
      }
      const identity = {
        identifier: { kind, value: address },
        additionalFields
      }
      const signedUp = guest
        ? await convertGuest(internals, guest, identity)
        : await findOrCreateUser(internals, identity)
      if (!signedUp.created) throw new AuthApiError(taken)
      user = signedUp.user
    }

    const issued = await issueSession(internals, {
      user,
      headers,
      amr: [kind === "email" ? "otp" : "sms"],
      caller: active
    })
    internals.log.info(
      flow.userId
        ? `${name}Completed`
        : "signupCompletedWithoutPasskeyRegistration",
      {
        ...tags,
        [kind]: user[kind],
        userId: user.id,
        authSessionId: issued.session.id
      }
    )
    if (flow.userId) await notifySignedIn(internals, { ...issued, headers })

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
