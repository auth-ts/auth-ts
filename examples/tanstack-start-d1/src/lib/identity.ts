import { clearAccessToken, deleteCookie } from "./client";

export const verifiedActionPaths: Record<string, string> = {
  email_address_update: "/update-email-address/set-new-email-address",
  passkey_registration: "/register-passkey/create-passkey",
  passkey_deletion: "/delete-passkey/confirm",
  account_deletion: "/delete-account/confirm",
};

export const passwordVerificationPaths: Record<string, string> = {
  email_address_update: "/update-email-address/verify-password",
  account_deletion: "/delete-account/verify-password",
};

export const verifyingActionCookieNames: Record<string, string> = {
  email_address_update: "email_address_update_session_token",
  passkey_registration: "passkey_registration_session_token",
  passkey_deletion: "passkey_deletion_session_token",
  account_deletion: "account_deletion_session_token",
};

export function getIdentityErrorRedirect(errorCode: string): string | null {
  if (errorCode === "invalid_auth_session_token") {
    clearAccessToken();
    deleteCookie("identity_verification_session_token");
    alert("Your session has expired.");
    return "/sign-in";
  }
  if (
    errorCode === "invalid_identity_verification_session_token" ||
    errorCode === "session_mismatch"
  ) {
    deleteCookie("identity_verification_session_token");
    alert("Your session has expired.");
    return "/account";
  }
  return null;
}
