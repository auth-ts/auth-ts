/** The HTTP status for each error code. */
export const ERROR_STATUS = {
  /** A rate-limit bucket ran out of tokens. */
  rateLimited: 429,
  /** The flow token is missing or spent. */
  invalidCode: 401,
  /** The code is live and this client's, but not the one that was sent. */
  incorrectCode: 401,
  /** The action's identity check has not passed. */
  verificationRequired: 403,
  /** A misplaced step, or a lost race. */
  conflict: 409,
  /** No session, or a session that no longer resolves. */
  unauthenticated: 401,
  /** That provider identity is already linked to a different user. */
  providerConflict: 409,
  /** The user cancelled at the provider, or it sent no code back. */
  providerDenied: 401,
  /** The provider refused the exchange, or its response did not verify. */
  providerRejected: 401,
  /** The provider has no verified email for this account. */
  providerEmailUnverified: 403,
  /** The state cookie was missing, forged, expired, or for a different flow. */
  invalidState: 401,
  /** A code was requested for a channel this server has no sender for. */
  channelNotConfigured: 400,
  /** A request field was unknown, reserved, or the wrong primitive type. */
  invalidField: 400,
  /** Not lowercase, not one `@` and a dotted domain, or over 100 characters. */
  invalidEmail: 400,
  /** Not 3 to 31 letters, digits, `_` or `-`. */
  invalidUsername: 400,
  /** No such route, provider, session, or account. */
  notFound: 404,
  /** The HTTP method is not allowed for this path. */
  methodNotAllowed: 405,
  /** A state-changing request from another origin not in `trustedOrigins`. */
  forbiddenOrigin: 403,
  /** A request body that isn't `application/json`. */
  unsupportedMediaType: 415,
  /** A request body over 16 KiB. */
  payloadTooLarge: 413,
  /** A guest has no email or phone number, so no code can be sent to them. */
  guestCannotReceiveCode: 409,
  /** The address another account already signs in with. */
  emailTaken: 409,
  /** The number another account already signs in with. */
  phoneNumberTaken: 409,
  /** The username another account already signs in with. */
  usernameTaken: 409,
  /** Guest sign-in from a browser where someone is signed in. */
  guestRequiresSignOut: 409,
  /** The OAuth provider timed out or failed while the code was being exchanged. */
  providerUnavailable: 502,
  /** The provider grant is gone. Send the user through `connectProvider` again. */
  providerReconnectRequired: 403,
  /** The user has no identity at that provider. */
  providerNotLinked: 404,
  /** The provider signed in an account other than the user's linked one. */
  providerAccountMismatch: 403,
  /** Disconnecting it would leave no way to sign in. */
  lastSignInMethod: 409,
  /** The passkey sign-in attempt is gone. */
  passkeySigninAttemptNotFound: 404,
  /** No passkey has that credential id. */
  passkeyNotFound: 404,
  /** The passkey belongs to another user, or the active user changed before a retry. */
  userMismatch: 403,
  /** The flow was started from another session. */
  sessionMismatch: 403,
  /** The display username does not lowercase to the username. */
  usernameMismatch: 400,
  /** The email update already has an address. */
  newEmailAlreadySet: 409,
  /** The email update has no address yet. */
  newEmailNotSet: 409,
  /** The phone update already has a number. */
  newPhoneNumberAlreadySet: 409,
  /** The phone update has no number yet. */
  newPhoneNumberNotSet: 409,
  /** The identity check has no emailed code. */
  emailCodeNotIssued: 409,
  /** The identity check has no texted code. */
  phoneCodeNotIssued: 409,
  /** Authenticator data that fails a WebAuthn check. */
  invalidWebauthnAuthenticatorData: 400,
  /** Client data that is not valid JSON. */
  invalidWebauthnClientDataJSON: 400,
  /** The signature does not verify. */
  invalidWebauthnSignature: 401,
  /** Not Ed25519, ES256 or 2048-bit RS256. */
  invalidOrUnsupportedPublicKey: 400,
  /** A passkey already has that credential id. */
  webauthnCredentialIdAlreadyUsed: 409,
  /** The registration already holds a credential. */
  webauthnCredentialAlreadySet: 409,
  /** The registration has no credential yet. */
  webauthnCredentialNotSet: 409,
  /** The user already has 10 passkeys. */
  passkeyLimitReached: 409,
  /** Not 1 to 50 printable ASCII characters. */
  invalidPasskeyName: 400,
  /** Not 10 to 100 printable ASCII characters, or space-edged. */
  invalidPassword: 400,
  /** The password appears in a known breach. */
  weakPassword: 400,
  /** The password is not the account's. */
  incorrectPassword: 401,
  /** No account has that email address or username. */
  userNotFound: 404,
  /** The sign-up's address is not verified yet. */
  emailNotVerified: 403,
  /** The sign-up's address is already verified. */
  emailAlreadyVerified: 409,
  /** The reset's code is already verified. */
  userIdentityAlreadyVerified: 409,
  /** An unexpected server error. */
  internalError: 500
} as const

/** Every failure auth.ts reports. Switch on it, never on the message. */
export type AuthErrorCode = keyof typeof ERROR_STATUS

/**
 * The shape of every non-2xx JSON body.
 *
 * With `name` and `message` it is a structural `Error`, so a raw `fetch`
 * caller can `throw await response.json()` as is.
 */
export interface AuthErrorBody {
  name: "AuthError"
  code: AuthErrorCode
  /** Human-readable, localized, and free of identifiers and secrets. */
  message: string
  /** Seconds to wait, present on `rateLimited`. */
  retryAfter?: number
  /** Names this request in the server's logs. */
  requestId: string
}

/** Builds the JSON error response. */
export function errorResponse(
  code: AuthErrorCode,
  status: number,
  message: string,
  options: { requestId: string; retryAfter?: number; headers?: Headers }
) {
  const headers = new Headers(options.headers)
  headers.set("content-type", "application/json; charset=utf-8")
  if (options.retryAfter !== undefined)
    headers.set("retry-after", String(options.retryAfter))

  const body: AuthErrorBody = {
    name: "AuthError",
    code,
    message,
    ...(options.retryAfter === undefined
      ? {}
      : { retryAfter: options.retryAfter }),
    requestId: options.requestId
  }

  return new Response(JSON.stringify(body), { status, headers })
}
