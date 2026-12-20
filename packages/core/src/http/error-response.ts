/** The HTTP status for each error code. */
export const ERROR_STATUS = {
  /** A rate-limit bucket ran out of tokens. */
  rate_limited: 429,
  /** The sign-up token is missing, expired or spent. */
  invalid_signup_session_token: 401,
  /** The email code sign-in token is missing, expired or spent. */
  invalid_email_code_signin_session_token: 401,
  /** The phone code sign-in token is missing, expired or spent. */
  invalid_phone_code_signin_session_token: 401,
  /** The password reset token is missing, expired or spent. */
  invalid_password_reset_session_token: 401,
  /** The identity check token is missing, expired or spent. */
  invalid_identity_verification_session_token: 401,
  /** The email address update token is missing, expired or spent. */
  invalid_email_address_update_session_token: 401,
  /** The phone number update token is missing, expired or spent. */
  invalid_phone_number_update_session_token: 401,
  /** The account deletion token is missing, expired or spent. */
  invalid_account_deletion_session_token: 401,
  /** The session revocation token is missing, expired or spent. */
  invalid_session_revocation_session_token: 401,
  /** The passkey registration token is missing, expired or spent. */
  invalid_passkey_registration_session_token: 401,
  /** The passkey deletion token is missing, expired or spent. */
  invalid_passkey_deletion_session_token: 401,
  /** The provider connection token is missing, expired or spent. */
  invalid_provider_connection_session_token: 401,
  /** The provider disconnection token is missing, expired or spent. */
  invalid_identity_deletion_session_token: 401,
  /** The password update token is missing, expired or spent. */
  invalid_password_update_session_token: 401,
  /** The username update token is missing, expired or spent. */
  invalid_username_update_session_token: 401,
  /** The emailed code is not the one that was sent. */
  incorrect_email_code: 401,
  /** The texted code is not the one that was sent. */
  incorrect_phone_code: 401,
  /** The code sent to the new address is not the one that was sent. */
  incorrect_verification_code: 401,
  /** The action's identity check has not passed. */
  identity_not_verified: 403,
  /** A misplaced step, or a lost race. */
  conflict: 409,
  /** No session, or a session that no longer resolves. */
  invalid_auth_session_token: 401,
  /** That provider identity is already linked to a different user. */
  provider_conflict: 409,
  /** The user cancelled at the provider, or it sent no code back. */
  provider_denied: 401,
  /** The provider refused the exchange, or its response did not verify. */
  provider_rejected: 401,
  /** The provider has no verified email for this account. */
  provider_email_unverified: 403,
  /** The state cookie was missing, forged, expired, or for a different flow. */
  invalid_state: 401,
  /** A code was requested for a channel this server has no sender for. */
  channel_not_configured: 400,
  /** A request field was unknown, reserved, or the wrong primitive type. */
  invalid_field: 400,
  /** Not lowercase, not one `@` and a dotted domain, or over 100 characters. */
  invalid_email_address: 400,
  /** Not 3 to 31 letters, digits, `_` or `-`. */
  invalid_username: 400,
  /** No such route, provider, session, or account. */
  not_found: 404,
  /** The HTTP method is not allowed for this path. */
  method_not_allowed: 405,
  /** A state-changing request from another origin not in `trustedOrigins`. */
  forbidden_origin: 403,
  /** A request body that isn't `application/json`. */
  unsupported_media_type: 415,
  /** A request body over 16 KiB. */
  payload_too_large: 413,
  /** A guest has no email or phone number, so no code can be sent to them. */
  guest_cannot_receive_code: 409,
  /** The address another account already signs in with. */
  email_address_already_used: 409,
  /** The number another account already signs in with. */
  phone_number_taken: 409,
  /** The username another account already signs in with. */
  username_taken: 409,
  /** Guest sign-in from a browser where someone is signed in. */
  guest_requires_sign_out: 409,
  /** The OAuth provider timed out or failed while the code was being exchanged. */
  provider_unavailable: 502,
  /** The provider grant is gone. Send the user through `connectProvider` again. */
  provider_reconnect_required: 403,
  /** The user has no identity at that provider. */
  provider_not_linked: 404,
  /** The provider signed in an account other than the user's linked one. */
  provider_account_mismatch: 403,
  /** Disconnecting it would leave no way to sign in. */
  last_sign_in_method: 409,
  /** The passkey sign-in attempt is gone. */
  passkey_signin_attempt_not_found: 404,
  /** No passkey has that credential id. */
  passkey_not_found: 404,
  /** The passkey belongs to another user, or the active user changed before a retry. */
  user_mismatch: 403,
  /** The flow was started from another session. */
  session_mismatch: 403,
  /** The display username does not lowercase to the username. */
  username_mismatch: 400,
  /** The email update already has an address. */
  new_email_address_already_set: 409,
  /** The email update has no address yet. */
  new_email_address_not_set: 409,
  /** The phone update already has a number. */
  new_phone_number_already_set: 409,
  /** The phone update has no number yet. */
  new_phone_number_not_set: 409,
  /** The identity check has no emailed code. */
  email_code_not_issued: 409,
  /** The identity check has no texted code. */
  phone_code_not_issued: 409,
  /** Authenticator data that fails a WebAuthn check. */
  invalid_webauthn_authenticator_data: 400,
  /** Client data that is not valid JSON. */
  invalid_webauthn_client_data_json: 400,
  /** The signature does not verify. */
  invalid_webauthn_signature: 401,
  /** Not Ed25519, ES256 or 2048-bit RS256. */
  invalid_or_unsupported_public_key: 400,
  /** A passkey already has that credential id. */
  webauthn_credential_id_already_used: 409,
  /** The registration already holds a credential. */
  webauthn_credential_already_set: 409,
  /** The registration has no credential yet. */
  webauthn_credential_not_set: 409,
  /** The user already has 10 passkeys. */
  passkey_limit_reached: 409,
  /** Not 1 to 50 printable ASCII characters. */
  invalid_passkey_name: 400,
  /** Not 10 to 100 printable ASCII characters, or space-edged. */
  invalid_password: 400,
  /** The password appears in a known breach. */
  weak_password: 400,
  /** The password is not the account's. */
  incorrect_password: 401,
  /** No account has that email address or username. */
  user_not_found: 404,
  /** The sign-up's address is not verified yet. */
  email_address_not_verified: 403,
  /** The sign-up's address is already verified. */
  email_address_already_verified: 409,
  /** The reset's code is already verified. */
  identity_verification_already_completed: 409,
  /** An unexpected server error. */
  unexpected_error: 500
} as const

/** Every failure auth.ts reports. Switch on it. */
export type AuthErrorCode = keyof typeof ERROR_STATUS

/** The shape of every non-2xx JSON body. */
export interface AuthErrorBody {
  /** Names this request in the server's logs. */
  requestId: string
  /** The stable, machine-readable reason. */
  errorCode: AuthErrorCode
  /** Seconds to wait, present on `rate_limited`. */
  retryAfter?: number
}

/** Builds the JSON error response. */
export function errorResponse(
  errorCode: AuthErrorCode,
  status: number,
  options: { requestId: string; retryAfter?: number; headers?: Headers }
) {
  const headers = new Headers(options.headers)
  headers.set("content-type", "application/json; charset=utf-8")
  if (options.retryAfter !== undefined)
    headers.set("retry-after", String(options.retryAfter))

  const body: AuthErrorBody = {
    requestId: options.requestId,
    errorCode,
    ...(options.retryAfter === undefined
      ? {}
      : { retryAfter: options.retryAfter })
  }

  return new Response(JSON.stringify(body), { status, headers })
}
