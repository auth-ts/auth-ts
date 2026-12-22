export const verifiedActionPaths: Record<string, string> = {
  email_address_update: "/update-email-address/set-new-email-address",
  phone_number_update: "/update-phone-number/set-new-phone-number",
  username_update: "/update-username/set-new-username",
  password_update: "/update-password/set-new-password",
  passkey_registration: "/register-passkey/create-passkey",
  passkey_deletion: "/delete-passkey/confirm",
  passkey_only_update: "/passkey-only/confirm",
  recovery_code_generation: "/recovery-codes/generate",
  oauth_account_connection: "/connect-account/confirm",
  oauth_account_disconnection: "/disconnect-account/confirm",
  auth_session_deletion: "/sign-out-devices/confirm",
  // This app only has one action of its own. With more, each needs its own page.
  application_action: "/export-data/confirm",
  account_deletion: "/delete-account/confirm"
}

export const passwordVerificationPaths: Record<string, string> = {
  email_address_update: "/update-email-address/verify-password",
  phone_number_update: "/update-phone-number/verify-password",
  username_update: "/update-username/verify-password",
  auth_session_deletion: "/sign-out-devices/verify-password",
  application_action: "/export-data/verify-password",
  account_deletion: "/delete-account/verify-password"
}

// These work for every change. A password only works for the ones in passwordVerificationPaths.
export function getIdentityVerificationMethods(options: {
  user: { emailAddress: string | null; phoneNumber: string | null; passkeyOnly: boolean }
  verifyingAction?: string
  passkeyCount: number
  oauthAccounts: { provider: string }[]
  enabledOAuthProviders: string[]
  canSendCodes: boolean
}): { passkey: boolean; emailCode: boolean; phoneCode: boolean; oauthProviders: string[] } {
  const { user, verifyingAction, passkeyCount, oauthAccounts } = options
  const passkeyRequired = user.passkeyOnly || verifyingAction === "passkey_only_update"

  return {
    passkey: passkeyCount > 0,
    emailCode: !passkeyRequired && options.canSendCodes && user.emailAddress !== null,
    phoneCode: !passkeyRequired && options.canSendCodes && user.phoneNumber !== null,
    oauthProviders: options.enabledOAuthProviders.filter(
      (provider) =>
        !passkeyRequired && oauthAccounts.some((oauthAccount) => oauthAccount.provider === provider)
    )
  }
}

export function getIdentityErrorRedirect(errorCode: string): string | null {
  if (errorCode === "invalid_auth_session_token") {
    alert("Your session has expired.")
    return "/sign-in"
  }

  if (
    errorCode === "invalid_identity_verification_session_token" ||
    errorCode === "invalid_application_action_session_token" ||
    errorCode === "session_mismatch"
  ) {
    alert("Your session has expired.")
    return "/account"
  }

  return null
}
