import type { TwoFactorMethod, User } from "@auth-ts/auth"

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
  session_deletion: "/sign-out-devices/confirm",
  two_factor_registration: "/set-up-two-factor",
  two_factor_deletion: "/turn-off-two-factor/confirm",
  // This app only has one action of its own. With more, each needs its own page.
  application_action: "/export-data/confirm",
  account_deletion: "/delete-account/confirm"
}

const passwordVerificationPaths: Record<string, string> = {
  password_update: "/update-password/verify-password",
  email_address_update: "/update-email-address/verify-password",
  phone_number_update: "/update-phone-number/verify-password",
  username_update: "/update-username/verify-password",
  session_deletion: "/sign-out-devices/verify-password",
  application_action: "/export-data/verify-password",
  account_deletion: "/delete-account/verify-password"
}

// A password on its own only works for the changes in passwordVerificationPaths. With two-step
// verification it works for every change, followed by any of the methods in twoFactorMethods.
export function getIdentityVerificationMethods(options: {
  user: User
  verifyingAction?: string
  userPasswordVerified?: boolean
  twoFactorMethods?: TwoFactorMethod[]
  passkeyCount: number
  oauthAccounts: { provider: string }[]
  enabledOAuthProviders: string[]
  canSendCodes: boolean
}): {
  passkey: boolean
  passwordVerificationPath: string | undefined
  totp: boolean
  emailCode: boolean
  phoneCode: boolean
  recoveryCode: boolean
  oauthProviders: string[]
} {
  const { user, verifyingAction, userPasswordVerified, passkeyCount, oauthAccounts } = options
  const twoFactorMethods = options.twoFactorMethods ?? []
  const passkeyRequired = user.passkeyOnly || verifyingAction === "passkey_only_update"

  const secondStep = userPasswordVerified === true

  if (
    user.twoFactorEnabled &&
    !passkeyRequired &&
    (verifyingAction !== "password_update" || secondStep)
  ) {
    return {
      passkey: passkeyCount > 0 && verifyingAction !== "password_update",
      passwordVerificationPath: secondStep ? undefined : "/verify-identity/verify-password",
      totp: secondStep && twoFactorMethods.includes("totp"),
      emailCode: secondStep && twoFactorMethods.includes("email_code"),
      phoneCode: secondStep && twoFactorMethods.includes("phone_code"),
      recoveryCode: secondStep,
      oauthProviders: []
    }
  }

  return {
    passkey: passkeyCount > 0,
    passwordVerificationPath:
      passkeyRequired || !options.canSendCodes || verifyingAction === undefined
        ? undefined
        : user.twoFactorEnabled
          ? "/verify-identity/verify-password"
          : passwordVerificationPaths[verifyingAction],
    totp: false,
    emailCode: !passkeyRequired && options.canSendCodes && user.emailAddress !== null,
    phoneCode: !passkeyRequired && options.canSendCodes && user.phoneNumber !== null,
    recoveryCode: false,
    oauthProviders: options.enabledOAuthProviders.filter(
      (provider) =>
        !passkeyRequired && oauthAccounts.some((oauthAccount) => oauthAccount.provider === provider)
    )
  }
}

export function getIdentityErrorRedirect(errorCode: string): string | null {
  if (errorCode === "invalid_session_token") {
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
