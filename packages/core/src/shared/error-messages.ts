import type { AuthErrorCode } from "../http/error-response"

/** English message for every error code. */
export const builtInErrorMessages: Record<AuthErrorCode, string> = {
  rate_limited: "Too many attempts. Please try again in {retryAfter} seconds.",
  invalid_signup_session_token: "That sign-up expired. Please start again.",
  invalid_email_code_signin_session_token:
    "That sign-in expired. Please start again.",
  invalid_phone_code_signin_session_token:
    "That sign-in expired. Please start again.",
  invalid_password_reset_session_token:
    "That password reset expired. Please start again.",
  invalid_identity_verification_session_token:
    "That check expired. Please start again.",
  invalid_email_address_update_session_token:
    "That email update expired. Please start again.",
  invalid_phone_number_update_session_token:
    "That phone number update expired. Please start again.",
  invalid_account_deletion_session_token:
    "That account deletion expired. Please start again.",
  invalid_session_revocation_session_token:
    "That sign-out expired. Please start again.",
  invalid_passkey_registration_session_token:
    "That passkey registration expired. Please start again.",
  invalid_passkey_deletion_session_token:
    "That passkey deletion expired. Please start again.",
  invalid_provider_connection_session_token:
    "That connection expired. Please start again.",
  invalid_identity_deletion_session_token:
    "That disconnection expired. Please start again.",
  invalid_password_update_session_token:
    "That password update expired. Please start again.",
  invalid_username_update_session_token:
    "That username update expired. Please start again.",
  incorrect_email_code: "Incorrect code.",
  incorrect_phone_code: "Incorrect code.",
  incorrect_verification_code: "Incorrect code.",
  identity_not_verified: "Confirm it's you to continue.",
  conflict: "That step is not available right now.",
  invalid_auth_session_token: "You are not signed in.",
  provider_conflict: "That account is already connected to a different user.",
  provider_denied: "That sign-in was cancelled.",
  provider_rejected: "That sign-in could not be completed. Please try again.",
  provider_email_unverified:
    "Verify your email address with that provider, then try again.",
  invalid_state: "That sign-in attempt expired. Please start again.",
  channel_not_configured: "That sign-in method is not available.",
  invalid_field: "Some of the submitted fields are not accepted.",
  invalid_email_address:
    "Enter a lowercase email address with a dot in its domain.",
  invalid_username:
    "Enter a username of 3 to 31 letters, digits, underscores or hyphens.",
  not_found: "Not found.",
  method_not_allowed: "That method is not allowed here.",
  forbidden_origin: "This request came from a site that is not allowed.",
  unsupported_media_type: "Requests must be sent as application/json.",
  payload_too_large: "The request body is too large.",
  guest_cannot_receive_code:
    "Add an email address or phone number before continuing.",
  guest_requires_sign_out: "Sign out before continuing as a guest.",
  email_address_already_used:
    "That email address already belongs to an account.",
  phone_number_taken: "That phone number already belongs to an account.",
  username_taken: "That username already belongs to an account.",
  provider_unavailable:
    "The sign-in provider did not respond. Please try again.",
  provider_reconnect_required:
    "Reconnect that account to continue using it here.",
  provider_not_linked: "That account is not connected to you.",
  provider_account_mismatch:
    "That is not the account connected to you. Sign in with the connected one.",
  last_sign_in_method:
    "That is your only way to sign in. Add another before disconnecting it.",
  passkey_signin_attempt_not_found:
    "That passkey sign-in expired. Please start again.",
  passkey_not_found: "That passkey is not registered here.",
  user_mismatch: "That passkey belongs to a different account.",
  session_mismatch: "That step was started from another session. Start again.",
  username_mismatch:
    "Only the capitalization of your username can change here.",
  new_email_address_already_set:
    "A new email address was already set for this step.",
  new_email_address_not_set: "Set the new email address first.",
  new_phone_number_already_set:
    "A new phone number was already set for this step.",
  new_phone_number_not_set: "Set the new phone number first.",
  email_code_not_issued: "Request a code first.",
  phone_code_not_issued: "Request a code first.",
  invalid_webauthn_authenticator_data:
    "That passkey response was not accepted.",
  invalid_webauthn_client_data_json: "That passkey response was not accepted.",
  invalid_webauthn_signature: "That passkey could not be verified.",
  invalid_or_unsupported_public_key: "That kind of passkey is not supported.",
  webauthn_credential_id_already_used: "That passkey is already registered.",
  webauthn_credential_already_set:
    "A passkey was already created for this step.",
  webauthn_credential_not_set: "Create the passkey before naming it.",
  passkey_limit_reached: "You have reached the limit of 10 passkeys.",
  invalid_passkey_name:
    "Use 1 to 50 letters, numbers and symbols, without double quotes.",
  invalid_password:
    "Use 10 to 100 unaccented letters, numbers, symbols and spaces, with no space at the start or end.",
  weak_password:
    "That password has appeared in a data breach. Choose a different one.",
  incorrect_password: "Incorrect password.",
  user_not_found: "No account has that email address or username.",
  email_address_not_verified: "Verify your email address first.",
  email_address_already_verified: "That email address is already verified.",
  identity_verification_already_completed: "That code was already verified.",
  unexpected_error: "Something went wrong."
}
