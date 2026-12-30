const messages: Record<string, string> = {
  access_denied: "Request cancelled. Please try again.",
  account_limit_reached:
    "You can be signed in to up to five accounts. Please sign out of one of them first.",
  account_recovery_not_available:
    "Recovery codes only work for accounts that only allow passkeys. Please sign in another way.",
  session_not_found: "This device is already signed out.",
  conflict: "This step changed in another request. Please start again.",
  email_address_already_used: "This email address is already linked to an existing account.",
  email_address_not_set: "Your account has no email address.",
  incorrect_email_code: "Incorrect email code.",
  incorrect_password: "Incorrect password.",
  incorrect_phone_code: "Incorrect or expired text message code.",
  incorrect_recovery_code: "Incorrect recovery code.",
  incorrect_totp:
    "Incorrect code. Each code works once, so wait for the next one if you just used it.",
  incorrect_verification_code: "Incorrect verification code.",
  invalid_email_address: "Please enter a valid email address.",
  invalid_or_unsupported_public_key: "This device is not supported.",
  invalid_passkey_name: "Please enter a valid passkey name.",
  invalid_password: "Invalid password.",
  invalid_webauthn_authenticator_data:
    "This passkey didn't work. Please try again or use another one.",
  invalid_webauthn_client_data_json: "Start the passkey request again.",
  invalid_webauthn_signature: "Please try again.",
  invalid_phone_number: "Please enter a valid phone number, including your country code.",
  invalid_state: "Your session has expired. Please try again.",
  invalid_username: "Usernames have 3 to 31 characters: letters, numbers, hyphens and underscores.",
  last_signin_method: "This is your only way to sign in. Please add another one first.",
  oauth_account_already_used: "This account is already connected to another user.",
  oauth_account_not_connected: "This account is not connected to your account.",
  oauth_account_not_found: "This account is not connected.",
  passkey_limit_reached: "Passkey limit reached.",
  passkey_not_found: "This passkey is not registered.",
  passkey_required: "This account only allows passkeys. Please use one of your passkeys.",
  passkey_signin_attempt_not_found: "Please try again.",
  password_not_set: "Update your password before setting up two-step verification.",
  phone_number_already_used: "This phone number is already linked to an existing account.",
  phone_number_not_set: "Your account has no phone number.",
  rate_limited: "Too many attempts. Please try again later.",
  recovery_code_required: "Please use one of your recovery codes.",
  recovery_codes_not_set: "Please generate recovery codes first.",
  session_mismatch: "Your session has expired.",
  signin_not_allowed: "You can't sign in right now.",
  signup_not_allowed: "Registration is currently unavailable.",
  two_factor_method_mismatch: "You can't use this method here. Please try another way.",
  two_factor_not_set: "This isn't set up for your account.",
  two_factor_required: "Please verify your password and complete two-step verification.",
  used_for_two_factor: "You use this for two-step verification. Please remove that method first.",
  user_not_found: "No account found with this email address, phone number or username.",
  username_already_used: "This username is already taken.",
  username_already_set: "Your account already has a username.",
  username_not_set: "Your account has no username.",
  weak_password: "This password is too weak. Please choose a stronger password.",
  webauthn_credential_id_already_used: "This passkey is already registered."
}

// The change may have been saved, so this doesn't tell people to just try again.
export const unexpectedErrorMessage =
  "An unexpected error occurred. Reload the page and check before you try again."

export const tooManyRequestsMessage = "Too many requests. Wait a moment and try again."

export function getErrorMessage(errorCode: string): string {
  return messages[errorCode] ?? unexpectedErrorMessage
}

// A username reset must not reveal whether the account uses email or text.
export function getResetCodeErrorMessage(errorCode: string): string {
  switch (errorCode) {
    case "email_code_not_issued":
    case "phone_code_not_issued":
    case "incorrect_email_code":
    case "incorrect_phone_code":
    case "incorrect_verification_code":
      return "Incorrect or expired code."
    default:
      return getErrorMessage(errorCode)
  }
}
