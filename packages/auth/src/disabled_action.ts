import { type ActionName, type ActionOption, actionRules } from "./action_definitions"
import type { SharedServer } from "./server"

// What each one needs in createAuth. A setting can be there but false or empty, so naming it isn't
// enough.
const optionRequirements: Record<ActionOption, string | ((server: SharedServer) => string)> = {
  emailAddress: "emailAddress",
  phoneNumber: "phoneNumber",
  username: "username turned on",
  passkeyOnly: "passkey.allowPasskeyOnly set to true",
  recoveryCodes: "password.twoFactor, or passkey turned on with allowPasskeyOnly set to true,",
  signupEmailAddress: "emailAddress",
  signupPhoneNumber: "phoneNumber",
  // These are on for everything the app has, until it chooses some of them.
  signinEmailCode: (server) =>
    server.emailAddress ? "signinCode.emailAddress set to true" : "emailAddress",
  signinPhoneCode: (server) =>
    server.phoneNumber ? "signinCode.phoneNumber set to true" : "phoneNumber",
  passwordResetEmailCode: (server) =>
    server.emailAddress ? "password.reset turned on with emailAddress" : "emailAddress",
  passwordResetPhoneCode: (server) =>
    server.phoneNumber ? "password.reset turned on with phoneNumber" : "phoneNumber",
  identityVerification: "password.twoFactor, or passkey, signinCode or oauth turned on,",
  // Also on for everything the app has, until password.twoFactor.identityVerification chooses.
  identityVerificationEmailCode: (server) =>
    server.emailAddress && server.twoFactor
      ? "password.twoFactor.identityVerification turned on with emailAddress, or passkey, signinCode or oauth turned on,"
      : "emailAddress, and password.twoFactor, or passkey, signinCode or oauth turned on,",
  identityVerificationPhoneCode: (server) =>
    server.phoneNumber && server.twoFactor
      ? "password.twoFactor.identityVerification turned on with phoneNumber, or passkey, signinCode or oauth turned on,"
      : "phoneNumber, and password.twoFactor, or passkey, signinCode or oauth turned on,",
  twoFactor: "password.twoFactor",
  twoFactorEmailCode: "password.twoFactor.emailAddress set to true",
  twoFactorPhoneCode: "password.twoFactor.phoneNumber set to true",
  twoFactorTOTP: "password.twoFactor.totp",
  allowRememberDevice: "password.twoFactor.allowRememberDevice set to true",
  twoFactorRegistration: "password and password.twoFactor turned on",
  twoFactorRegistrationEmailCode:
    "password and password.twoFactor turned on with emailAddress set to true",
  twoFactorRegistrationPhoneCode:
    "password and password.twoFactor turned on with phoneNumber set to true",
  twoFactorRegistrationTOTP: "password and password.twoFactor turned on with totp",
  applicationActions: "at least one action name added to applicationActions",
  accountSwitching: "session.accountSwitching set to true"
}

// These are also off while their method is, even if the app has everything else they need.
const onlyNeedsMethod: Partial<Record<ActionOption, (server: SharedServer) => boolean>> = {
  passkeyOnly: (server) => server.passkeyOnlyTables,
  signupEmailAddress: (server) => server.emailAddress,
  signupPhoneNumber: (server) => server.phoneNumber,
  signinEmailCode: (server) => server.signinCodeChannels.emailAddress,
  signinPhoneCode: (server) => server.signinCodeChannels.phoneNumber,
  passwordResetEmailCode: (server) => server.passwordResetChannels.emailAddress,
  passwordResetPhoneCode: (server) => server.passwordResetChannels.phoneNumber
}

// With only sign-in codes, signing up also needs them for that identifier. An app that has the
// identifier but didn't choose it shouldn't be told to add it.
function getMissingSigninCodes(server: SharedServer, options: readonly ActionOption[]): string[] {
  const signinCodes: string[] = []

  if (options.includes("signupEmailAddress") && server.emailAddress) {
    signinCodes.push("signinCode.emailAddress set to true")
  }

  if (options.includes("signupPhoneNumber") && server.phoneNumber) {
    signinCodes.push("signinCode.phoneNumber set to true")
  }

  return signinCodes
}

/** Why the app's setup doesn't have an action, or null if it does. */
export function getDisabledReason(server: SharedServer, actionName: ActionName): string | null {
  const { methods, options } = actionRules[actionName]

  // An action needs one of its methods and one of its options.
  const methodIsOff = methods?.some((method) => server.enabledAuthMethods[method]) === false

  const optionIsOff = options?.some((option) => server[option]) === false

  const methodReason = methodIsOff
    ? methods.length === 1
      ? `${methods[0]} isn't turned on`
      : `none of ${methods.slice(0, -1).join(", ")} and ${methods.at(-1)} is turned on`
    : null

  if (
    !optionIsOff ||
    (methodIsOff && options.some((option) => onlyNeedsMethod[option]?.(server)))
  ) {
    return methodReason
  }

  const missingSigninCodes = getMissingSigninCodes(server, options)

  const requirements = (
    missingSigninCodes.length > 0
      ? missingSigninCodes
      : options.map((option) => {
          const requirement = optionRequirements[option]
          return typeof requirement === "string" ? requirement : requirement(server)
        })
  ).join(" or ")

  return methodReason === null
    ? `it needs ${requirements} in createAuth`
    : `${methodReason}, and it also needs ${requirements} in createAuth`
}
