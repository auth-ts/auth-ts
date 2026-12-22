import type { TwoFactorMethod } from "@auth-ts/auth"

export const twoFactorMethodNames: Record<TwoFactorMethod, string> = {
  email_code: "email",
  phone_code: "text message",
  totp: "authenticator app"
}

export const twoFactorVerificationLabels: Record<TwoFactorMethod, string> = {
  totp: "Use your authenticator app",
  email_code: "Get a code by email",
  phone_code: "Get a code by text message"
}

export function validateTwoFactorMethodSearch(search: Record<string, unknown>): {
  method?: TwoFactorMethod
} {
  const { method } = search

  return method === "totp" || method === "email_code" || method === "phone_code" ? { method } : {}
}

export function getTwoFactorVerificationErrorRedirect(errorCode: string): string | null {
  if (errorCode === "invalid_two_factor_verification_session_token") {
    alert("Your session has expired.")
    return "/sign-in"
  }

  return null
}

export function getTwoFactorRegistrationErrorRedirect(errorCode: string): string | null {
  if (errorCode === "invalid_auth_session_token") {
    alert("Your session has expired.")
    return "/sign-in"
  }

  if (
    errorCode === "invalid_two_factor_registration_session_token" ||
    errorCode === "session_mismatch"
  ) {
    alert("Your session has expired.")
    return "/account"
  }

  return null
}
