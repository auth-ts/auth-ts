import type { AuthUser } from "../../core/auth-database"
import { AuthApiError } from "../../http/auth-api-error"
import type { EndpointResult } from "../../http/define-endpoint"
import { defineEndpoint } from "../../http/define-endpoint"
import { readBody } from "../../http/read-body"
import { validateAdditionalFields } from "../../http/validate-additional-fields"
import { selectOne } from "../../lib/select-one"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import { convertGuest, mergeGuestInto } from "../../session/convert-guest"
import { issueSession } from "../../session/issue-session"
import { notifySignedIn } from "../../session/notify-signed-in"
import { resolveCallerSession } from "../../session/resolve-session"
import { findOrCreateUser } from "../../user/find-or-create-user"
import { requireCode, verifyCode } from "../../verification-code/code"
import {
  clearFlowTokens,
  FLOW_TOKEN_SCHEMA,
  flowName,
  readFlowToken,
  SIGN_IN_ACTIONS,
  validateFlowToken
} from "../../verification-code/flow"
import type { CodeIdentifier } from "../../verification-code/resolve-code-identifier"

/** Body of `POST /sign-in/code`. */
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

/** What `POST /sign-in/code` answers. */
export type SignInWithCodeResult =
  | PasswordRequiredResult
  | {
      user: AuthUser
      token: string
      sessionToken?: string
      multiUser?: boolean
    }

/** OpenAPI metadata for `POST /sign-in/code`. */
export const signInWithCodeDocs: EndpointDocs<SignInWithCodeInput> = {
  description:
    "Signs in, creating the account when the address is new. With `password` on, a new email address is verified instead, and /sign-in/set-password creates the account. A rejected body does not use up the code.",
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
        "`incorrectCode` for a wrong code; `invalidCode` when the attempt is missing, expired, cancelled or already used.",
      schema: "AuthError"
    },
    409: {
      description:
        "`emailTaken` or `phoneNumberTaken`: an account was created for the address after this attempt started. Start again. `emailAddressAlreadyVerified`: set the password. `conflict`: another request finished or cancelled this sign-in at the same moment, or the account is gone.",
      schema: "AuthError"
    },
    429: "RateLimited"
  }
}

const EVENTS = {
  emailAddress: {
    signupVerified: "signupEmailAddressVerified",
    signupFailed: "signupEmailAddressVerificationFailed",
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
  method: "POST",
  path: "/sign-in/code",
  parse: async ({ request }): Promise<SignInWithCodeInput> => {
    const body = await readBody<SignInWithCodeInput>(request, [
      "code",
      "signInSessionToken",
      "additionalFields"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (
    internals,
    input: SignInWithCodeInput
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
        SIGN_IN_ACTIONS
      ),
      resolveCallerSession(internals, input)
    ])
    const kind: CodeIdentifier["kind"] = flow.emailCodeHash
      ? "emailAddress"
      : "phoneNumber"
    const address = flow[kind]
    const guessKey = flow.userId ?? address
    if (!guessKey) throw new AuthApiError("invalidCode")
    const name = flowName(flow.verifyingAction)
    const tags = {
      [`${name}SessionId`]: flow.id,
      ...(flow.userId ? { userId: flow.userId } : { [kind]: address })
    }
    if (flow.emailAddressVerified) {
      throw new AuthApiError("emailAddressAlreadyVerified")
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

    if (
      internals.config.password.enabled &&
      !flow.userId &&
      kind === "emailAddress"
    ) {
      const [verified] = await internals.db.update({
        table: "verifications",
        where: {
          id: { eq: flow.id },
          emailAddressVerified: { eq: false },
          ...checkedCode
        },
        values: { emailAddressVerified: true }
      })
      if (!verified) throw new AuthApiError("invalidCode")
      internals.log.info(EVENTS[kind].signupVerified, tags)

      return { data: { passwordRequired: true } }
    }

    const [claimed] = await internals.db.delete({
      table: "verifications",
      where: { id: { eq: flow.id } }
    })
    if (!claimed) {
      throw new AuthApiError(flow.userId ? "conflict" : "invalidCode")
    }
    if (!flow.userId) internals.log.info(EVENTS[kind].signupVerified, tags)

    const guest = active?.user.type === "guest" ? active.user : null
    let user: AuthUser
    if (flow.userId) {
      const existing = await selectOne(internals, "users", {
        id: { eq: flow.userId }
      })
      if (!existing) throw new AuthApiError("conflict")
      if (guest) await mergeGuestInto(internals, guest, existing)
      user = existing
    } else {
      const taken = kind === "emailAddress" ? "emailTaken" : "phoneNumberTaken"
      if (!address) throw new AuthApiError("invalidCode")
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
      amr: [kind === "emailAddress" ? "otp" : "sms"],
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
      headers: clearFlowTokens(
        internals,
        ["signInSessionToken"],
        issued.headers
      )
    }
  }
})
