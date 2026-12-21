import { clearAccessToken, deleteCookie } from "./client";

export function getEmailAddressUpdateErrorRedirect(errorCode: string): string | null {
  if (errorCode === "invalid_auth_session_token") {
    clearAccessToken();
    deleteCookie("email_address_update_session_token");
    alert("Your session has expired.");
    return "/sign-in";
  }
  if (
    errorCode === "invalid_email_address_update_session_token" ||
    errorCode === "session_mismatch"
  ) {
    deleteCookie("email_address_update_session_token");
    alert("Your session has expired.");
    return "/account";
  }
  return null;
}
