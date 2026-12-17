import type { AuthVerification, VerifyingAction } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import { constantTimeEqual, hexToBytes } from "../lib/hash"
import { insertRow } from "../lib/insert-row"
import { readCookie } from "../lib/parse-cookies"
import { parseDuration } from "../lib/parse-duration"
import { selectOne } from "../lib/select-one"
import { clearCookie, serializeCookie } from "../lib/serialize-cookie"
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
  emailAddressUpdateSessionToken: "auth-ts.email-address-update",
  phoneNumberUpdateSessionToken: "auth-ts.phone-number-update",
  accountDeletionSessionToken: "auth-ts.account-deletion",
  sessionRevocationSessionToken: "auth-ts.session-revocation"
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

/** The flows `/sign-in/send-code` starts. */
export const SIGN_IN_ACTIONS = [
  "signup",
  "email_code_signin",
  "phone_code_signin"
] as const

const SIGNUP_TTL = "24h"
const FLOW_TTL = "1h"

/** Stores a flow and mints its token. */
export async function createFlow(
  internals: AuthInternals,
  values: Partial<AuthVerification> & Pick<AuthVerification, "verifyingAction">
) {
  const { secret, secretHash } = await generateSessionSecret()
  const swept = sweepExpired(internals, "verifications", {
    createdAt: { lt: new Date(Date.now() - parseDuration(SIGNUP_TTL)) }
  })
  const flow = await insertRow(internals, "verifications", {
    userId: null,
    sessionId: null,
    emailCodeHash: null,
    emailCodeSalt: null,
    identityVerified: false,
    verifyingActionId: null,
    emailAddress: null,
    emailAddressVerified: false,
    challenge: null,
    passkeyVerificationChallenge: null,
    passkeyWebauthnCredentialId: null,
    passkeyCosePublicKey: null,
    passkeyWebauthnAuthenticatorId: null,
    passkeyId: null,
    phoneNumber: null,
    phoneCodeHash: null,
    phoneCodeSalt: null,
    ...values,
    secretHash
  })
  await swept

  return { flow, token: createSessionToken(flow.id, secret) }
}

/** The live flow a token names. */
export async function validateFlowToken<Action extends VerifyingAction>(
  internals: AuthInternals,
  token: string | undefined,
  verifyingActions: readonly Action[],
  identityCheck = false
) {
  const credential = token ? await parseSessionToken(token) : null
  if (!credential) throw new AuthApiError("invalidCode")

  const flow = await selectOne(internals, "verifications", {
    id: { eq: credential.id }
  })
  if (
    !flow?.secretHash ||
    Date.now() - flow.createdAt.getTime() >=
      parseDuration(
        flow.verifyingAction === "signup" ? SIGNUP_TTL : FLOW_TTL
      ) ||
    !constantTimeEqual(credential.secretHash, hexToBytes(flow.secretHash)) ||
    !verifyingActions.includes(flow.verifyingAction as Action) ||
    (flow.verifyingActionId !== null) !== identityCheck
  ) {
    throw new AuthApiError("invalidCode")
  }

  return flow as AuthVerification & { verifyingAction: Action }
}

/** The flow token a request carries. */
export function readFlowToken(
  input: FlowTokens & { headers?: Headers },
  field: FlowTokenField
) {
  return (
    input[field] ??
    (input.headers ? readCookie(input.headers, COOKIE_NAMES[field]) : undefined)
  )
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
        path: internals.config.basePath,
        maxAge: field === "signInSessionToken" ? SIGNUP_TTL : FLOW_TTL,
        secure: internals.secureCookies
      })
    )
  }

  return { data: {} as FlowTokens, headers: cookies }
}

/** Clears flow token cookies. */
export function clearFlowTokens(
  internals: AuthInternals,
  fields: FlowTokenField[],
  cookies = new Headers()
) {
  for (const field of fields) {
    cookies.append(
      "set-cookie",
      clearCookie(
        COOKIE_NAMES[field],
        internals.config.basePath,
        internals.secureCookies
      )
    )
  }

  return cookies
}
