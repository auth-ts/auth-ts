export function getPhoneNumberUpdateErrorRedirect(errorCode: string): string | null {
  if (errorCode === "invalid_auth_session_token") {
    alert("Your session has expired.")
    return "/sign-in"
  }

  if (
    errorCode === "invalid_phone_number_update_session_token" ||
    errorCode === "session_mismatch"
  ) {
    alert("Your session has expired.")
    return "/account"
  }

  return null
}
