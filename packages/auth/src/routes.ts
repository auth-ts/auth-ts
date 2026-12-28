import { decodeBase64 } from "@oslojs/encoding"
import {
  type ActionInputKey,
  type ActionName,
  type ActionValues as ActionValuesOf,
  type SessionTokenKey,
  actionRules,
  getSessionIdKey,
  sessionTokenCookieNames,
  type AccountIdentifier,
  type UserIdentifier
} from "./action_definitions"
import {
  type ActionResult,
  cancelAccountDeletionAction,
  cancelEmailAddressUpdateAction,
  cancelEmailCodeSigninAction,
  cancelIdentityVerificationAction,
  cancelPasskeyDeletionAction,
  cancelPasskeyRegistrationAction,
  cancelPasskeySigninAction,
  cancelPasswordResetAction,
  cancelPasswordUpdateSessionAction,
  cancelSignupAction,
  completeSignupWithoutPasskeyRegistrationAction,
  confirmAccountDeletionAction,
  confirmPasskeyDeletionAction,
  getWebauthnCredentialIdsAction,
  issueIdentityVerificationEmailCodeAction,
  revokeIdentityVerificationEmailCodeAction,
  sendEmailAddressUpdateNewEmailAddressVerificationCodeAction,
  sendSignupEmailAddressVerificationCodeAction,
  setEmailAddressUpdateNewEmailAddressAction,
  setPasskeyRegistrationPasskeyNameAction,
  setPasskeyRegistrationPasskeyWebauthnCredentialAction,
  setPasswordResetNewPasswordAction,
  setPasswordUpdateSessionNewPasswordAction,
  setSignupPasskeyNameAction,
  setSignupPasskeyWebauthnCredentialAction,
  setSignupPasswordAction,
  signInAction,
  signOutAction,
  signOutAllDevicesAction,
  startAccountDeletionAction,
  startEmailAddressUpdateAction,
  startEmailCodeSigninAction,
  startPasskeyDeletionAction,
  startPasskeyRegistrationAction,
  startPasskeySigninAction,
  startPasswordResetAction,
  startPasswordUpdateSessionAction,
  startSignupAction,
  verifyAccountDeletionUserPasswordAction,
  verifyEmailAddressUpdateNewEmailAddressVerificationCodeAction,
  verifyEmailAddressUpdateUserPasswordAction,
  verifyEmailCodeSigninEmailCodeAction,
  verifyIdentityVerificationEmailCodeAction,
  verifyIdentityVerificationPasskeyWebauthnSignatureAction,
  verifyPasskeySigninWebauthnSignatureAction,
  verifyPasswordResetEmailCodeAction,
  verifyPasswordUpdateSessionUserPasswordAction,
  verifySignupEmailAddressVerificationCodeAction
} from "./actions"
import {
  cancelSessionDeletionAction,
  confirmSessionDeletionAction,
  startSessionDeletionAction,
  verifySessionDeletionUserPasswordAction
} from "./session_deletion_actions"
import {
  cancelUsernameUpdateAction,
  setUsernameUpdateNewUsernameAction,
  startUsernameUpdateAction,
  verifyUsernameUpdateUserPasswordAction
} from "./username_update_actions"
import {
  cancelPasskeyOnlyUpdateAction,
  confirmPasskeyOnlyUpdateAction,
  renamePasskeyAction,
  startPasskeyOnlyUpdateAction
} from "./passkey_only_update_actions"
import {
  cancelRecoveryCodeGenerationAction,
  confirmRecoveryCodeGenerationAction,
  startRecoveryCodeGenerationAction
} from "./recovery_code_generation_actions"
import {
  cancelAccountRecoveryAction,
  setAccountRecoveryPasskeyNameAction,
  setAccountRecoveryPasskeyWebauthnCredentialAction,
  startAccountRecoveryAction,
  verifyAccountRecoveryPasskeyWebauthnSignatureAction
} from "./account_recovery_actions"
import {
  cancelTwoFactorVerificationAction,
  issueTwoFactorVerificationEmailCodeAction,
  issueTwoFactorVerificationPhoneCodeAction,
  verifyTwoFactorVerificationEmailCodeAction,
  verifyTwoFactorVerificationPhoneCodeAction,
  verifyTwoFactorVerificationTOTPAction,
  verifyTwoFactorVerificationRecoveryCodeAction
} from "./two_factor_verification_actions"
import {
  verifyIdentityVerificationUserPasswordAction,
  verifyIdentityVerificationTOTPAction,
  verifyIdentityVerificationRecoveryCodeAction
} from "./two_factor_identity_verification_actions"
import {
  startTwoFactorRegistrationAction,
  cancelTwoFactorRegistrationAction,
  issueTwoFactorRegistrationTOTPKeyAction,
  issueTwoFactorRegistrationEmailCodeAction,
  issueTwoFactorRegistrationPhoneCodeAction,
  verifyTwoFactorRegistrationTOTPAction,
  verifyTwoFactorRegistrationEmailCodeAction,
  verifyTwoFactorRegistrationPhoneCodeAction
} from "./two_factor_registration_actions"
import {
  startTwoFactorDeletionAction,
  cancelTwoFactorDeletionAction,
  confirmTwoFactorDeletionAction
} from "./two_factor_deletion_actions"
import { cancelApplicationAction, verifyApplicationActionUserPassword } from "./application_actions"
import {
  logActionErrorResult,
  logActionInternalError,
  logActionRejected,
  logActionSuccessResult,
  logRequestRejected,
  logRouteInternalError
} from "./logging"
import {
  getActionSessionTokens,
  getSessionId,
  getServerCookie,
  isSessionTokenKey,
  setSessionTokenCookies
} from "./cookies"
import {
  startOAuthSigninAction,
  cancelOAuthSigninAction,
  issueIdentityVerificationOAuthAuthorizationURLAction,
  startOAuthAccountConnectionAction,
  cancelOAuthAccountConnectionAction,
  issueOAuthAccountConnectionAuthorizationURLAction,
  startOAuthAccountDisconnectionAction,
  cancelOAuthAccountDisconnectionAction,
  confirmOAuthAccountDisconnectionAction
} from "./oauth_actions"
import {
  startPhoneNumberSignupAction,
  sendSignupPhoneNumberVerificationCodeAction,
  verifySignupPhoneNumberVerificationCodeAction,
  signInWithPhoneNumberAction,
  startPhoneCodeSigninAction,
  cancelPhoneCodeSigninAction,
  verifyPhoneCodeSigninPhoneCodeAction,
  issueIdentityVerificationPhoneCodeAction,
  revokeIdentityVerificationPhoneCodeAction,
  verifyIdentityVerificationPhoneCodeAction,
  startPhoneNumberUpdateAction,
  cancelPhoneNumberUpdateAction,
  verifyPhoneNumberUpdateUserPasswordAction,
  setPhoneNumberUpdateNewPhoneNumberAction,
  sendPhoneNumberUpdateNewPhoneNumberVerificationCodeAction,
  verifyPhoneNumberUpdateNewPhoneNumberVerificationCodeAction,
  startPhoneNumberPasswordResetAction,
  verifyPasswordResetPhoneCodeAction
} from "./phone_number_actions"
import {
  checkUsernameAvailabilityAction,
  setUsernameAction,
  signInWithUsernameAction,
  startUsernamePasswordResetAction
} from "./username_actions"
import {
  signOutAllAccountsAction,
  signOutDeviceSessionAction,
  switchAccountAction
} from "./device_session_actions"
import { getRequestSessionToken, InvalidSessionTokenError } from "./session"
import { createOpenIDConfiguration, getJWKS, hasPublicJWKs } from "./session_jwt"
import { getDisabledReason } from "./disabled_action"
import { InvalidActionValuesError } from "./errors"
import { handleOAuthCallback } from "./oauth_callback"
import { generateLongItemId } from "./random"
import { getClientIPAddressRateLimitKey } from "./ratelimit"
import { checkRemovedConfiguration } from "./removed_configuration"
import { isTemporarySessionToken } from "./session_token"
import {
  type ActionServer,
  bindActionContext,
  createServer,
  getClientIPAddress,
  getTrustedOrigin,
  isTrustedRequest,
  type Server,
  type SharedServer
} from "./server"

function describeIdentifiers(options: {
  emailAddress: boolean
  phoneNumber: boolean
  username?: boolean
}): string {
  const identifiers = (["emailAddress", "phoneNumber", "username"] as const).filter(
    (identifier) => options[identifier]
  )

  return identifiers.length === 1
    ? `it takes only ${identifiers[0]}, as a string`
    : `it takes only one of ${identifiers.join(", ")}, as a string`
}

// Another tab started a new one, so this isn't what the page shows.
class ReplacedSessionError extends Error {
  constructor() {
    super("the session in the cookie isn't the one the page shows")
  }
}

class ActionValues<A extends ActionName> {
  readonly sessionTokenKeys: SessionTokenKey[] = []
  private object: Record<string, unknown>
  private server: Server
  private pageSessionId: string | undefined

  constructor(object: Record<string, unknown>, server: Server, pageSessionId: string | undefined) {
    this.object = object
    this.server = server
    this.pageSessionId = pageSessionId
  }

  private getOwn(key: string): unknown {
    return Object.hasOwn(this.object, key) ? this.object[key] : undefined
  }

  getSessionToken(key: keyof ActionValuesOf<A> & SessionTokenKey): string {
    if (key !== "sessionToken") {
      const sessionToken = getServerCookie(this.server, sessionTokenCookieNames[key]) ?? ""
      this.checkSessionId(key, sessionToken)
      this.sessionTokenKeys.push(key)

      // The next steps of a sign-in keep the choice made at the start.
      if (isTemporarySessionToken(sessionToken)) {
        this.server.rememberMe = false
      }

      return sessionToken
    }

    const sessionToken = getRequestSessionToken(this.server)

    // The page still shows another account, so none of the cookies are for this request.
    if (this.pageSessionId !== undefined && this.pageSessionId !== getSessionId(sessionToken)) {
      throw new InvalidSessionTokenError()
    }

    this.sessionTokenKeys.push(key)
    return sessionToken ?? ""
  }

  // Before anything reads or changes the session, counts an attempt or ends its cookie. The token still
  // has to be valid afterwards, because the ID proves nothing.
  private checkSessionId(key: SessionTokenKey, sessionToken: string): void {
    const idKey = getSessionIdKey(key)

    if (idKey === null) {
      return
    }

    const pageSessionId = this.getOwn(idKey)

    if (typeof pageSessionId !== "string") {
      throw new InvalidActionValuesError(`${idKey} must be a string`)
    }

    const sessionId = getSessionId(sessionToken)

    // Without a usable cookie, the action returns its own error.
    if (sessionId !== null && sessionId !== pageSessionId) {
      throw new ReplacedSessionError()
    }
  }

  getSignOutSessionId(): string | null {
    const sessionId = this.getOwn("sessionId")

    if (sessionId === undefined) {
      return null
    }

    if (typeof sessionId !== "string") {
      throw new InvalidActionValuesError("sessionId must be a string")
    }

    // Without account switching, this would sign out the wrong session.
    if (!this.server.accountSwitching) {
      throw new InvalidActionValuesError(
        "sessionId needs session.accountSwitching set to true in createAuth"
      )
    }

    return sessionId
  }

  getString(key: ActionInputKey<A>): string {
    const value = this.getOwn(key)

    if (typeof value !== "string") {
      throw new InvalidActionValuesError(`${key} must be a string`)
    }

    return value
  }

  getStringOrNull(key: ActionInputKey<A>): string | null {
    const value = this.getOwn(key)

    if (value !== null && typeof value !== "string") {
      throw new InvalidActionValuesError(`${key} must be a string or null`)
    }

    return value
  }

  getStringOrDefault(key: ActionInputKey<A>, defaultValue: string): string {
    return this.getOwn(key) === undefined ? defaultValue : this.getString(key)
  }

  getUserIdentifier(options: { emailAddress: boolean; phoneNumber: boolean }): UserIdentifier {
    const emailAddress = this.getOwn("emailAddress")
    const phoneNumber = this.getOwn("phoneNumber")

    if (options.emailAddress && typeof emailAddress === "string" && phoneNumber === undefined) {
      return { emailAddress }
    }

    if (options.phoneNumber && typeof phoneNumber === "string" && emailAddress === undefined) {
      return { phoneNumber }
    }

    throw new InvalidActionValuesError(describeIdentifiers(options))
  }

  getAccountIdentifier(options: {
    emailAddress: boolean
    phoneNumber: boolean
    username: boolean
  }): AccountIdentifier {
    const emailAddress = this.getOwn("emailAddress")
    const phoneNumber = this.getOwn("phoneNumber")
    const username = this.getOwn("username")

    if (username === undefined) {
      return this.getUserIdentifier(options)
    }

    if (
      options.username &&
      typeof username === "string" &&
      emailAddress === undefined &&
      phoneNumber === undefined
    ) {
      return { username }
    }

    throw new InvalidActionValuesError(describeIdentifiers(options))
  }

  getTargetSessionId(): string | null {
    const sessionId = this.getOwn("sessionId")
    const allOtherDevices = this.getOwn("allOtherDevices")

    if (typeof sessionId === "string" && allOtherDevices === undefined) {
      return sessionId
    }

    if (allOtherDevices === true && sessionId === undefined) {
      return null
    }

    throw new InvalidActionValuesError("it needs either sessionId or allOtherDevices: true")
  }

  getBoolean(key: ActionInputKey<A>): boolean {
    const value = this.getOwn(key)

    if (typeof value !== "boolean") {
      throw new InvalidActionValuesError(`${key} must be true or false`)
    }

    return value
  }

  getBooleanOrDefault(key: ActionInputKey<A>, defaultValue: boolean): boolean {
    return this.getOwn(key) === undefined ? defaultValue : this.getBoolean(key)
  }

  getBase64(key: ActionInputKey<A>): Uint8Array {
    try {
      return decodeBase64(this.getString(key))
    } catch {
      throw new InvalidActionValuesError(`${key} must be a Base64 string`)
    }
  }

  getBase64OrNull(key: ActionInputKey<A>): Uint8Array | null {
    return this.getOwn(key) === undefined ? null : this.getBase64(key)
  }
}

/** Each entry reads the inputs of its own action, and returns its values or one of its errors. */
export type ActionHandlers = {
  readonly [A in ActionName]: (
    server: ActionServer,
    actionValues: ActionValues<A>,
    requestId: string,
    clientIPAddress: string
  ) => Promise<ActionResult<A>>
}

const actionHandlers: ActionHandlers = {
  start_signup: (server, actionValues, requestId, clientIPAddress) => {
    const { emailAddress, phoneNumber } = actionValues.getUserIdentifier({
      emailAddress: server.signupEmailAddress,
      phoneNumber: server.signupPhoneNumber
    })

    server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)

    return phoneNumber === undefined
      ? startSignupAction(server, requestId, clientIPAddress, emailAddress)
      : startPhoneNumberSignupAction(server, requestId, clientIPAddress, phoneNumber)
  },
  cancel_signup: (server, actionValues) => {
    const signupSessionToken = actionValues.getSessionToken("signupSessionToken")
    return cancelSignupAction(server, signupSessionToken)
  },
  send_signup_email_address_verification_code: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const signupSessionToken = actionValues.getSessionToken("signupSessionToken")

    return sendSignupEmailAddressVerificationCodeAction(
      server,
      requestId,
      clientIPAddress,
      signupSessionToken
    )
  },
  verify_signup_email_address_verification_code: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const signupSessionToken = actionValues.getSessionToken("signupSessionToken")
    const verificationCode = actionValues.getString("verificationCode")

    return verifySignupEmailAddressVerificationCodeAction(
      server,
      requestId,
      clientIPAddress,
      signupSessionToken,
      verificationCode
    )
  },
  send_signup_phone_number_verification_code: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const signupSessionToken = actionValues.getSessionToken("signupSessionToken")

    return sendSignupPhoneNumberVerificationCodeAction(
      server,
      requestId,
      clientIPAddress,
      signupSessionToken
    )
  },
  verify_signup_phone_number_verification_code: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const signupSessionToken = actionValues.getSessionToken("signupSessionToken")
    const verificationCode = actionValues.getString("verificationCode")

    return verifySignupPhoneNumberVerificationCodeAction(
      server,
      requestId,
      clientIPAddress,
      signupSessionToken,
      verificationCode
    )
  },
  set_signup_password: (server, actionValues, requestId, clientIPAddress) => {
    const signupSessionToken = actionValues.getSessionToken("signupSessionToken")
    const password = actionValues.getString("password")

    return setSignupPasswordAction(server, requestId, clientIPAddress, signupSessionToken, password)
  },
  complete_signup_without_passkey_registration: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const signupSessionToken = actionValues.getSessionToken("signupSessionToken")

    return completeSignupWithoutPasskeyRegistrationAction(
      server,
      requestId,
      clientIPAddress,
      signupSessionToken
    )
  },
  set_signup_passkey_webauthn_credential: (server, actionValues) => {
    const signupSessionToken = actionValues.getSessionToken("signupSessionToken")
    const webauthnAuthenticatorData = actionValues.getBase64("webauthnAuthenticatorData")
    const webauthnClientDataJSON = actionValues.getBase64("webauthnClientDataJSON")

    return setSignupPasskeyWebauthnCredentialAction(
      server,
      signupSessionToken,
      webauthnAuthenticatorData,
      webauthnClientDataJSON
    )
  },
  set_signup_passkey_name: (server, actionValues, requestId, clientIPAddress) => {
    const signupSessionToken = actionValues.getSessionToken("signupSessionToken")
    const passkeyName = actionValues.getString("passkeyName")

    return setSignupPasskeyNameAction(
      server,
      requestId,
      clientIPAddress,
      signupSessionToken,
      passkeyName
    )
  },
  sign_in: (server, actionValues, requestId, clientIPAddress) => {
    const identifier = actionValues.getAccountIdentifier(server)
    const password = actionValues.getString("password")
    server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)

    if (identifier.username !== undefined) {
      return signInWithUsernameAction(
        server,
        requestId,
        clientIPAddress,
        identifier.username,
        password
      )
    } else if (identifier.phoneNumber !== undefined) {
      return signInWithPhoneNumberAction(
        server,
        requestId,
        clientIPAddress,
        identifier.phoneNumber,
        password
      )
    } else {
      return signInAction(server, requestId, clientIPAddress, identifier.emailAddress, password)
    }
  },
  check_username_availability: (server, actionValues) => {
    const username = actionValues.getString("username")

    return checkUsernameAvailabilityAction(server, username)
  },
  set_username: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const username = actionValues.getString("username")

    return setUsernameAction(server, requestId, clientIPAddress, sessionToken, username)
  },
  sign_out: (server, actionValues) => {
    const sessionId = actionValues.getSignOutSessionId()
    const forgetDevice = actionValues.getBooleanOrDefault("forgetDevice", false)

    return sessionId === null
      ? signOutAction(server, actionValues.getSessionToken("sessionToken"), forgetDevice)
      : signOutDeviceSessionAction(server, sessionId, forgetDevice)
  },
  sign_out_all_devices: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    return signOutAllDevicesAction(server, sessionToken)
  },
  switch_account: (server, actionValues) => {
    const sessionId = actionValues.getString("sessionId")
    return switchAccountAction(server, sessionId)
  },
  sign_out_all_accounts: (server) => {
    return signOutAllAccountsAction(server)
  },
  start_email_code_signin: (server, actionValues, requestId, clientIPAddress) => {
    const emailAddress = actionValues.getString("emailAddress")
    server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)
    return startEmailCodeSigninAction(server, requestId, clientIPAddress, emailAddress)
  },
  cancel_email_code_signin: (server, actionValues) => {
    const emailCodeSigninSessionToken = actionValues.getSessionToken("emailCodeSigninSessionToken")

    return cancelEmailCodeSigninAction(server, emailCodeSigninSessionToken)
  },
  verify_email_code_signin_email_code: (server, actionValues, requestId, clientIPAddress) => {
    const emailCodeSigninSessionToken = actionValues.getSessionToken("emailCodeSigninSessionToken")

    const emailCode = actionValues.getString("emailCode")

    return verifyEmailCodeSigninEmailCodeAction(
      server,
      requestId,
      clientIPAddress,
      emailCodeSigninSessionToken,
      emailCode
    )
  },
  start_phone_code_signin: (server, actionValues, requestId, clientIPAddress) => {
    const phoneNumber = actionValues.getString("phoneNumber")
    server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)
    return startPhoneCodeSigninAction(server, requestId, clientIPAddress, phoneNumber)
  },
  cancel_phone_code_signin: (server, actionValues) => {
    const phoneCodeSigninSessionToken = actionValues.getSessionToken("phoneCodeSigninSessionToken")

    return cancelPhoneCodeSigninAction(server, phoneCodeSigninSessionToken)
  },
  verify_phone_code_signin_phone_code: (server, actionValues, requestId, clientIPAddress) => {
    const phoneCodeSigninSessionToken = actionValues.getSessionToken("phoneCodeSigninSessionToken")

    const phoneCode = actionValues.getString("phoneCode")

    return verifyPhoneCodeSigninPhoneCodeAction(
      server,
      requestId,
      clientIPAddress,
      phoneCodeSigninSessionToken,
      phoneCode
    )
  },
  start_passkey_signin: (server, _actionValues, requestId, clientIPAddress) => {
    return startPasskeySigninAction(server, requestId, clientIPAddress)
  },
  cancel_passkey_signin: (server, actionValues) => {
    const passkeySigninAttemptId = actionValues.getString("passkeySigninAttemptId")

    return cancelPasskeySigninAction(server, passkeySigninAttemptId)
  },
  verify_passkey_signin_webauthn_signature: (server, actionValues, requestId, clientIPAddress) => {
    const passkeySigninAttemptId = actionValues.getString("passkeySigninAttemptId")
    const webauthnCredentialId = actionValues.getBase64("webauthnCredentialId")
    const webauthnAuthenticatorData = actionValues.getBase64("webauthnAuthenticatorData")
    const webauthnClientDataJSON = actionValues.getBase64("webauthnClientDataJSON")
    const webauthnSignature = actionValues.getBase64("webauthnSignature")

    // The browser always has one here. With a user ID, it was optional from the start.
    const webauthnUserHandle = server.webauthnUserHandles
      ? actionValues.getBase64("webauthnUserHandle")
      : actionValues.getBase64OrNull("webauthnUserHandle")

    server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)

    return verifyPasskeySigninWebauthnSignatureAction(
      server,
      requestId,
      clientIPAddress,
      passkeySigninAttemptId,
      webauthnCredentialId,
      webauthnAuthenticatorData,
      webauthnClientDataJSON,
      webauthnSignature,
      webauthnUserHandle
    )
  },
  get_webauthn_credential_ids: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    return getWebauthnCredentialIdsAction(server, sessionToken)
  },
  cancel_identity_verification: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const identityVerificationSessionToken = actionValues.getSessionToken(
      "identityVerificationSessionToken"
    )

    return cancelIdentityVerificationAction(server, sessionToken, identityVerificationSessionToken)
  },
  verify_identity_verification_passkey_webauthn_signature: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const webauthnCredentialId = actionValues.getBase64("webauthnCredentialId")
    const webauthnAuthenticatorData = actionValues.getBase64("webauthnAuthenticatorData")
    const webauthnClientDataJSON = actionValues.getBase64("webauthnClientDataJSON")
    const webauthnSignature = actionValues.getBase64("webauthnSignature")
    const webauthnUserHandle = actionValues.getBase64OrNull("webauthnUserHandle")

    const identityVerificationSessionToken = actionValues.getSessionToken(
      "identityVerificationSessionToken"
    )

    return verifyIdentityVerificationPasskeyWebauthnSignatureAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      identityVerificationSessionToken,
      webauthnCredentialId,
      webauthnAuthenticatorData,
      webauthnClientDataJSON,
      webauthnSignature,
      webauthnUserHandle
    )
  },
  issue_identity_verification_email_code: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const identityVerificationSessionToken = actionValues.getSessionToken(
      "identityVerificationSessionToken"
    )

    return issueIdentityVerificationEmailCodeAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      identityVerificationSessionToken
    )
  },
  revoke_identity_verification_email_code: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const identityVerificationSessionToken = actionValues.getSessionToken(
      "identityVerificationSessionToken"
    )

    return revokeIdentityVerificationEmailCodeAction(
      server,
      sessionToken,
      identityVerificationSessionToken
    )
  },
  verify_identity_verification_email_code: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const emailCode = actionValues.getString("emailCode")

    const identityVerificationSessionToken = actionValues.getSessionToken(
      "identityVerificationSessionToken"
    )

    return verifyIdentityVerificationEmailCodeAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      identityVerificationSessionToken,
      emailCode
    )
  },
  issue_identity_verification_phone_code: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const identityVerificationSessionToken = actionValues.getSessionToken(
      "identityVerificationSessionToken"
    )

    return issueIdentityVerificationPhoneCodeAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      identityVerificationSessionToken
    )
  },
  revoke_identity_verification_phone_code: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const identityVerificationSessionToken = actionValues.getSessionToken(
      "identityVerificationSessionToken"
    )

    return revokeIdentityVerificationPhoneCodeAction(
      server,
      sessionToken,
      identityVerificationSessionToken
    )
  },
  verify_identity_verification_phone_code: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const phoneCode = actionValues.getString("phoneCode")

    const identityVerificationSessionToken = actionValues.getSessionToken(
      "identityVerificationSessionToken"
    )

    return verifyIdentityVerificationPhoneCodeAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      identityVerificationSessionToken,
      phoneCode
    )
  },
  start_email_address_update: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    return startEmailAddressUpdateAction(server, requestId, clientIPAddress, sessionToken)
  },
  cancel_email_address_update: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const emailAddressUpdateSessionToken = actionValues.getSessionToken(
      "emailAddressUpdateSessionToken"
    )

    return cancelEmailAddressUpdateAction(server, sessionToken, emailAddressUpdateSessionToken)
  },
  verify_email_address_update_user_password: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const password = actionValues.getString("password")

    const emailAddressUpdateSessionToken = actionValues.getSessionToken(
      "emailAddressUpdateSessionToken"
    )

    return verifyEmailAddressUpdateUserPasswordAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      emailAddressUpdateSessionToken,
      password
    )
  },
  set_email_address_update_new_email_address: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const newEmailAddress = actionValues.getStringOrNull("newEmailAddress")

    const emailAddressUpdateSessionToken = actionValues.getSessionToken(
      "emailAddressUpdateSessionToken"
    )

    return setEmailAddressUpdateNewEmailAddressAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      emailAddressUpdateSessionToken,
      newEmailAddress
    )
  },
  send_email_address_update_new_email_address_verification_code: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const emailAddressUpdateSessionToken = actionValues.getSessionToken(
      "emailAddressUpdateSessionToken"
    )

    return sendEmailAddressUpdateNewEmailAddressVerificationCodeAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      emailAddressUpdateSessionToken
    )
  },
  verify_email_address_update_new_email_address_verification_code: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const verificationCode = actionValues.getString("verificationCode")

    const emailAddressUpdateSessionToken = actionValues.getSessionToken(
      "emailAddressUpdateSessionToken"
    )

    return verifyEmailAddressUpdateNewEmailAddressVerificationCodeAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      emailAddressUpdateSessionToken,
      verificationCode
    )
  },
  start_phone_number_update: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    return startPhoneNumberUpdateAction(server, requestId, clientIPAddress, sessionToken)
  },
  cancel_phone_number_update: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
      "phoneNumberUpdateSessionToken"
    )

    return cancelPhoneNumberUpdateAction(server, sessionToken, phoneNumberUpdateSessionToken)
  },
  verify_phone_number_update_user_password: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const password = actionValues.getString("password")

    const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
      "phoneNumberUpdateSessionToken"
    )

    return verifyPhoneNumberUpdateUserPasswordAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      phoneNumberUpdateSessionToken,
      password
    )
  },
  set_phone_number_update_new_phone_number: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const newPhoneNumber = actionValues.getStringOrNull("newPhoneNumber")

    const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
      "phoneNumberUpdateSessionToken"
    )

    return setPhoneNumberUpdateNewPhoneNumberAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      phoneNumberUpdateSessionToken,
      newPhoneNumber
    )
  },
  send_phone_number_update_new_phone_number_verification_code: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
      "phoneNumberUpdateSessionToken"
    )

    return sendPhoneNumberUpdateNewPhoneNumberVerificationCodeAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      phoneNumberUpdateSessionToken
    )
  },
  verify_phone_number_update_new_phone_number_verification_code: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const verificationCode = actionValues.getString("verificationCode")

    const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
      "phoneNumberUpdateSessionToken"
    )

    return verifyPhoneNumberUpdateNewPhoneNumberVerificationCodeAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      phoneNumberUpdateSessionToken,
      verificationCode
    )
  },
  start_passkey_registration: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    return startPasskeyRegistrationAction(server, requestId, clientIPAddress, sessionToken)
  },
  cancel_passkey_registration: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const passkeyRegistrationSessionToken = actionValues.getSessionToken(
      "passkeyRegistrationSessionToken"
    )

    return cancelPasskeyRegistrationAction(server, sessionToken, passkeyRegistrationSessionToken)
  },
  set_passkey_registration_passkey_webauthn_credential: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const passkeyRegistrationSessionToken = actionValues.getSessionToken(
      "passkeyRegistrationSessionToken"
    )

    const webauthnAuthenticatorData = actionValues.getBase64("webauthnAuthenticatorData")
    const webauthnClientDataJSON = actionValues.getBase64("webauthnClientDataJSON")

    return setPasskeyRegistrationPasskeyWebauthnCredentialAction(
      server,
      sessionToken,
      passkeyRegistrationSessionToken,
      webauthnAuthenticatorData,
      webauthnClientDataJSON
    )
  },
  set_passkey_registration_passkey_name: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const passkeyRegistrationSessionToken = actionValues.getSessionToken(
      "passkeyRegistrationSessionToken"
    )

    const passkeyName = actionValues.getString("passkeyName")

    return setPasskeyRegistrationPasskeyNameAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      passkeyRegistrationSessionToken,
      passkeyName
    )
  },
  start_passkey_deletion: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const passkeyId = actionValues.getString("passkeyId")

    return startPasskeyDeletionAction(server, requestId, clientIPAddress, sessionToken, passkeyId)
  },
  cancel_passkey_deletion: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const passkeyDeletionSessionToken = actionValues.getSessionToken("passkeyDeletionSessionToken")

    return cancelPasskeyDeletionAction(server, sessionToken, passkeyDeletionSessionToken)
  },
  confirm_passkey_deletion: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const passkeyDeletionSessionToken = actionValues.getSessionToken("passkeyDeletionSessionToken")

    return confirmPasskeyDeletionAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      passkeyDeletionSessionToken
    )
  },
  start_session_deletion: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const targetSessionId = actionValues.getTargetSessionId()

    return startSessionDeletionAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      targetSessionId
    )
  },
  cancel_session_deletion: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const sessionDeletionSessionToken = actionValues.getSessionToken("sessionDeletionSessionToken")

    return cancelSessionDeletionAction(server, sessionToken, sessionDeletionSessionToken)
  },
  verify_session_deletion_user_password: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const sessionDeletionSessionToken = actionValues.getSessionToken("sessionDeletionSessionToken")

    const password = actionValues.getString("password")

    return verifySessionDeletionUserPasswordAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      sessionDeletionSessionToken,
      password
    )
  },
  confirm_session_deletion: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const sessionDeletionSessionToken = actionValues.getSessionToken("sessionDeletionSessionToken")

    return confirmSessionDeletionAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      sessionDeletionSessionToken
    )
  },
  cancel_application_action: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const applicationActionSessionToken = actionValues.getSessionToken(
      "applicationActionSessionToken"
    )

    const operationId = actionValues.getString("operationId")

    return cancelApplicationAction(server, sessionToken, applicationActionSessionToken, operationId)
  },
  verify_application_action_user_password: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const applicationActionSessionToken = actionValues.getSessionToken(
      "applicationActionSessionToken"
    )

    const operationId = actionValues.getString("operationId")
    const password = actionValues.getString("password")

    return verifyApplicationActionUserPassword(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      applicationActionSessionToken,
      operationId,
      password
    )
  },
  start_account_deletion: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    return startAccountDeletionAction(server, requestId, clientIPAddress, sessionToken)
  },
  cancel_account_deletion: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const accountDeletionSessionToken = actionValues.getSessionToken("accountDeletionSessionToken")

    return cancelAccountDeletionAction(server, sessionToken, accountDeletionSessionToken)
  },
  verify_account_deletion_user_password: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const accountDeletionSessionToken = actionValues.getSessionToken("accountDeletionSessionToken")

    const password = actionValues.getString("password")

    return verifyAccountDeletionUserPasswordAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      accountDeletionSessionToken,
      password
    )
  },
  confirm_account_deletion: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const accountDeletionSessionToken = actionValues.getSessionToken("accountDeletionSessionToken")

    return confirmAccountDeletionAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      accountDeletionSessionToken
    )
  },
  start_password_update: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    return startPasswordUpdateSessionAction(server, requestId, clientIPAddress, sessionToken)
  },
  cancel_password_update: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const passwordUpdateSessionToken = actionValues.getSessionToken("passwordUpdateSessionToken")

    return cancelPasswordUpdateSessionAction(server, sessionToken, passwordUpdateSessionToken)
  },
  verify_password_update_user_password: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const passwordUpdateSessionToken = actionValues.getSessionToken("passwordUpdateSessionToken")
    const password = actionValues.getString("password")

    return verifyPasswordUpdateSessionUserPasswordAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      passwordUpdateSessionToken,
      password
    )
  },
  set_password_update_new_password: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const passwordUpdateSessionToken = actionValues.getSessionToken("passwordUpdateSessionToken")
    const newPassword = actionValues.getStringOrNull("newPassword")

    return setPasswordUpdateSessionNewPasswordAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      passwordUpdateSessionToken,
      newPassword
    )
  },
  start_password_reset: (server, actionValues, requestId, clientIPAddress) => {
    const identifier = actionValues.getAccountIdentifier({
      emailAddress: server.passwordResetEmailCode,
      phoneNumber: server.passwordResetPhoneCode,
      username: server.username
    })

    server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)

    if (identifier.username !== undefined) {
      return startUsernamePasswordResetAction(
        server,
        requestId,
        clientIPAddress,
        identifier.username
      )
    } else if (identifier.phoneNumber !== undefined) {
      return startPhoneNumberPasswordResetAction(
        server,
        requestId,
        clientIPAddress,
        identifier.phoneNumber
      )
    } else {
      return startPasswordResetAction(server, requestId, clientIPAddress, identifier.emailAddress)
    }
  },
  cancel_password_reset: (server, actionValues) => {
    const passwordResetSessionToken = actionValues.getSessionToken("passwordResetSessionToken")

    return cancelPasswordResetAction(server, passwordResetSessionToken)
  },
  verify_password_reset_email_code: (server, actionValues, requestId, clientIPAddress) => {
    const passwordResetSessionToken = actionValues.getSessionToken("passwordResetSessionToken")
    const emailCode = actionValues.getString("emailCode")

    return verifyPasswordResetEmailCodeAction(
      server,
      requestId,
      clientIPAddress,
      passwordResetSessionToken,
      emailCode
    )
  },
  verify_password_reset_phone_code: (server, actionValues, requestId, clientIPAddress) => {
    const passwordResetSessionToken = actionValues.getSessionToken("passwordResetSessionToken")
    const phoneCode = actionValues.getString("phoneCode")

    return verifyPasswordResetPhoneCodeAction(
      server,
      requestId,
      clientIPAddress,
      passwordResetSessionToken,
      phoneCode
    )
  },
  set_password_reset_new_password: (server, actionValues, requestId, clientIPAddress) => {
    const passwordResetSessionToken = actionValues.getSessionToken("passwordResetSessionToken")
    const newPassword = actionValues.getString("newPassword")

    return setPasswordResetNewPasswordAction(
      server,
      requestId,
      clientIPAddress,
      passwordResetSessionToken,
      newPassword
    )
  },
  start_oauth_signin: (server, actionValues, requestId, clientIPAddress) => {
    const provider = actionValues.getString("provider")
    const redirectURL = actionValues.getStringOrDefault("redirectURL", "/")
    const errorURL = actionValues.getStringOrDefault("errorURL", "/")
    server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)

    return startOAuthSigninAction(
      server,
      requestId,
      clientIPAddress,
      provider,
      redirectURL,
      errorURL
    )
  },
  cancel_oauth_signin: (server, actionValues) => {
    const oauthSigninSessionToken = actionValues.getSessionToken("oauthSigninSessionToken")

    return cancelOAuthSigninAction(server, oauthSigninSessionToken)
  },
  issue_identity_verification_oauth_authorization_url: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const identityVerificationSessionToken = actionValues.getSessionToken(
      "identityVerificationSessionToken"
    )

    const provider = actionValues.getString("provider")
    const redirectURL = actionValues.getStringOrDefault("redirectURL", "/")
    const errorURL = actionValues.getStringOrDefault("errorURL", "/")

    return issueIdentityVerificationOAuthAuthorizationURLAction(
      server,
      sessionToken,
      identityVerificationSessionToken,
      provider,
      redirectURL,
      errorURL
    )
  },
  start_oauth_account_connection: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const provider = actionValues.getString("provider")
    const redirectURL = actionValues.getStringOrDefault("redirectURL", "/")
    const errorURL = actionValues.getStringOrDefault("errorURL", "/")

    return startOAuthAccountConnectionAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      provider,
      redirectURL,
      errorURL
    )
  },
  cancel_oauth_account_connection: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const oauthAccountConnectionSessionToken = actionValues.getSessionToken(
      "oauthAccountConnectionSessionToken"
    )

    return cancelOAuthAccountConnectionAction(
      server,
      sessionToken,
      oauthAccountConnectionSessionToken
    )
  },
  issue_oauth_account_connection_authorization_url: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const oauthAccountConnectionSessionToken = actionValues.getSessionToken(
      "oauthAccountConnectionSessionToken"
    )

    return issueOAuthAccountConnectionAuthorizationURLAction(
      server,
      sessionToken,
      oauthAccountConnectionSessionToken
    )
  },
  start_oauth_account_disconnection: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const oauthAccountId = actionValues.getString("oauthAccountId")

    return startOAuthAccountDisconnectionAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      oauthAccountId
    )
  },
  cancel_oauth_account_disconnection: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const oauthAccountDisconnectionSessionToken = actionValues.getSessionToken(
      "oauthAccountDisconnectionSessionToken"
    )

    return cancelOAuthAccountDisconnectionAction(
      server,
      sessionToken,
      oauthAccountDisconnectionSessionToken
    )
  },
  confirm_oauth_account_disconnection: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const oauthAccountDisconnectionSessionToken = actionValues.getSessionToken(
      "oauthAccountDisconnectionSessionToken"
    )

    return confirmOAuthAccountDisconnectionAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      oauthAccountDisconnectionSessionToken
    )
  },
  start_username_update: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    return startUsernameUpdateAction(server, requestId, clientIPAddress, sessionToken)
  },
  cancel_username_update: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const usernameUpdateSessionToken = actionValues.getSessionToken("usernameUpdateSessionToken")

    return cancelUsernameUpdateAction(server, sessionToken, usernameUpdateSessionToken)
  },
  verify_username_update_user_password: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const usernameUpdateSessionToken = actionValues.getSessionToken("usernameUpdateSessionToken")
    const password = actionValues.getString("password")

    return verifyUsernameUpdateUserPasswordAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      usernameUpdateSessionToken,
      password
    )
  },
  set_username_update_new_username: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const usernameUpdateSessionToken = actionValues.getSessionToken("usernameUpdateSessionToken")
    const newUsername = actionValues.getStringOrNull("newUsername")

    return setUsernameUpdateNewUsernameAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      usernameUpdateSessionToken,
      newUsername
    )
  },
  rename_passkey: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const passkeyId = actionValues.getString("passkeyId")
    const passkeyName = actionValues.getString("passkeyName")

    return renamePasskeyAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      passkeyId,
      passkeyName
    )
  },
  start_passkey_only_update: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const passkeyOnly = actionValues.getBoolean("passkeyOnly")

    return startPasskeyOnlyUpdateAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      passkeyOnly
    )
  },
  cancel_passkey_only_update: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const passkeyOnlyUpdateSessionToken = actionValues.getSessionToken(
      "passkeyOnlyUpdateSessionToken"
    )

    return cancelPasskeyOnlyUpdateAction(server, sessionToken, passkeyOnlyUpdateSessionToken)
  },
  confirm_passkey_only_update: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const passkeyOnlyUpdateSessionToken = actionValues.getSessionToken(
      "passkeyOnlyUpdateSessionToken"
    )

    return confirmPasskeyOnlyUpdateAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      passkeyOnlyUpdateSessionToken
    )
  },
  start_recovery_code_generation: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    return startRecoveryCodeGenerationAction(server, requestId, clientIPAddress, sessionToken)
  },
  cancel_recovery_code_generation: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const recoveryCodeGenerationSessionToken = actionValues.getSessionToken(
      "recoveryCodeGenerationSessionToken"
    )

    return cancelRecoveryCodeGenerationAction(
      server,
      sessionToken,
      recoveryCodeGenerationSessionToken
    )
  },
  confirm_recovery_code_generation: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const recoveryCodeGenerationSessionToken = actionValues.getSessionToken(
      "recoveryCodeGenerationSessionToken"
    )

    return confirmRecoveryCodeGenerationAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      recoveryCodeGenerationSessionToken
    )
  },
  start_account_recovery: (server, actionValues, requestId, clientIPAddress) => {
    const recoveryCode = actionValues.getString("recoveryCode")
    server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)

    return startAccountRecoveryAction(server, requestId, clientIPAddress, recoveryCode)
  },
  cancel_account_recovery: (server, actionValues) => {
    const accountRecoverySessionToken = actionValues.getSessionToken("accountRecoverySessionToken")

    return cancelAccountRecoveryAction(server, accountRecoverySessionToken)
  },
  set_account_recovery_passkey_webauthn_credential: (server, actionValues) => {
    const accountRecoverySessionToken = actionValues.getSessionToken("accountRecoverySessionToken")

    const webauthnAuthenticatorData = actionValues.getBase64("webauthnAuthenticatorData")
    const webauthnClientDataJSON = actionValues.getBase64("webauthnClientDataJSON")

    return setAccountRecoveryPasskeyWebauthnCredentialAction(
      server,
      accountRecoverySessionToken,
      webauthnAuthenticatorData,
      webauthnClientDataJSON
    )
  },
  verify_account_recovery_passkey_webauthn_signature: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const accountRecoverySessionToken = actionValues.getSessionToken("accountRecoverySessionToken")

    const webauthnAuthenticatorData = actionValues.getBase64("webauthnAuthenticatorData")
    const webauthnClientDataJSON = actionValues.getBase64("webauthnClientDataJSON")
    const webauthnSignature = actionValues.getBase64("webauthnSignature")
    const webauthnUserHandle = actionValues.getBase64OrNull("webauthnUserHandle")

    return verifyAccountRecoveryPasskeyWebauthnSignatureAction(
      server,
      requestId,
      clientIPAddress,
      accountRecoverySessionToken,
      webauthnAuthenticatorData,
      webauthnClientDataJSON,
      webauthnSignature,
      webauthnUserHandle
    )
  },
  set_account_recovery_passkey_name: (server, actionValues, requestId, clientIPAddress) => {
    const accountRecoverySessionToken = actionValues.getSessionToken("accountRecoverySessionToken")

    const passkeyName = actionValues.getString("passkeyName")

    return setAccountRecoveryPasskeyNameAction(
      server,
      requestId,
      clientIPAddress,
      accountRecoverySessionToken,
      passkeyName
    )
  },
  cancel_two_factor_verification: (server, actionValues) => {
    const twoFactorVerificationSessionToken = actionValues.getSessionToken(
      "twoFactorVerificationSessionToken"
    )

    return cancelTwoFactorVerificationAction(server, twoFactorVerificationSessionToken)
  },
  issue_two_factor_verification_email_code: (server, actionValues, requestId, clientIPAddress) => {
    const twoFactorVerificationSessionToken = actionValues.getSessionToken(
      "twoFactorVerificationSessionToken"
    )

    return issueTwoFactorVerificationEmailCodeAction(
      server,
      requestId,
      clientIPAddress,
      twoFactorVerificationSessionToken
    )
  },
  issue_two_factor_verification_phone_code: (server, actionValues, requestId, clientIPAddress) => {
    const twoFactorVerificationSessionToken = actionValues.getSessionToken(
      "twoFactorVerificationSessionToken"
    )

    return issueTwoFactorVerificationPhoneCodeAction(
      server,
      requestId,
      clientIPAddress,
      twoFactorVerificationSessionToken
    )
  },
  verify_two_factor_verification_email_code: (server, actionValues, requestId, clientIPAddress) => {
    const twoFactorVerificationSessionToken = actionValues.getSessionToken(
      "twoFactorVerificationSessionToken"
    )

    const emailCode = actionValues.getString("emailCode")
    const rememberDevice = actionValues.getBooleanOrDefault("rememberDevice", false)

    return verifyTwoFactorVerificationEmailCodeAction(
      server,
      requestId,
      clientIPAddress,
      twoFactorVerificationSessionToken,
      emailCode,
      rememberDevice
    )
  },
  verify_two_factor_verification_phone_code: (server, actionValues, requestId, clientIPAddress) => {
    const twoFactorVerificationSessionToken = actionValues.getSessionToken(
      "twoFactorVerificationSessionToken"
    )

    const phoneCode = actionValues.getString("phoneCode")
    const rememberDevice = actionValues.getBooleanOrDefault("rememberDevice", false)

    return verifyTwoFactorVerificationPhoneCodeAction(
      server,
      requestId,
      clientIPAddress,
      twoFactorVerificationSessionToken,
      phoneCode,
      rememberDevice
    )
  },
  verify_two_factor_verification_totp: (server, actionValues, requestId, clientIPAddress) => {
    const twoFactorVerificationSessionToken = actionValues.getSessionToken(
      "twoFactorVerificationSessionToken"
    )

    const totp = actionValues.getString("totp")
    const rememberDevice = actionValues.getBooleanOrDefault("rememberDevice", false)

    return verifyTwoFactorVerificationTOTPAction(
      server,
      requestId,
      clientIPAddress,
      twoFactorVerificationSessionToken,
      totp,
      rememberDevice
    )
  },
  verify_two_factor_verification_recovery_code: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const twoFactorVerificationSessionToken = actionValues.getSessionToken(
      "twoFactorVerificationSessionToken"
    )

    const recoveryCode = actionValues.getString("recoveryCode")

    return verifyTwoFactorVerificationRecoveryCodeAction(
      server,
      requestId,
      clientIPAddress,
      twoFactorVerificationSessionToken,
      recoveryCode
    )
  },
  verify_identity_verification_user_password: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const identityVerificationSessionToken = actionValues.getSessionToken(
      "identityVerificationSessionToken"
    )

    const password = actionValues.getString("password")

    return verifyIdentityVerificationUserPasswordAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      identityVerificationSessionToken,
      password
    )
  },
  verify_identity_verification_totp: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const identityVerificationSessionToken = actionValues.getSessionToken(
      "identityVerificationSessionToken"
    )

    const totp = actionValues.getString("totp")

    return verifyIdentityVerificationTOTPAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      identityVerificationSessionToken,
      totp
    )
  },
  verify_identity_verification_recovery_code: (
    server,
    actionValues,
    requestId,
    clientIPAddress
  ) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const identityVerificationSessionToken = actionValues.getSessionToken(
      "identityVerificationSessionToken"
    )

    const recoveryCode = actionValues.getString("recoveryCode")

    return verifyIdentityVerificationRecoveryCodeAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      identityVerificationSessionToken,
      recoveryCode
    )
  },
  start_two_factor_registration: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    return startTwoFactorRegistrationAction(server, requestId, clientIPAddress, sessionToken)
  },
  cancel_two_factor_registration: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
      "twoFactorRegistrationSessionToken"
    )

    return cancelTwoFactorRegistrationAction(
      server,
      sessionToken,
      twoFactorRegistrationSessionToken
    )
  },
  issue_two_factor_registration_totp_key: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
      "twoFactorRegistrationSessionToken"
    )

    return issueTwoFactorRegistrationTOTPKeyAction(
      server,
      sessionToken,
      twoFactorRegistrationSessionToken
    )
  },
  issue_two_factor_registration_email_code: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
      "twoFactorRegistrationSessionToken"
    )

    return issueTwoFactorRegistrationEmailCodeAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      twoFactorRegistrationSessionToken
    )
  },
  issue_two_factor_registration_phone_code: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
      "twoFactorRegistrationSessionToken"
    )

    return issueTwoFactorRegistrationPhoneCodeAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      twoFactorRegistrationSessionToken
    )
  },
  verify_two_factor_registration_totp: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
      "twoFactorRegistrationSessionToken"
    )

    const totp = actionValues.getString("totp")

    return verifyTwoFactorRegistrationTOTPAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      twoFactorRegistrationSessionToken,
      totp
    )
  },
  verify_two_factor_registration_email_code: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
      "twoFactorRegistrationSessionToken"
    )

    const emailCode = actionValues.getString("emailCode")

    return verifyTwoFactorRegistrationEmailCodeAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      twoFactorRegistrationSessionToken,
      emailCode
    )
  },
  verify_two_factor_registration_phone_code: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
      "twoFactorRegistrationSessionToken"
    )

    const phoneCode = actionValues.getString("phoneCode")

    return verifyTwoFactorRegistrationPhoneCodeAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      twoFactorRegistrationSessionToken,
      phoneCode
    )
  },
  start_two_factor_deletion: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")
    const twoFactorMethod = actionValues.getString("twoFactorMethod")

    return startTwoFactorDeletionAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      twoFactorMethod
    )
  },
  cancel_two_factor_deletion: (server, actionValues) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const twoFactorDeletionSessionToken = actionValues.getSessionToken(
      "twoFactorDeletionSessionToken"
    )

    return cancelTwoFactorDeletionAction(server, sessionToken, twoFactorDeletionSessionToken)
  },
  confirm_two_factor_deletion: (server, actionValues, requestId, clientIPAddress) => {
    const sessionToken = actionValues.getSessionToken("sessionToken")

    const twoFactorDeletionSessionToken = actionValues.getSessionToken(
      "twoFactorDeletionSessionToken"
    )

    return confirmTwoFactorDeletionAction(
      server,
      requestId,
      clientIPAddress,
      sessionToken,
      twoFactorDeletionSessionToken
    )
  }
}

// The tokens only go into cookies. The client gets the IDs of the ones that were set.
function replaceSessionTokens(values: object): Record<string, unknown> {
  const outputValues: Record<string, unknown> = {}

  for (const [key, value] of Object.entries(values)) {
    const outputKey = isSessionTokenKey(key) ? getSessionIdKey(key) : key
    const outputValue = isSessionTokenKey(key) ? getSessionId(value as string) : value

    if (outputKey !== null && (outputValue !== null || !isSessionTokenKey(key))) {
      outputValues[outputKey] = outputValue
    }
  }

  return outputValues
}

// The only place where a name from a request becomes an action.
function isActionName(name: string): name is ActionName {
  return Object.hasOwn(actionRules, name)
}

const maxBodySize = 1024 * 16

export async function handleRequest(shared: SharedServer, request: Request): Promise<Response> {
  const response = await route(shared, request)
  const trustedOrigin = getTrustedOrigin(shared, request)

  if (trustedOrigin !== null) {
    response.headers.set("Access-Control-Allow-Origin", trustedOrigin)
    response.headers.set("Access-Control-Allow-Headers", "Content-Type")
    response.headers.set("Access-Control-Allow-Credentials", "true")
  }

  if (shared.trustedOrigins.length > 0) {
    response.headers.set("Vary", "Origin")
  }

  response.headers.set("X-Content-Type-Options", "nosniff")
  response.headers.set("Referrer-Policy", "no-referrer")

  if (response.status !== 204) {
    if (!response.headers.has("Content-Security-Policy")) {
      response.headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
    }

    if (!response.headers.has("Cache-Control")) {
      response.headers.set("Cache-Control", "no-cache, no-store, must-revalidate")
    }
  }

  return response
}

async function route(shared: SharedServer, request: Request): Promise<Response> {
  const requestId = generateLongItemId()
  const clientIPAddress = getClientIPAddress(shared, request)

  if (
    clientIPAddress !== "" &&
    !(await shared.requestRateLimit.consume(getClientIPAddressRateLimitKey(clientIPAddress)))
  ) {
    logRequestRejected(shared, requestId, clientIPAddress, 429, "rate_limited")
    return new Response(null, { status: 429 })
  }

  const url = new URL(request.url)

  const path =
    url.pathname.endsWith("/") && url.pathname !== "/" ? url.pathname.slice(0, -1) : url.pathname

  if (path === `${shared.basePath}/action` && request.method === "POST") {
    const server = await createServer(shared, request)
    return await actionRoute(server, request, requestId, clientIPAddress)
  }

  if (path === `${shared.basePath}/action` && request.method === "OPTIONS") {
    return new Response(null, { status: 204 })
  }

  if (request.method === "GET" && hasPublicJWKs(shared)) {
    if (path === `${shared.basePath}/jwks.json`) {
      return await publicJWKsRoute(shared, requestId, clientIPAddress)
    }

    if (path === `${shared.basePath}/.well-known/openid-configuration`) {
      const configuration = createOpenIDConfiguration(shared)

      return configuration === null
        ? new Response(null, { status: 404 })
        : Response.json(configuration)
    }
  }

  const callbackPath = `${shared.basePath}/callback/`

  if (path.startsWith(callbackPath) && request.method === "GET") {
    const server = await createServer(shared, request)
    const providerName = path.slice(callbackPath.length)
    return await handleOAuthCallback(server, request, requestId, clientIPAddress, providerName)
  }

  return new Response(null, { status: 404 })
}

async function publicJWKsRoute(
  shared: SharedServer,
  requestId: string,
  clientIPAddress: string
): Promise<Response> {
  try {
    return Response.json(await getJWKS(shared), {
      headers: { "Cache-Control": "public, max-age=300" }
    })
  } catch (error) {
    logRouteInternalError(shared, requestId, clientIPAddress, "jwks.json", String(error))
    return new Response(null, { status: 500 })
  }
}

async function readBody(request: Request): Promise<string> {
  const decoder = new TextDecoder("utf-8", { fatal: true })
  const reader = request.body?.getReader()
  let text = ""
  let size = 0

  while (reader) {
    const { done, value } = await reader.read()

    if (done) {
      break
    }

    size += value.byteLength

    if (size > maxBodySize) {
      await reader.cancel()
      throw new Error("request body too large")
    }

    text += decoder.decode(value, { stream: true })
  }

  return text + decoder.decode()
}

async function actionRoute(
  server: Server,
  request: Request,
  requestId: string,
  clientIPAddress: string
): Promise<Response> {
  if (!isTrustedRequest(server, request)) {
    logRequestRejected(server, requestId, clientIPAddress, 403, "untrusted_origin")
    return new Response(null, { status: 403 })
  }

  const contentTypeHeader = request.headers.get("Content-Type")

  if (contentTypeHeader === null) {
    logRequestRejected(server, requestId, clientIPAddress, 415, "invalid_content_type")
    return new Response(null, { status: 415 })
  }

  const [mediaType, ...parameters] = contentTypeHeader
    .split(";")
    .map((part) => part.trim().toLowerCase())

  if (mediaType !== "application/json") {
    logRequestRejected(server, requestId, clientIPAddress, 415, "invalid_content_type")
    return new Response(null, { status: 415 })
  }

  for (const parameter of parameters) {
    const [name, value] = parameter.split("=").map((part) => part.trim())

    if (name === "charset" && value?.replaceAll('"', "") !== "utf-8") {
      logRequestRejected(server, requestId, clientIPAddress, 415, "invalid_content_type")
      return new Response(null, { status: 415 })
    }
  }

  let body: unknown

  try {
    body = JSON.parse(await readBody(request))
  } catch {
    logRequestRejected(server, requestId, clientIPAddress, 400, "invalid_request_body")
    return new Response(null, { status: 400 })
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    logRequestRejected(server, requestId, clientIPAddress, 400, "invalid_request_body")
    return new Response(null, { status: 400 })
  }

  const record = body as Record<string, unknown>
  const actionName = Object.hasOwn(record, "action") ? record.action : undefined
  const sessionId = Object.hasOwn(record, "sessionId") ? record.sessionId : undefined
  const values = Object.hasOwn(record, "values") ? record.values : undefined

  if (
    typeof actionName !== "string" ||
    (sessionId !== undefined && typeof sessionId !== "string") ||
    typeof values !== "object" ||
    values === null ||
    Array.isArray(values)
  ) {
    logRequestRejected(server, requestId, clientIPAddress, 400, "invalid_request_body")
    return new Response(null, { status: 400 })
  }

  if (!isActionName(actionName)) {
    logActionRejected(
      server,
      requestId,
      clientIPAddress,
      actionName,
      "unknown_action",
      "there's no action with that name"
    )

    return new Response(null, { status: 400 })
  }

  const disabledReason = getDisabledReason(server, actionName)

  if (disabledReason !== null) {
    logActionRejected(
      server,
      requestId,
      clientIPAddress,
      actionName,
      "disabled_action",
      disabledReason
    )

    return new Response(null, { status: 400 })
  }

  // Any action can be in the request, so this can read the inputs of all of them. Each handler only
  // sees its own.
  const actionValues = new ActionValues<ActionName>(
    values as Record<string, unknown>,
    server,
    sessionId
  )

  bindActionContext(server, { requestId, clientIPAddress, actionName })
  let result: ActionResult

  try {
    await checkRemovedConfiguration(server)

    result = await actionHandlers[actionName](server, actionValues, requestId, clientIPAddress)
  } catch (error) {
    if (error instanceof InvalidActionValuesError) {
      logActionRejected(
        server,
        requestId,
        clientIPAddress,
        actionName,
        "invalid_action_values",
        error.message
      )

      return new Response(null, { status: 400 })
    }

    if (error instanceof InvalidSessionTokenError) {
      result = { errorCode: "invalid_session_token" }
    } else if (error instanceof ReplacedSessionError) {
      result = { errorCode: "conflict" }
    } else {
      logActionInternalError(server, String(error))
      result = { errorCode: "unexpected_error" }
    }
  }

  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-cache, no-store, must-revalidate"
  })

  await setSessionTokenCookies(
    server,
    headers,
    getActionSessionTokens(server, actionName, actionValues.sessionTokenKeys, result)
  )

  if ("errorCode" in result) {
    const { errorCode, twoFactorVerificationSessionToken } = result
    logActionErrorResult(server, requestId, clientIPAddress, actionName, errorCode)

    const body = {
      ok: false,
      requestId,
      errorCode,
      ...(twoFactorVerificationSessionToken !== undefined &&
        replaceSessionTokens({ twoFactorVerificationSessionToken }))
    }

    return new Response(JSON.stringify(body), { status: 200, headers })
  }

  if (
    actionName === "sign_out" ||
    actionName === "sign_out_all_devices" ||
    actionName === "sign_out_all_accounts" ||
    actionName === "confirm_account_deletion"
  ) {
    headers.set("Clear-Site-Data", '"cache"')
  }

  logActionSuccessResult(server, requestId, clientIPAddress, actionName)

  const outputValues = replaceSessionTokens(result.values)

  return new Response(JSON.stringify({ ok: true, requestId, values: outputValues }), {
    status: 200,
    headers
  })
}
