import type { AuthVerification } from "../../core/auth-database"
import type { AuthInternals } from "../../core/auth-internals"
import { AuthApiError, notFound } from "../../http/auth-api-error"
import { checkRateLimit } from "../../http/check-rate-limit"
import { defineEndpoint } from "../../http/define-endpoint"
import { readValues } from "../../http/read-body"
import { errorName } from "../../lib/logger"
import { stampAfter, unchangedSince } from "../../lib/row-stamp"
import { selectOne } from "../../lib/select-one"
import { encryptTokens } from "../../oauth/link-identity"
import { getProvider } from "../../oauth/providers/get-provider"
import type { ProviderIdentity } from "../../oauth/providers/oauth-provider"
import type { StartProviderFlowInput } from "../../oauth/start-provider-flow"
import { startProviderFlow } from "../../oauth/start-provider-flow"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import type { WebauthnAssertionInput } from "../../passkey/webauthn"
import {
  selectPasskeyByWebauthnCredentialId,
  verifyPasskeyAssertion,
  WEBAUTHN_ASSERTION_FIELDS,
  WEBAUTHN_ASSERTION_SCHEMA
} from "../../passkey/webauthn"
import { verifyUserPassword } from "../../password/password"
import type { Caller, CallerInput } from "../../session/authenticate"
import { authenticateUser } from "../../session/authenticate"
import type { VerifiedAction } from "../../shared/action-token-fields"
import { ACTION_TOKEN_FIELDS } from "../../shared/action-token-fields"
import { isBearerTransport } from "../../shared/session-transport"
import {
  generateCode,
  requireCode,
  sendCode,
  verifyCode
} from "../../verification-code/code"
import {
  FLOW_TOKEN_SCHEMA,
  flowExpired,
  flowName,
  invalidSessionToken,
  LOST_CLAIM,
  readFlowToken,
  validateFlowToken
} from "../../verification-code/flow"
import { deleteAction } from "../../verification-code/identity"
import { accountIdentifier } from "../../verification-code/resolve-code-identifier"

/** Body of every identity verification step. */
export interface IdentityVerificationInput extends CallerInput {
  identityVerificationSessionToken?: string
}

/** Body of `verify_identity_verification_email_code`. */
export interface VerifyIdentityInput extends IdentityVerificationInput {
  code: string
}

/** Body of `verify_identity_verification_passkey_webauthn_signature`. */
export interface VerifyIdentityWithPasskeyInput
  extends IdentityVerificationInput,
    WebauthnAssertionInput {}

/** Body of `verify_identity_verification_user_password`. */
export interface VerifyIdentityWithPasswordInput
  extends IdentityVerificationInput {
  password: string
}

/** Body of `start_identity_verification_provider_signin`. */
export interface VerifyIdentityWithProviderInput
  extends IdentityVerificationInput,
    StartProviderFlowInput {}

/** Which action an identity check belonged to. */
export interface IdentityVerificationResult {
  verifyingAction: VerifiedAction
}

const VERIFIED_ACTIONS = Object.keys(ACTION_TOKEN_FIELDS) as [
  VerifiedAction,
  ...VerifiedAction[]
]

const tokenBody = {
  type: "object",
  properties: { identityVerificationSessionToken: FLOW_TOKEN_SCHEMA }
} as const

const verifyingActionSchema = {
  type: "object",
  properties: {
    verifyingAction: { type: "string", enum: VERIFIED_ACTIONS }
  },
  required: ["verifyingAction"]
} as const

const NO_CODE = { codeHash: null, codeSalt: null }

const invalidToken = {
  description:
    "`invalid_identity_verification_session_token`: no live identity check; `invalid_auth_session_token` when not signed in.",
  schema: "AuthError"
} as const

const sessionMismatch = {
  description:
    "`session_mismatch`: the action was started from another session; `forbidden_origin` for an origin this server does not serve.",
  schema: "AuthError"
} as const

async function identityCheck(
  internals: AuthInternals,
  input: IdentityVerificationInput
) {
  const { caller, user } = await authenticateUser(internals, input)
  const flow = await validateFlowToken(
    internals,
    readFlowToken(internals, input, "identityVerificationSessionToken"),
    VERIFIED_ACTIONS,
    true
  )
  if (!flow.verifyingActionId)
    throw invalidSessionToken("identity_verification")
  if (flow.sessionId !== caller.sessionId) {
    throw new AuthApiError("session_mismatch")
  }

  const identifier = accountIdentifier(user)

  return {
    caller,
    identifier,
    flow,
    notIssued:
      identifier?.kind === "phoneNumber"
        ? ("phone_code_not_issued" as const)
        : ("email_code_not_issued" as const),
    actionId: flow.verifyingActionId,
    tags: {
      authSessionId: caller.sessionId,
      userId: caller.userId,
      identityVerificationSessionId: flow.id,
      [`${flowName(flow.verifyingAction)}SessionId`]: flow.verifyingActionId,
      ...(identifier ? { [identifier.kind]: identifier.value } : {})
    }
  }
}

async function completeIdentityVerification(
  internals: AuthInternals,
  flow: AuthVerification & { verifyingAction: VerifiedAction },
  checkedCode?: Awaited<ReturnType<typeof verifyCode>>
) {
  const [claimed] = await internals.db.delete({
    table: "verifications",
    where: { id: { eq: flow.id }, ...checkedCode }
  })
  if (!claimed?.verifyingActionId) throw new AuthApiError("conflict")
  const [verified] = await internals.db.update({
    table: "verifications",
    where: {
      id: { eq: claimed.verifyingActionId },
      verifyingAction: { eq: flow.verifyingAction },
      identityVerified: { eq: false }
    },
    values: { identityVerified: true, updatedAt: new Date() }
  })
  if (!verified) throw new AuthApiError("conflict")

  const data: IdentityVerificationResult = {
    verifyingAction: flow.verifyingAction
  }
  return { data }
}

/** OpenAPI metadata for `issue_identity_verification_email_code`. */
export const sendIdentityCodeDocs: EndpointDocs<IdentityVerificationInput> = {
  description:
    "Start the action first. The code goes to the address already on the account and replaces any earlier code for this identity check.",
  tag: "User",
  auth: "bearer",
  body: tokenBody,
  responses: {
    200: { description: "Accepted for delivery." },
    401: invalidToken,
    403: sessionMismatch,
    409: "GuestCannotReceiveCode",
    429: "RateLimited"
  }
}

/** Send an identity code. */
export const sendIdentityCode = defineEndpoint({
  action: [
    "issue_identity_verification_email_code",
    "issue_identity_verification_phone_code"
  ],
  parse: ({ request, values }): IdentityVerificationInput => {
    const body = readValues<IdentityVerificationInput>(values, [
      "identityVerificationSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: IdentityVerificationInput) => {
    const headers = input.headers ?? new Headers()
    const { caller, identifier, flow, tags } = await identityCheck(
      internals,
      input
    )
    if (!identifier) throw new AuthApiError("guest_cannot_receive_code")

    await checkRateLimit(
      internals,
      "identitySends",
      `identity:${caller.userId}`
    )
    const { code, stored } = await generateCode(internals, identifier)
    const [issued] = await internals.db.update({
      table: "verifications",
      where: { id: { eq: flow.id } },
      values: { ...stored, updatedAt: new Date() }
    })
    if (!issued) throw invalidSessionToken("identity_verification")
    const current = await selectOne(internals, "users", {
      id: { eq: caller.userId }
    })
    if (current?.[identifier.kind] !== identifier.value) {
      await internals.db.update({
        table: "verifications",
        where: { id: { eq: flow.id } },
        values: { ...NO_CODE, updatedAt: new Date() }
      })
      throw invalidSessionToken("identity_verification")
    }
    internals.log.info(
      identifier.kind === "email"
        ? "identityVerificationEmailCodeIssued"
        : "identityVerificationPhoneCodeIssued",
      tags
    )
    await sendCode(internals, identifier, code, "identity", headers)

    return { data: undefined }
  }
})

/** OpenAPI metadata for `revoke_identity_verification_email_code`. */
export const revokeIdentityCodeDocs: EndpointDocs<IdentityVerificationInput> = {
  description: "The identity check stays open for a new code.",
  tag: "User",
  auth: "bearer",
  body: tokenBody,
  responses: {
    200: { description: "The code no longer works." },
    401: invalidToken,
    403: sessionMismatch,
    409: {
      description:
        "`email_code_not_issued` or `phone_code_not_issued`: no code was sent. `conflict`: another request finished or cancelled the check at the same moment.",
      schema: "AuthError"
    }
  }
}

/** Revoke an identity code. */
export const revokeIdentityCode = defineEndpoint({
  action: [
    "revoke_identity_verification_email_code",
    "revoke_identity_verification_phone_code"
  ],
  parse: ({ request, values }): IdentityVerificationInput => {
    const body = readValues<IdentityVerificationInput>(values, [
      "identityVerificationSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: IdentityVerificationInput) => {
    const { flow, notIssued } = await identityCheck(internals, input)
    if (!flow.codeHash) throw new AuthApiError(notIssued)

    const [revoked] = await internals.db.update({
      table: "verifications",
      where: { id: { eq: flow.id } },
      values: { ...NO_CODE, updatedAt: new Date() }
    })
    if (!revoked) throw new AuthApiError("conflict")

    return { data: undefined }
  }
})

/** OpenAPI metadata for `verify_identity_verification_email_code`. */
export const verifyIdentityDocs: EndpointDocs<VerifyIdentityInput> = {
  description:
    "Marks the one action this identity check was started for as verified, and ends the check. It authorises nothing else.",
  tag: "User",
  auth: "bearer",
  body: {
    type: "object",
    properties: {
      code: { type: "string", description: "Spaces and hyphens are ignored." },
      identityVerificationSessionToken: FLOW_TOKEN_SCHEMA
    },
    required: ["code"]
  },
  responses: {
    200: {
      description: "Verified. Names the action to continue.",
      schema: verifyingActionSchema
    },
    400: "InvalidField",
    401: {
      description:
        "`incorrect_email_code` or `incorrect_phone_code` for a wrong code; `invalid_identity_verification_session_token` when the check is missing, expired or used; `invalid_auth_session_token` when not signed in.",
      schema: "AuthError"
    },
    403: sessionMismatch,
    409: {
      description:
        "`email_code_not_issued` or `phone_code_not_issued`: no code was sent. `conflict`: another request finished or cancelled the check at the same moment.",
      schema: "AuthError"
    },
    429: "RateLimited"
  }
}

/** Verify identity. */
export const verifyIdentity = defineEndpoint({
  action: [
    "verify_identity_verification_email_code",
    "verify_identity_verification_phone_code"
  ],
  parse: ({ request, values }): VerifyIdentityInput => {
    const body = readValues<VerifyIdentityInput>(values, [
      "code",
      "identityVerificationSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: VerifyIdentityInput) => {
    const { caller, flow, notIssued, tags } = await identityCheck(
      internals,
      input
    )
    if (!flow.codeHash) throw new AuthApiError(notIssued)
    const checkedCode = await verifyCode(
      internals,
      flow,
      requireCode(input.code),
      `guess:${caller.userId}`,
      flow.email
        ? "identityVerificationEmailCodeVerificationFailed"
        : "identityVerificationPhoneCodeVerificationFailed",
      tags
    )

    const completed = await completeIdentityVerification(
      internals,
      flow,
      checkedCode
    )
    internals.log.info(
      flow.email
        ? "identityVerificationEmailCodeVerificationCompleted"
        : "identityVerificationPhoneCodeVerificationCompleted",
      tags
    )

    return completed
  }
})

/** OpenAPI metadata for `verify_identity_verification_passkey_webauthn_signature`. */
export const verifyIdentityWithPasskeyDocs: EndpointDocs<VerifyIdentityWithPasskeyInput> =
  {
    description:
      "Verifies identity with one of the user's passkeys instead of a code. The passkey signs the `passkeyVerificationChallenge` the action's start returned. Marks that one action as verified, and ends the check.",
    tag: "User",
    auth: "bearer",
    body: {
      type: "object",
      properties: {
        ...WEBAUTHN_ASSERTION_SCHEMA,
        identityVerificationSessionToken: FLOW_TOKEN_SCHEMA
      },
      required: WEBAUTHN_ASSERTION_FIELDS
    },
    responses: {
      200: {
        description: "Verified. Names the action to continue.",
        schema: verifyingActionSchema
      },
      400: {
        description:
          "`invalid_webauthn_authenticator_data` when the authenticator data is malformed, or the RP ID, origin, challenge, user presence or user verification do not check out; `invalid_webauthn_client_data_json` when the client data does not parse; `invalid_field` for a value that is not base64url.",
        schema: "AuthError"
      },
      401: {
        description:
          "`invalid_webauthn_signature` when the signature does not verify; `invalid_identity_verification_session_token` when the check is missing, expired or used; `invalid_auth_session_token` when not signed in.",
        schema: "AuthError"
      },
      403: {
        description:
          "`user_mismatch`: the passkey is another user's; `session_mismatch`: the action was started from another session.",
        schema: "AuthError"
      },
      404: {
        description: "`passkey_not_found`: no passkey has that credential id.",
        schema: "AuthError"
      },
      409: LOST_CLAIM
    }
  }

/** Verify identity with a passkey. */
export const verifyIdentityWithPasskey = defineEndpoint({
  action: "verify_identity_verification_passkey_webauthn_signature",
  parse: ({ request, values }): VerifyIdentityWithPasskeyInput => {
    const body = readValues<VerifyIdentityWithPasskeyInput>(values, [
      ...WEBAUTHN_ASSERTION_FIELDS,
      "identityVerificationSessionToken"
    ])

    return { ...body, headers: request.headers, requestURL: request.url }
  },
  run: async (internals, input: VerifyIdentityWithPasskeyInput) => {
    const { caller, flow, tags } = await identityCheck(internals, input)
    const passkey = await selectPasskeyByWebauthnCredentialId(
      internals,
      input.webauthnCredentialId
    )
    if (passkey.userId !== caller.userId)
      throw new AuthApiError("user_mismatch")
    const passkeyTags = { ...tags, passkeyId: passkey.id }
    if (
      !(await verifyPasskeyAssertion(
        internals,
        input,
        passkey,
        flow.passkeyVerificationChallenge
      ))
    ) {
      internals.log.info(
        "identityVerificationPasskeyWebauthnSignatureVerificationFailed",
        passkeyTags
      )
      throw new AuthApiError("invalid_webauthn_signature")
    }

    const completed = await completeIdentityVerification(internals, flow)
    internals.log.info(
      "identityVerificationPasskeyVerificationCompleted",
      passkeyTags
    )

    return completed
  }
})

/** OpenAPI metadata for `verify_identity_verification_user_password`. */
export const verifyIdentityWithPasswordDocs: EndpointDocs<VerifyIdentityWithPasswordInput> =
  {
    description:
      "Verifies identity with the account's current password instead of a code. Marks that one action as verified, and ends the check.",
    tag: "User",
    auth: "bearer",
    body: {
      type: "object",
      properties: {
        password: { type: "string" },
        identityVerificationSessionToken: FLOW_TOKEN_SCHEMA
      },
      required: ["password"]
    },
    responses: {
      200: {
        description: "Verified. Names the action to continue.",
        schema: verifyingActionSchema
      },
      400: "InvalidField",
      401: {
        description:
          "`incorrect_password` for a wrong password or an account with none; `invalid_identity_verification_session_token` when the check is missing, expired or used; `invalid_auth_session_token` when not signed in.",
        schema: "AuthError"
      },
      403: sessionMismatch,
      409: LOST_CLAIM,
      429: "RateLimited"
    }
  }

/** Verify identity with a password. */
export const verifyIdentityWithPassword = defineEndpoint({
  action: "verify_identity_verification_user_password",
  requires: "password",
  parse: ({ request, values }): VerifyIdentityWithPasswordInput => {
    const body = readValues<VerifyIdentityWithPasswordInput>(values, [
      "password",
      "identityVerificationSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: VerifyIdentityWithPasswordInput) => {
    const { caller, flow, tags } = await identityCheck(internals, input)
    const name = flowName(flow.verifyingAction)
    const checked = await verifyUserPassword(
      internals,
      { id: { eq: caller.userId } },
      input.password
    )
    if (!checked) throw new AuthApiError("invalid_auth_session_token")
    if (!checked.correct) {
      internals.log.info(`${name}UserPasswordVerificationFailed`, tags)
      throw new AuthApiError("incorrect_password")
    }

    const completed = await completeIdentityVerification(internals, flow)
    internals.log.info(`${name}UserPasswordVerified`, tags)

    return completed
  }
})

/** OpenAPI metadata for `start_identity_verification_provider_signin`. */
export const verifyIdentityWithProviderDocs: EndpointDocs<
  VerifyIdentityWithProviderInput,
  "provider"
> = {
  description:
    "Verifies identity with a provider account the user has linked, instead of a code. A browser already signed in there may pass without a prompt. Navigate to the url. The callback marks the one action this check was started for as verified, ends the check and returns to `redirect`. It signs no one in.",
  tag: "User",
  auth: "bearer",
  params: {
    provider: "A provider you configured that the user has an identity at."
  },
  body: {
    type: "object",
    properties: {
      redirect: {
        type: "string",
        description:
          "Path, or URL on a trusted origin, to return to once verified; anything else falls back to `/`."
      },
      errorRedirect: {
        type: "string",
        description:
          "Path, or URL on a trusted origin, a failed check returns to, with the code in `?error=`: `provider_account_mismatch` when the provider signed in another account. Falls back to `/`."
      },
      identityVerificationSessionToken: FLOW_TOKEN_SCHEMA
    }
  },
  responses: {
    200: {
      description: "The authorize URL to navigate to.",
      setsCookie: "state",
      schema: "AuthorizeURL"
    },
    400: {
      description:
        "`invalid_field` for a redirect that is not a string, or under bearer transport, which drops the state cookie the callback needs.",
      schema: "AuthError"
    },
    401: invalidToken,
    403: sessionMismatch,
    404: {
      description:
        "`provider_not_linked`: the user has no identity at that provider; `not_found` for a provider you did not configure.",
      schema: "AuthError"
    }
  }
}

/** Verify identity with a provider. */
export const verifyIdentityWithProvider = defineEndpoint({
  action: "start_identity_verification_provider_signin",
  requires: "providers",
  parse: ({ request, values }): VerifyIdentityWithProviderInput => {
    const body = readValues<Partial<VerifyIdentityWithProviderInput>>(values, [
      "provider",
      "redirect",
      "errorRedirect",
      "identityVerificationSessionToken"
    ])

    return {
      ...body,
      provider: String(body.provider ?? ""),
      headers: request.headers,
      requestURL: request.url
    }
  },
  run: async (internals, input: VerifyIdentityWithProviderInput) => {
    if (isBearerTransport(input.headers))
      throw new AuthApiError("invalid_field")
    const { caller, flow } = await identityCheck(internals, input)
    const configured = getProvider(internals.config.providers, input.provider)
    if (!configured) throw notFound()
    const linked = await selectOne(internals, "identities", {
      userId: { eq: caller.userId },
      provider: { eq: input.provider }
    })
    if (!linked) throw new AuthApiError("provider_not_linked")

    return startProviderFlow(internals, configured, input, {
      intent: "verifyIdentity",
      userId: caller.userId,
      verificationId: flow.id
    })
  }
})

/** Passes one identity check from a provider callback. */
export async function completeIdentityVerificationWithProvider(
  internals: AuthInternals,
  caller: Caller,
  verificationId: string | undefined,
  provider: string,
  { providerUserId, tokens }: ProviderIdentity
) {
  if (typeof verificationId !== "string") {
    throw invalidSessionToken("identity_verification")
  }
  const flow = await selectOne(internals, "verifications", {
    id: { eq: verificationId }
  })
  if (
    !flow?.verifyingActionId ||
    flowExpired(flow) ||
    !VERIFIED_ACTIONS.includes(flow.verifyingAction as VerifiedAction)
  ) {
    throw invalidSessionToken("identity_verification")
  }
  if (flow.sessionId !== caller.sessionId || flow.userId !== caller.userId) {
    throw new AuthApiError("session_mismatch")
  }
  const tags = {
    authSessionId: caller.sessionId,
    userId: caller.userId,
    identityVerificationSessionId: flow.id,
    [`${flowName(flow.verifyingAction)}SessionId`]: flow.verifyingActionId,
    provider
  }

  const linked = await selectOne(internals, "identities", {
    userId: { eq: caller.userId },
    provider: { eq: provider },
    providerUserId: { eq: providerUserId }
  })
  if (!linked) {
    internals.log.info("identityVerificationProviderVerificationFailed", tags)
    throw new AuthApiError("provider_account_mismatch")
  }

  await completeIdentityVerification(
    internals,
    flow as AuthVerification & { verifyingAction: VerifiedAction }
  )
  internals.log.info("identityVerificationProviderVerificationCompleted", tags)

  if (!tokens) return
  // A refresh meanwhile wins
  try {
    await internals.db.update({
      table: "identities",
      where: {
        id: { eq: linked.id },
        userId: { eq: caller.userId },
        updatedAt: unchangedSince(linked.updatedAt)
      },
      values: {
        ...(await encryptTokens(internals, tokens)),
        updatedAt: stampAfter(linked.updatedAt)
      }
    })
  } catch (error) {
    internals.log.warn("provider tokens not stored after identity check", {
      ...tags,
      errorName: errorName(error)
    })
  }
}

/** OpenAPI metadata for `cancel_identity_verification`. */
export const cancelIdentityVerificationDocs: EndpointDocs<IdentityVerificationInput> =
  {
    description:
      "Deletes the identity check and the action it was started for.",
    tag: "User",
    auth: "bearer",
    body: tokenBody,
    responses: {
      200: {
        description: "Cancelled. Names the action that was dropped.",
        schema: verifyingActionSchema
      },
      401: invalidToken,
      403: sessionMismatch,
      409: LOST_CLAIM
    }
  }

/** Cancel an identity verification. */
export const cancelIdentityVerification = defineEndpoint({
  action: "cancel_identity_verification",
  parse: ({ request, values }): IdentityVerificationInput => {
    const body = readValues<IdentityVerificationInput>(values, [
      "identityVerificationSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: IdentityVerificationInput) => {
    const { flow, actionId } = await identityCheck(internals, input)
    await deleteAction(internals, actionId)

    const data: IdentityVerificationResult = {
      verifyingAction: flow.verifyingAction
    }
    return { data }
  }
})
