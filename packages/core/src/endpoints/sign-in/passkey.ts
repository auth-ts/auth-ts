import type { AuthInternals } from "../../core/auth-internals"
import { AuthApiError } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readValues } from "../../http/read-body"
import { selectOne } from "../../lib/select-one"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import type { WebauthnAssertionInput } from "../../passkey/webauthn"
import {
  generateWebauthnChallenge,
  selectPasskeyByWebauthnCredentialId,
  verifyPasskeyAssertion,
  WEBAUTHN_ASSERTION_FIELDS,
  WEBAUTHN_ASSERTION_SCHEMA
} from "../../passkey/webauthn"
import { issueSession } from "../../session/issue-session"
import { notifySignedIn } from "../../session/notify-signed-in"
import { resolveCallerSession } from "../../session/resolve-session"
import { flowExpired, insertFlow } from "../../verification-code/flow"

/** What `start_passkey_signin` returns. */
export interface PasskeySignInAttempt {
  /** Send it back with the assertion. */
  passkeySigninAttemptId: string
  /** Base64url. The challenge the passkey signs. */
  webauthnChallenge: string
}

/** Body of `cancel_passkey_signin`. */
export interface CancelPasskeySignInInput {
  passkeySigninAttemptId: string
  headers?: Headers
}

/** Body of `verify_passkey_signin_webauthn_signature`. */
export interface SignInWithPasskeyInput extends WebauthnAssertionInput {
  passkeySigninAttemptId: string
}

const attemptId = {
  type: "string",
  description: "From `start_passkey_signin`."
} as const

const attemptNotFound = {
  description:
    "`passkey_signin_attempt_not_found`: the attempt is missing, an hour old, cancelled or already used.",
  schema: "AuthError"
} as const

async function passkeySigninAttempt(internals: AuthInternals, id: unknown) {
  const attempt =
    typeof id === "string"
      ? await selectOne(internals, "verifications", {
          id: { eq: id },
          verifyingAction: { eq: "passkey_signin_attempt" }
        })
      : null
  if (!attempt || flowExpired(attempt)) {
    throw new AuthApiError("passkey_signin_attempt_not_found")
  }

  return attempt
}

/** OpenAPI metadata for `start_passkey_signin`. */
export const startPasskeySignInDocs: EndpointDocs<{ headers?: Headers }> = {
  description:
    "Creates an attempt and its challenge, good for an hour. Pass the challenge to `navigator.credentials.get` with no `allowCredentials`, then send the result to `verify_passkey_signin_webauthn_signature`.",
  tag: "Sign in",
  auth: "none",
  responses: {
    200: {
      description: "Started.",
      schema: {
        type: "object",
        properties: {
          passkeySigninAttemptId: attemptId,
          webauthnChallenge: {
            type: "string",
            description: "Base64url. 32 random bytes."
          }
        },
        required: ["passkeySigninAttemptId", "webauthnChallenge"]
      }
    },
    429: "RateLimited"
  }
}

/** Start a passkey sign in. */
export const startPasskeySignIn = defineEndpoint({
  action: "start_passkey_signin",
  run: async (internals) => {
    const webauthnChallenge = generateWebauthnChallenge()
    const attempt = await insertFlow(internals, {
      verifyingAction: "passkey_signin_attempt",
      secretHash: null,
      challenge: webauthnChallenge
    })
    internals.log.info("passkeySigninStarted", {
      passkeySigninAttemptId: attempt.id
    })

    const data: PasskeySignInAttempt = {
      passkeySigninAttemptId: attempt.id,
      webauthnChallenge
    }
    return { data }
  }
})

/** OpenAPI metadata for `cancel_passkey_signin`. */
export const cancelPasskeySignInDocs: EndpointDocs<CancelPasskeySignInInput> = {
  description: "Deletes the attempt, so its challenge stops working.",
  tag: "Sign in",
  auth: "none",
  body: {
    type: "object",
    properties: { passkeySigninAttemptId: attemptId },
    required: ["passkeySigninAttemptId"]
  },
  responses: {
    200: { description: "Cancelled." },
    404: attemptNotFound,
    409: "Conflict"
  }
}

/** Cancel a passkey sign in. */
export const cancelPasskeySignIn = defineEndpoint({
  action: "cancel_passkey_signin",
  parse: ({ request, values }): CancelPasskeySignInInput => {
    const body = readValues<CancelPasskeySignInInput>(values, [
      "passkeySigninAttemptId"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: CancelPasskeySignInInput) => {
    const attempt = await passkeySigninAttempt(
      internals,
      input.passkeySigninAttemptId
    )
    const [deleted] = await internals.db.delete({
      table: "verifications",
      where: { id: { eq: attempt.id } }
    })
    if (!deleted) throw new AuthApiError("conflict")

    return { data: undefined }
  }
})

/** OpenAPI metadata for `verify_passkey_signin_webauthn_signature`. */
export const signInWithPasskeyDocs: EndpointDocs<SignInWithPasskeyInput> = {
  description:
    "Signs in the user the passkey belongs to. The assertion must be user-verified, for this origin, and over the attempt's challenge. An attempt signs in once.",
  tag: "Sign in",
  auth: "none",
  body: {
    type: "object",
    properties: {
      passkeySigninAttemptId: attemptId,
      ...WEBAUTHN_ASSERTION_SCHEMA
    },
    required: ["passkeySigninAttemptId", ...WEBAUTHN_ASSERTION_FIELDS]
  },
  responses: {
    200: {
      description: "Signed in.",
      setsCookie: "refresh",
      schema: "SignInResult"
    },
    400: {
      description:
        "`invalid_webauthn_authenticator_data` when the authenticator data is malformed, or the RP ID, origin, challenge, user presence or user verification do not check out; `invalid_webauthn_client_data_json` when the client data does not parse; `invalid_field` for a value that is not base64url.",
      schema: "AuthError"
    },
    401: {
      description:
        "`invalid_webauthn_signature`: the signature does not verify.",
      schema: "AuthError"
    },
    404: {
      description:
        "`passkey_signin_attempt_not_found` when the attempt is missing, an hour old, cancelled or already used; `passkey_not_found` when no passkey has that credential id.",
      schema: "AuthError"
    },
    409: {
      description:
        "`conflict`: another request used the attempt first. Start again.",
      schema: "AuthError"
    },
    429: "RateLimited"
  }
}

/** Sign in with a passkey. */
export const signInWithPasskey = defineEndpoint({
  action: "verify_passkey_signin_webauthn_signature",
  parse: ({ request, values }): SignInWithPasskeyInput => {
    const body = readValues<SignInWithPasskeyInput>(values, [
      "passkeySigninAttemptId",
      ...WEBAUTHN_ASSERTION_FIELDS
    ])

    return { ...body, headers: request.headers, requestURL: request.url }
  },
  run: async (internals, input: SignInWithPasskeyInput) => {
    const headers = input.headers ?? new Headers()
    const [attempt, active] = await Promise.all([
      passkeySigninAttempt(internals, input.passkeySigninAttemptId),
      resolveCallerSession(internals, input)
    ])
    const passkey = await selectPasskeyByWebauthnCredentialId(
      internals,
      input.webauthnCredentialId
    )
    const tags = {
      passkeySigninAttemptId: attempt.id,
      passkeyId: passkey.id,
      userId: passkey.userId
    }
    if (
      !(await verifyPasskeyAssertion(
        internals,
        input,
        passkey,
        attempt.challenge
      ))
    ) {
      internals.log.info("passkeySigninSignatureVerificationFailed", tags)
      throw new AuthApiError("invalid_webauthn_signature")
    }

    const [claimed] = await internals.db.delete({
      table: "verifications",
      where: { id: { eq: attempt.id } }
    })
    const user = await selectOne(internals, "users", {
      id: { eq: passkey.userId }
    })
    if (!claimed || !user) throw new AuthApiError("conflict")

    const issued = await issueSession(internals, {
      user,
      headers,
      amr: ["pop"],
      caller: active
    })
    internals.log.info("passkeySigninCompleted", {
      ...tags,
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
