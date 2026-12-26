import {
  type ActionName,
  type ActionOption,
  actionAuthMethods,
  actionOptions
} from "./action_definitions"
import type { SharedServer } from "./server"

// What each one needs in createAuth. A setting can be there but false or empty, so naming it isn't
// enough.
const optionRequirements: Record<ActionOption, string> = {
  emailAddress: "emailAddress",
  phoneNumber: "phoneNumber",
  username: "username",
  passkeyOnly: "passkey.allowPasskeyOnly set to true",
  recoveryCodes: "password.twoFactor, or passkey turned on with allowPasskeyOnly set to true,",
  signupEmailAddress: "emailAddress",
  signupPhoneNumber: "phoneNumber",
  signinEmailCode: "signinCode.sendSigninEmailCode with emailAddress",
  signinPhoneCode: "signinCode.sendSigninPhoneCode with phoneNumber",
  passwordResetEmailCode: "password.sendPasswordResetEmailCodeEmail with emailAddress",
  passwordResetPhoneCode: "password.sendPasswordResetPhoneCode with phoneNumber",
  identityVerification: "password.twoFactor, or passkey, signinCode or oauth turned on,",
  identityVerificationEmailCode:
    "emailAddress.sendIdentityVerificationEmailCode, and password.twoFactor or passkey, signinCode or oauth turned on,",
  identityVerificationPhoneCode:
    "phoneNumber.sendIdentityVerificationPhoneCode, and password.twoFactor or passkey, signinCode or oauth turned on,",
  twoFactor: "password.twoFactor",
  twoFactorEmailCode: "password.twoFactor.sendTwoFactorEmailCode",
  twoFactorPhoneCode: "password.twoFactor.sendTwoFactorPhoneCode",
  twoFactorTOTP: "password.twoFactor.totp",
  allowRememberDevice: "password.twoFactor.allowRememberDevice set to true",
  twoFactorRegistration: "password and password.twoFactor turned on",
  twoFactorRegistrationEmailCode:
    "password and password.twoFactor turned on with sendTwoFactorEmailCode",
  twoFactorRegistrationPhoneCode:
    "password and password.twoFactor turned on with sendTwoFactorPhoneCode",
  twoFactorRegistrationTOTP: "password and password.twoFactor turned on with totp",
  applicationActions: "at least one action name added to applicationActions",
  accountSwitching: "session.accountSwitching set to true"
}

// These are also off while their method is, even if the app has everything else they need.
const onlyNeedsMethod: Partial<Record<ActionOption, (server: SharedServer) => boolean>> = {
  passkeyOnly: (server) => server.passkeyOnlyTables,
  signupEmailAddress: (server) => server.emailAddress,
  signupPhoneNumber: (server) => server.phoneNumber,
  signinEmailCode: (server) => Boolean(server.emails.sendSigninEmailCode),
  signinPhoneCode: (server) => Boolean(server.phoneMessages.sendSigninPhoneCode),
  passwordResetEmailCode: (server) => Boolean(server.emails.sendPasswordResetEmailCodeEmail),
  passwordResetPhoneCode: (server) => Boolean(server.phoneMessages.sendPasswordResetPhoneCode)
}

// With only sign-in codes, signing up also needs the function that sends them. An app that has the
// identifier but not the function shouldn't be told to add the identifier.
function getMissingSignupSenders(server: SharedServer, options: readonly ActionOption[]): string[] {
  const senders: string[] = []

  if (options.includes("signupEmailAddress") && server.emailAddress) {
    senders.push("signinCode.sendSigninEmailCode")
  }

  if (options.includes("signupPhoneNumber") && server.phoneNumber) {
    senders.push("signinCode.sendSigninPhoneCode")
  }

  return senders
}

/** Why the app's setup doesn't have an action, or null if it does. */
export function getDisabledReason(server: SharedServer, actionName: ActionName): string | null {
  const authMethods = actionAuthMethods[actionName]
  const options = actionOptions[actionName]

  // An action needs one of its methods and one of its options.
  const methodIsOff =
    authMethods?.some((authMethod) => server.enabledAuthMethods[authMethod]) === false

  const optionIsOff = options?.some((option) => server[option]) === false

  const methodReason = methodIsOff
    ? authMethods.length === 1
      ? `${authMethods[0]} isn't turned on`
      : `none of ${authMethods.slice(0, -1).join(", ")} and ${authMethods.at(-1)} is turned on`
    : null

  if (
    !optionIsOff ||
    (methodIsOff && options.some((option) => onlyNeedsMethod[option]?.(server)))
  ) {
    return methodReason
  }

  const missingSenders = getMissingSignupSenders(server, options)

  const requirements = (
    missingSenders.length > 0 ? missingSenders : options.map((option) => optionRequirements[option])
  ).join(" or ")

  return methodReason === null
    ? `it needs ${requirements} in createAuth`
    : `${methodReason}, and it also needs ${requirements} in createAuth`
}
