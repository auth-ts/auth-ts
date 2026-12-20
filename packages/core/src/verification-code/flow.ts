import type { AuthVerification, VerifyingAction } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import { constantTimeEqual, hexToBytes } from "../lib/hash"
import { insertRow } from "../lib/insert-row"
import { requestCookies } from "../lib/parse-cookies"
import { parseDuration } from "../lib/parse-duration"
import { selectOne } from "../lib/select-one"
import { acceptedCookieNames, serializeCookie } from "../lib/serialize-cookie"
import { sweepExpired } from "../lib/sweep-expired"
import {
  createSessionToken,
  generateSessionSecret,
  parseSessionToken
} from "../session/session-token"
import { isBearerTransport } from "../shared/session-transport"

const COOKIE_NAMES = {
  signInSessionToken: "auth-ts.sign-in",
  identityVerificationSessionToken: "auth-ts.identity-verification",
  emailUpdateSessionToken: "auth-ts.email-update",
  phoneNumberUpdateSessionToken: "auth-ts.phone-number-update",
  accountDeletionSessionToken: "auth-ts.account-deletion",
  sessionRevocationSessionToken: "auth-ts.session-revocation",
  passkeyRegistrationSessionToken: "auth-ts.passkey-registration",
  passkeyDeletionSessionToken: "auth-ts.passkey-deletion",
  providerConnectionSessionToken: "auth-ts.provider-connection",
  identityDeletionSessionToken: "auth-ts.identity-deletion",
  passwordUpdateSessionToken: "auth-ts.password-update",
  usernameUpdateSessionToken: "auth-ts.username-update",
  passwordResetSessionToken: "auth-ts.password-reset"
} as const

/** The body field each flow token uses. */
export type FlowTokenField = keyof typeof COOKIE_NAMES

/** Flow tokens, for callers without cookies. */
export type FlowTokens = { [Field in FlowTokenField]?: string }

/** How a flow token field is documented. */
export const FLOW_TOKEN_SCHEMA = {
  type: "string",
  description: "Bearer transport only. Browsers use a cookie."
} as const

/** How a lost claim is documented. */
export const LOST_CLAIM = {
  description:
    "`conflict`: another request finished or cancelled this at the same moment.",
  schema: "AuthError"
} as const

/** The flows a code sign-in takes, the action's own first. */
export const signInActions = (action?: string) =>
  action?.includes("phone")
    ? (["phone_code_signin", "signup", "email_code_signin"] as const)
    : (["email_code_signin", "signup", "phone_code_signin"] as const)

/** A flow with a token of its own. */
export type TokenFlow =
  Exclude<VerifyingAction, "passkey_signin_attempt"> | "identity_verification"

/** The error for a dead flow token. */
export function invalidSessionToken(
  flow: TokenFlow | (AuthVerification & { verifyingAction: TokenFlow })
) {
  const name =
    typeof flow === "string"
      ? flow
      : flow.verifyingActionId
        ? "identity_verification"
        : flow.verifyingAction

  return new AuthApiError(`invalid_${name}_session_token`)
}

const FLOW_TTL = "1h"

/** `emailCodeSignin` for `email_code_signin`. */
export const flowName = (verifyingAction: VerifyingAction) =>
  verifyingAction.replace(/_(.)/g, (_, letter: string) => letter.toUpperCase())

/** Whether a flow row has expired. */
export const flowExpired = (flow: AuthVerification) =>
  Date.now() - flow.createdAt.getTime() >= parseDuration(FLOW_TTL)

/** Matches flow rows past their lifetime. */
export const expiredFlows = () => ({
  createdAt: { lt: new Date(Date.now() - parseDuration(FLOW_TTL)) }
})

/** Stores a flow row, sweeping expired ones. */
export async function insertFlow(
  internals: AuthInternals,
  values: Partial<AuthVerification> &
    Pick<AuthVerification, "verifyingAction" | "secretHash">
) {
  const swept = sweepExpired(internals, "verifications", expiredFlows())
  const flow = await insertRow(internals, "verifications", {
    userId: null,
    sessionId: null,
    codeHash: null,
    codeSalt: null,
    identityVerified: false,
    verifyingActionId: null,
    email: null,
    phoneNumber: null,
    challenge: null,
    passkeyVerificationChallenge: null,
    passkeyWebauthnCredentialId: null,
    passkeyCosePublicKey: null,
    passkeyWebauthnAuthenticatorId: null,
    passkeyId: null,
    ...values
  })
  await swept

  return flow
}

/** Stores a flow and mints its token. */
export async function createFlow(
  internals: AuthInternals,
  values: Partial<AuthVerification> & Pick<AuthVerification, "verifyingAction">
) {
  const { secret, secretHash } = await generateSessionSecret()
  const flow = await insertFlow(internals, { ...values, secretHash })

  return { flow, token: createSessionToken(flow.id, secret) }
}

/** The live flow a token names. */
export async function validateFlowToken<Action extends TokenFlow>(
  internals: AuthInternals,
  token: unknown,
  verifyingActions: readonly [Action, ...Action[]],
  identityCheck = false
) {
  const invalid = invalidSessionToken(
    identityCheck ? "identity_verification" : verifyingActions[0]
  )
  const credential =
    typeof token === "string" ? await parseSessionToken(token) : null
  if (!credential) throw invalid

  const flow = await selectOne(internals, "verifications", {
    id: { eq: credential.id }
  })
  if (
    !flow?.secretHash ||
    flowExpired(flow) ||
    !constantTimeEqual(credential.secretHash, hexToBytes(flow.secretHash)) ||
    !verifyingActions.includes(flow.verifyingAction as Action) ||
    (flow.verifyingActionId !== null) !== identityCheck
  ) {
    throw invalid
  }

  return flow as AuthVerification & { verifyingAction: Action }
}

/** The flow token a request carries. */
export function readFlowToken(
  internals: AuthInternals,
  input: FlowTokens & { headers?: Headers },
  field: FlowTokenField
) {
  const cookies = input.headers && requestCookies(input.headers)
  let cookie: string | undefined
  for (const name of acceptedCookieNames(
    COOKIE_NAMES[field],
    internals.secureCookies,
    "/"
  )) {
    cookie = cookies?.get(name) || cookie
  }

  return input[field] ?? cookie
}

/** Returns flow tokens by body or cookie. */
export function issueFlowTokens(
  internals: AuthInternals,
  headers: Headers | undefined,
  tokens: FlowTokens
) {
  if (isBearerTransport(headers)) return { data: tokens }

  const cookies = new Headers()
  for (const [field, token] of Object.entries(tokens)) {
    cookies.append(
      "set-cookie",
      serializeCookie({
        name: COOKIE_NAMES[field as FlowTokenField],
        value: token,
        path: "/",
        maxAge: FLOW_TTL,
        secure: internals.secureCookies
      })
    )
  }

  return { data: {} as FlowTokens, headers: cookies }
}
