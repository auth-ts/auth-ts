import { deleteRecoveryCodeGenerationSession } from "./recovery_code_generation"
import { deletePasskeyOnlyUpdateSession } from "./passkey_only_update"
import { deleteUsernameUpdateSession } from "./username_update"
import {
  completeAccountDeletion,
  createAccountDeletionSession,
  deleteAccountDeletionSession,
  InvalidAccountDeletionSessionTokenError,
  setAccountDeletionSessionAsUserIdentityVerified,
  validateAccountDeletionSessionToken
} from "./account_deletion"
import type { ActionErrorCode, ActionName, ActionResultValues } from "./action_definitions"
import {
  type AuthSession,
  createAuthSession,
  deleteAuthSession,
  deleteUserAuthSessions,
  InvalidAuthSessionTokenError,
  validateAuthSessionToken
} from "./auth_session"
import { deleteAuthSessionDeletionSession } from "./auth_session_deletion"
import { constantTimeCompare } from "./crypto"
import { isAccountLimitReached, signOutDeviceAccount } from "./device_auth_session"
import { verifyAccountIdentifierEmailAddressPattern } from "./email_address"
import {
  completeEmailAddressRemoval,
  completeEmailAddressUpdate,
  createEmailAddressUpdateSession,
  deleteEmailAddressUpdateSession,
  type EmailAddressUpdateSession,
  emailAddressUpdateSessionTokenCookieName,
  InvalidEmailAddressUpdateSessionTokenError,
  setEmailAddressUpdateAsUserIdentityVerified,
  setEmailAddressUpdateSessionNewEmailAddress,
  validateEmailAddressUpdateSessionToken,
  replaceEmailAddressUpdateSessionNewEmailAddressVerificationCode
} from "./email_address_update"
import {
  completeEmailCodeSigninSession,
  createEmailCodeSigninSessionFromUserEmailAddress,
  deleteEmailCodeSigninSession,
  getEmailCodeSigninSessionUserEmailAddress,
  InvalidEmailCodeSigninSessionTokenError,
  validateEmailCodeSigninSessionToken
} from "./email_code_signin"
import {
  sendEmailAddressUpdatedNotificationEmail,
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail,
  sendIdentityVerificationEmailCode,
  sendPasskeyDeletedNotificationEmail,
  sendPasskeyRegisteredNotificationEmail,
  sendPasswordResetEmailCodeEmail,
  sendPasswordUpdatedEmail,
  notifySignedIn,
  sendSignedInNotificationEmail,
  sendSigninEmailCode,
  sendSignupEmailAddressVerificationCodeEmail,
  sendNotificationEmail
} from "./emails"
import { hashEmailCode } from "./email_code"
import {
  EmailAddressNotSetError,
  InvalidActionValuesError,
  ItemConflictError,
  ItemNotFoundError,
  LastSigninMethodError,
  PasskeyRequiredError
} from "./errors"
import {
  completeIdentityVerification,
  getIdentityVerificationSessionUserEmailAddress,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionAccountDeletion,
  identityVerificationSessionVerifyingActionApplicationAction,
  identityVerificationSessionVerifyingActionAuthSessionDeletion,
  identityVerificationSessionVerifyingActionEmailAddressUpdate,
  identityVerificationSessionVerifyingActionOAuthAccountConnection,
  identityVerificationSessionVerifyingActionOAuthAccountDisconnection,
  identityVerificationSessionVerifyingActionPasskeyDeletion,
  identityVerificationSessionVerifyingActionPasskeyRegistration,
  identityVerificationSessionVerifyingActionPhoneNumberUpdate,
  InvalidIdentityVerificationSessionTokenError,
  issueIdentityVerificationSessionEmailCode,
  revokeIdentityVerificationSessionEmailCode,
  validateIdentityVerificationSessionToken,
  identityVerificationSessionVerifyingActionUsernameUpdate,
  identityVerificationSessionVerifyingActionPasswordUpdate,
  identityVerificationSessionVerifyingActionPasskeyOnlyUpdate,
  identityVerificationSessionVerifyingActionRecoveryCodeGeneration,
  identityVerificationSessionVerifyingActionTwoFactorDeletion,
  identityVerificationSessionVerifyingActionTwoFactorRegistration,
  getIdentityVerificationMethodErrorCode
} from "./identity_verification"
import { deletePhoneNumberUpdateSession } from "./phone_number_update"
import { callOnAccountDeleted, callOnSignin, callOnSignup, isSigninAllowed } from "./lifecycle"
import {
  emailTypeEmailAddressRemovedNotification,
  emailTypeEmailAddressUpdatedNotification,
  emailTypeEmailAddressUpdateNewEmailAddressVerificationCode,
  emailTypeIdentityVerificationEmailCode,
  emailTypePasskeyDeletedNotification,
  emailTypePasskeyRegisteredNotification,
  emailTypePasswordResetEmailCode,
  emailTypePasswordRemovedNotification,
  emailTypePasswordUpdatedNotification,
  emailTypeSignedInNotification,
  emailTypeSigninEmailCode,
  emailTypeSignupEmailAddressVerificationCode,
  logActionInternalError,
  logRequestEmail
} from "./logging"
import { deleteOAuthAccountConnectionSession } from "./oauth_account_connection"
import { deleteOAuthAccountDisconnectionSession } from "./oauth_account_disconnection"
import {
  checkPasskeyWebauthnCredentialIdAvailability,
  getPasskey,
  getPasskeyByWebauthnCredentialId,
  getUserPasskeyCount,
  getUserPasskeys,
  verifyPasskeyNamePattern
} from "./passkey"
import {
  completePasskeyDeletion,
  createPasskeyDeletionSession,
  deletePasskeyDeletionSession,
  InvalidPasskeyDeletionSessionTokenError,
  validatePasskeyDeletionSessionToken
} from "./passkey_deletion"
import {
  completePasskeyRegistration,
  createPasskeyRegistrationSession,
  deletePasskeyRegistrationSession,
  InvalidPasskeyRegistrationSessionTokenError,
  maxPasskeyCountLimit,
  setPasskeyRegistrationSessionPasskeyWebauthnCredential,
  validatePasskeyRegistrationSessionToken
} from "./passkey_registration"
import {
  completePasskeySignin,
  createPasskeySigninAttempt,
  deletePasskeySigninAttempt,
  getPasskeySigninAttempt
} from "./passkey_signin"
import {
  completePasswordReset,
  createPasswordResetFromUserEmailAddress,
  deletePasswordResetSession,
  getPasswordResetUserEmailAddress,
  hashPasswordResetEmailCode,
  InvalidPasswordResetTokenError,
  setPasswordResetSessionAsUserIdentityVerified,
  validatePasswordResetToken
} from "./password_reset"
import {
  completePasswordRemoval,
  completePasswordUpdateSession,
  createPasswordUpdateSession,
  deletePasswordUpdateSession,
  InvalidPasswordUpdateSessionTokenError,
  setPasswordUpdateSessionAsUserIdentityVerified,
  validatePasswordUpdateSessionToken
} from "./password_update"
import { getClientIPAddressRateLimitKey } from "./ratelimit"
import { type RememberedDevice, validateRequestRememberedDeviceToken } from "./remembered_device"
import {
  logAccountDeletionCompletedRequestEvent,
  logAccountDeletionStartedRequestEvent,
  logAccountDeletionUserPasswordVerificationFailedRequestEvent,
  logAccountDeletionUserPasswordVerifiedRequestEvent,
  logEmailAddressRemovalCompletedRequestEvent,
  logEmailAddressUpdateCompletedRequestEvent,
  logEmailAddressUpdateNewEmailAddressVerificationFailedRequestEvent,
  logEmailAddressUpdateStartedRequestEvent,
  logEmailAddressUpdateUserPasswordVerificationFailedRequestEvent,
  logEmailAddressUpdateUserPasswordVerifiedRequestEvent,
  logEmailCodeSigninCompletedRequestEvent,
  logEmailCodeSigninEmailCodeVerificationFailedRequestEvent,
  logEmailCodeSigninStartedRequestEvent,
  logIdentityVerificationEmailCodeIssuedRequestEvent,
  logIdentityVerificationEmailCodeVerificationCompletedRequestEvent,
  logIdentityVerificationEmailCodeVerificationFailedRequestEvent,
  logIdentityVerificationPasskeyVerificationCompletedRequestEvent,
  logIdentityVerificationPasskeyWebauthnSignatureVerificationFailedRequestEvent,
  logPasskeyDeletionCompletedRequestEvent,
  logPasskeyDeletionStartedRequestEvent,
  logPasskeyRegistrationCompletedRequestEvent,
  logPasskeyRegistrationStartedRequestEvent,
  logPasskeySigninCompletedRequestEvent,
  logPasskeySigninSignatureVerificationFailedRequestEvent,
  logPasskeySigninStartedRequestEvent,
  logPasswordResetCodeVerificationFailedRequestEvent,
  logPasswordResetCodeVerifiedRequestEvent,
  logPasswordRemovalCompletedRequestEvent,
  logPasswordResetCompletedRequestEvent,
  logPasswordResetStartedRequestEvent,
  logPasswordUpdateCompletedRequestEvent,
  logPasswordUpdateStartedRequestEvent,
  logPasswordUpdateUserPasswordVerificationFailedRequestEvent,
  logPasswordUpdateUserPasswordVerifiedRequestEvent,
  logSignedInRequestEvent,
  logSigninPasswordVerificationFailedRequestEvent,
  logSignupCompletedRequestEvent,
  logSignupCompletedWithPasskeyRegistrationRequestEvent,
  logSignupCompletedWithoutPasskeyRegistrationRequestEvent,
  logSignupEmailAddressVerificationFailedRequestEvent,
  logSignupEmailAddressVerifiedRequestEvent,
  logSignupStartedRequestEvent
} from "./request_events"
import type { Server } from "./server"
import { checkOtherSigninMethod } from "./signin_method"
import { createSessionToken } from "./session"
import {
  checkSignupSessionIdentifierAvailability,
  completeSignupWithoutPasskeyRegistration,
  completeSignupWithPasskeyRegistration,
  createSignupSession,
  deleteSignupSession,
  InvalidSignupSessionTokenError,
  isSignupAllowed,
  setSignupSessionAsEmailAddressVerified,
  setSignupSessionPasskeyWebauthnCredential,
  validateSignupSessionToken,
  replaceSignupSessionEmailAddressVerificationCode
} from "./signup"
import {
  checkUserEmailAddressAvailability,
  getUser,
  getUserByEmailAddress,
  hashUserPassword,
  type PasswordValidationInfo,
  type User,
  verifyUserPasswordPattern,
  verifyUserPasswordStrength
} from "./user"
import {
  validatePasskeyRegistrationWebauthnAuthenticator,
  validatePasskeyRegistrationWebauthnClient,
  validatePasskeyVerificationWebauthnAuthenticator,
  validatePasskeyVerificationWebauthnClient
} from "./webauthn"
import { verifyAssertionSignatureWithCOSEPublicKey } from "./webauthn/cose"
import {
  InvalidOrUnknownCOSEPublicKeyError,
  parseAuthenticatorData,
  parseClientDataJSON
} from "./webauthn/parse"
import { encodeBase64 } from "@oslojs/encoding"
import { getUserTwoFactorMethods } from "./two_factor"
import { deleteTwoFactorDeletionSession } from "./two_factor_deletion"
import type { TwoFactorMethod } from "./two_factor_options"
import { deleteTwoFactorRegistrationSession } from "./two_factor_registration"
import { startTwoFactorVerification } from "./two_factor_verification_actions"

export const actionStartSignup = "start_signup"
export const actionCancelSignup = "cancel_signup"
export const actionSendSignupEmailAddressVerificationCode =
  "send_signup_email_address_verification_code"
export const actionVerifySignupEmailAddressVerificationCode =
  "verify_signup_email_address_verification_code"
export const actionSetSignupPassword = "set_signup_password"
export const actionCompleteSignupWithoutPasskeyRegistration =
  "complete_signup_without_passkey_registration"
export const actionSetSignupPasskeyWebauthnCredential = "set_signup_passkey_webauthn_credential"
export const actionSetSignupPasskeyName = "set_signup_passkey_name"

export const actionSignIn = "sign_in"

export const actionSignOut = "sign_out"
export const actionSignOutAllDevices = "sign_out_all_devices"

export type ActionResult<A extends ActionName = ActionName> =
  | { values: ActionResultValues<A> }
  // Only set when a second step has to follow.
  | { errorCode: ActionErrorCode<A>; twoFactorVerificationSessionToken?: string }

export async function startSignupAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  emailAddress: string
): Promise<ActionResult<"start_signup">> {
  if (!verifyAccountIdentifierEmailAddressPattern(emailAddress)) {
    return { errorCode: "invalid_email_address" }
  }

  if (await isAccountLimitReached(server, null)) {
    return { errorCode: "account_limit_reached" }
  }

  let signupAllowed: boolean

  try {
    signupAllowed = await isSignupAllowed(server, { emailAddress })
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartSignup,
      `failed to check if signup is allowed: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signupAllowed) {
    return { errorCode: "signup_not_allowed" }
  }

  let emailAddressAvailable: boolean

  try {
    emailAddressAvailable = await checkUserEmailAddressAvailability(server, emailAddress)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartSignup,
      `failed to check user email address availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!emailAddressAvailable) {
    return { errorCode: "email_address_already_used" }
  }

  if (!(await server.unverifiedEmailAddressEmailRateLimit.consume(emailAddress))) {
    return { errorCode: "rate_limited" }
  }

  let signupSession
  let signupSessionSecret: Uint8Array
  let emailAddressVerificationCode: string

  try {
    ;({ signupSession, signupSessionSecret, emailAddressVerificationCode } =
      await createSignupSession(server, emailAddress))
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartSignup,
      `failed to create signup session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logSignupStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    signupSession.id,
    signupSession.emailAddress
  )

  try {
    await sendSignupEmailAddressVerificationCodeEmail(
      server,
      signupSession.emailAddress,
      emailAddressVerificationCode
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartSignup,
      `failed to send signup email address verification code email: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestEmail(
    server,
    requestId,
    clientIPAddress,
    signupSession.emailAddress,
    emailTypeSignupEmailAddressVerificationCode
  )

  const signupSessionToken = createSessionToken(signupSession.id, signupSessionSecret)

  return { values: { signupSessionToken } }
}

export async function cancelSignupAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  signupSessionToken: string
): Promise<ActionResult<"cancel_signup">> {
  let signupSession

  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken)
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelSignup,
      `failed to validate signup session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await deleteSignupSession(server, signupSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelSignup,
      `failed to delete signup session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function sendSignupEmailAddressVerificationCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  signupSessionToken: string
): Promise<ActionResult<"send_signup_email_address_verification_code">> {
  let signupSession

  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken)
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendSignupEmailAddressVerificationCode,
      `failed to validate signup session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (signupSession.emailAddressVerified) {
    return { errorCode: "email_address_already_verified" }
  }

  if (signupSession.emailAddress === null) {
    return { errorCode: "email_address_not_set" }
  }

  let signupAllowed: boolean

  try {
    signupAllowed = await isSignupAllowed(server, signupSession)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendSignupEmailAddressVerificationCode,
      `failed to check if signup is allowed: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signupAllowed) {
    return { errorCode: "signup_not_allowed" }
  }

  if (!(await server.unverifiedEmailAddressEmailRateLimit.consume(signupSession.emailAddress))) {
    return { errorCode: "rate_limited" }
  }

  let emailAddressVerificationCode: string

  try {
    emailAddressVerificationCode = await replaceSignupSessionEmailAddressVerificationCode(
      server,
      signupSession.id
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendSignupEmailAddressVerificationCode,
      `failed to replace signup email address verification code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await sendSignupEmailAddressVerificationCodeEmail(
      server,
      signupSession.emailAddress,
      emailAddressVerificationCode
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendSignupEmailAddressVerificationCode,
      `failed to send signup email address verification code email: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestEmail(
    server,
    requestId,
    clientIPAddress,
    signupSession.emailAddress,
    emailTypeSignupEmailAddressVerificationCode
  )

  return { values: {} }
}

export async function verifySignupEmailAddressVerificationCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  signupSessionToken: string,
  verificationCode: string
): Promise<ActionResult<"verify_signup_email_address_verification_code">> {
  let signupSession

  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken)
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifySignupEmailAddressVerificationCode,
      `failed to validate signup session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (signupSession.emailAddressVerified) {
    return { errorCode: "email_address_already_verified" }
  }

  if (
    signupSession.emailAddress === null ||
    signupSession.emailAddressVerificationCodeHash === null ||
    signupSession.emailAddressVerificationCodeSalt === null
  ) {
    return { errorCode: "email_address_not_set" }
  }

  if (!(await server.emailAddressVerificationRateLimit.consume(signupSession.emailAddress))) {
    return { errorCode: "rate_limited" }
  }

  const emailAddressVerificationCodeHash = await hashEmailCode(
    server,
    verificationCode,
    signupSession.emailAddressVerificationCodeSalt
  )

  if (
    !constantTimeCompare(
      signupSession.emailAddressVerificationCodeHash,
      emailAddressVerificationCodeHash
    )
  ) {
    logSignupEmailAddressVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      signupSession.id,
      signupSession.emailAddress
    )

    return { errorCode: "incorrect_verification_code" }
  }

  try {
    await setSignupSessionAsEmailAddressVerified(
      server,
      signupSession.id,
      emailAddressVerificationCodeHash
    )
  } catch (error) {
    // Another code may have been sent in the meantime.
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "incorrect_verification_code" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifySignupEmailAddressVerificationCode,
      `failed to set signup session as email address verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logSignupEmailAddressVerifiedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    signupSession.id,
    signupSession.emailAddress
  )

  return { values: {} }
}

async function runPasswordValidation(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  info: PasswordValidationInfo
): Promise<"ok" | "weak_password" | "unexpected_error"> {
  if (server.validatePassword === null) {
    return "ok"
  }

  let valid: boolean

  try {
    valid = await server.validatePassword(info)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate user password: ${String(error)}`
    )

    return "unexpected_error"
  }

  return valid ? "ok" : "weak_password"
}

export async function setSignupPasswordAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  signupSessionToken: string,
  password: string
): Promise<ActionResult<"set_signup_password">> {
  let signupSession

  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken)
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPassword,
      `failed to validate signup session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signupSession.emailAddressVerified && !signupSession.phoneNumberVerified) {
    return {
      errorCode:
        signupSession.phoneNumber === null
          ? "email_address_not_verified"
          : "phone_number_not_verified"
    }
  }

  if (signupSession.passkeyWebauthnCredentialId !== null) {
    return { errorCode: "passkey_webauthn_credential_set" }
  }

  if (!verifyUserPasswordPattern(password)) {
    return { errorCode: "invalid_password" }
  }

  const validationResult = await runPasswordValidation(
    server,
    requestId,
    clientIPAddress,
    actionSetSignupPassword,
    {
      password,
      emailAddress: signupSession.emailAddress,
      phoneNumber: signupSession.phoneNumber,
      username: null,
      request: server.request
    }
  )

  if (validationResult !== "ok") {
    return { errorCode: validationResult }
  }

  let passwordStrong: boolean

  try {
    passwordStrong = await verifyUserPasswordStrength(password)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPassword,
      `failed to verify user password strength: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!passwordStrong) {
    return { errorCode: "weak_password" }
  }

  if (!(await server.userSetPasswordRateLimit.consume(signupSession.targetUserId))) {
    return { errorCode: "rate_limited" }
  }

  let identifierAvailable: boolean

  try {
    identifierAvailable = await checkSignupSessionIdentifierAvailability(server, signupSession)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPassword,
      `failed to check user identifier availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!identifierAvailable) {
    return {
      errorCode:
        signupSession.phoneNumber === null
          ? "email_address_already_used"
          : "phone_number_already_used"
    }
  }

  if (await isAccountLimitReached(server, null)) {
    return { errorCode: "account_limit_reached" }
  }

  let signupAllowed: boolean

  try {
    signupAllowed = await isSignupAllowed(server, signupSession)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPassword,
      `failed to check if signup is allowed: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signupAllowed) {
    return { errorCode: "signup_not_allowed" }
  }

  let user
  let authSession
  let authSessionSecret: Uint8Array

  try {
    ;({ user, authSession, authSessionSecret } = await completeSignupWithoutPasskeyRegistration(
      server,
      signupSession,
      password
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPassword,
      `failed to complete signup session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logSignupCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    signupSession.id,
    signupSession.emailAddress,
    signupSession.phoneNumber,
    user.id,
    authSession.id
  )

  await callOnSignup(server, requestId, clientIPAddress, actionSetSignupPassword, user)

  return { values: { authSessionToken: createSessionToken(authSession.id, authSessionSecret) } }
}

export async function completeSignupWithoutPasskeyRegistrationAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  signupSessionToken: string
): Promise<ActionResult<"complete_signup_without_passkey_registration">> {
  let signupSession

  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken)
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCompleteSignupWithoutPasskeyRegistration,
      `failed to validate signup session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signupSession.emailAddressVerified && !signupSession.phoneNumberVerified) {
    return {
      errorCode:
        signupSession.phoneNumber === null
          ? "email_address_not_verified"
          : "phone_number_not_verified"
    }
  }

  if (!(signupSession.phoneNumber === null ? server.signinEmailCode : server.signinPhoneCode)) {
    throw new InvalidActionValuesError()
  }

  if (signupSession.passkeyWebauthnCredentialId !== null) {
    return { errorCode: "passkey_webauthn_credential_set" }
  }

  let identifierAvailable: boolean

  try {
    identifierAvailable = await checkSignupSessionIdentifierAvailability(server, signupSession)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCompleteSignupWithoutPasskeyRegistration,
      `failed to check user identifier availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!identifierAvailable) {
    return {
      errorCode:
        signupSession.phoneNumber === null
          ? "email_address_already_used"
          : "phone_number_already_used"
    }
  }

  if (await isAccountLimitReached(server, null)) {
    return { errorCode: "account_limit_reached" }
  }

  let signupAllowed: boolean

  try {
    signupAllowed = await isSignupAllowed(server, signupSession)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCompleteSignupWithoutPasskeyRegistration,
      `failed to check if signup is allowed: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signupAllowed) {
    return { errorCode: "signup_not_allowed" }
  }

  let user
  let authSession
  let authSessionSecret: Uint8Array

  try {
    ;({ user, authSession, authSessionSecret } = await completeSignupWithoutPasskeyRegistration(
      server,
      signupSession,
      null
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "invalid_signup_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCompleteSignupWithoutPasskeyRegistration,
      `failed to complete signup: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logSignupCompletedWithoutPasskeyRegistrationRequestEvent(
    server,
    requestId,
    clientIPAddress,
    signupSession.id,
    signupSession.emailAddress,
    signupSession.phoneNumber,
    user.id,
    authSession.id
  )

  await callOnSignup(
    server,
    requestId,
    clientIPAddress,
    actionCompleteSignupWithoutPasskeyRegistration,
    user
  )

  return { values: { authSessionToken: createSessionToken(authSession.id, authSessionSecret) } }
}

export async function setSignupPasskeyWebauthnCredentialAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  signupSessionToken: string,
  webauthnAuthenticatorData: Uint8Array,
  webauthnClientDataJSON: Uint8Array
): Promise<ActionResult<"set_signup_passkey_webauthn_credential">> {
  let signupSession

  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken)
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPasskeyWebauthnCredential,
      `failed to validate signup session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signupSession.emailAddressVerified && !signupSession.phoneNumberVerified) {
    return {
      errorCode:
        signupSession.phoneNumber === null
          ? "email_address_not_verified"
          : "phone_number_not_verified"
    }
  }

  if (signupSession.passkeyWebauthnCredentialId !== null) {
    return { errorCode: "passkey_webauthn_credential_already_set" }
  }

  if (signupSession.passkeyCOSEPublicKey !== null) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPasskeyWebauthnCredential,
      "signup passkey cose public key defined"
    )

    return { errorCode: "unexpected_error" }
  }

  if (signupSession.passkeyWebauthnAuthenticatorId !== null) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPasskeyWebauthnCredential,
      "signup passkey webauthn authenticator id defined"
    )

    return { errorCode: "unexpected_error" }
  }

  let webauthnAuthenticator

  try {
    webauthnAuthenticator = parseAuthenticatorData(webauthnAuthenticatorData)
  } catch (error) {
    if (error instanceof InvalidOrUnknownCOSEPublicKeyError) {
      return { errorCode: "invalid_or_unsupported_public_key" }
    }

    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  try {
    validatePasskeyRegistrationWebauthnAuthenticator(server, webauthnAuthenticator)
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  let webauthnClient

  try {
    webauthnClient = parseClientDataJSON(webauthnClientDataJSON)
  } catch {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  if (signupSession.passkeyRegistrationChallenge === null) {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  try {
    validatePasskeyRegistrationWebauthnClient(
      server,
      webauthnClient,
      signupSession.passkeyRegistrationChallenge
    )
  } catch {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  const attestedCredential = webauthnAuthenticator.attestedCredential!

  let webauthnCredentialIdAvailable: boolean

  try {
    webauthnCredentialIdAvailable = await checkPasskeyWebauthnCredentialIdAvailability(
      server,
      attestedCredential.credentialId
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPasskeyWebauthnCredential,
      `failed to check passkey webauthn credential id availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!webauthnCredentialIdAvailable) {
    return { errorCode: "webauthn_credential_id_already_used" }
  }

  try {
    await setSignupSessionPasskeyWebauthnCredential(
      server,
      signupSession.id,
      attestedCredential.credentialId,
      attestedCredential.cosePublicKey,
      attestedCredential.aaguid
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPasskeyWebauthnCredential,
      `failed to set signup session passkey webauthn credential: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function setSignupPasskeyNameAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  signupSessionToken: string,
  passkeyName: string
): Promise<ActionResult<"set_signup_passkey_name">> {
  let signupSession

  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken)
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPasskeyName,
      `failed to validate signup session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signupSession.emailAddressVerified && !signupSession.phoneNumberVerified) {
    return {
      errorCode:
        signupSession.phoneNumber === null
          ? "email_address_not_verified"
          : "phone_number_not_verified"
    }
  }

  if (signupSession.passkeyWebauthnCredentialId === null) {
    return { errorCode: "passkey_webauthn_credential_not_set" }
  }

  if (signupSession.passkeyCOSEPublicKey === null) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPasskeyName,
      "signup passkey cose public key not defined"
    )

    return { errorCode: "unexpected_error" }
  }

  if (signupSession.passkeyWebauthnAuthenticatorId === null) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPasskeyName,
      "signup passkey webauthn authenticator id not defined"
    )

    return { errorCode: "unexpected_error" }
  }

  if (!verifyPasskeyNamePattern(passkeyName)) {
    return { errorCode: "invalid_passkey_name" }
  }

  let identifierAvailable: boolean

  try {
    identifierAvailable = await checkSignupSessionIdentifierAvailability(server, signupSession)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPasskeyName,
      `failed to check user identifier availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!identifierAvailable) {
    return {
      errorCode:
        signupSession.phoneNumber === null
          ? "email_address_already_used"
          : "phone_number_already_used"
    }
  }

  let webauthnCredentialIdAvailable: boolean

  try {
    webauthnCredentialIdAvailable = await checkPasskeyWebauthnCredentialIdAvailability(
      server,
      signupSession.passkeyWebauthnCredentialId
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPasskeyName,
      `failed to check passkey webauthn credential id availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!webauthnCredentialIdAvailable) {
    return { errorCode: "webauthn_credential_id_already_used" }
  }

  if (await isAccountLimitReached(server, null)) {
    return { errorCode: "account_limit_reached" }
  }

  let signupAllowed: boolean

  try {
    signupAllowed = await isSignupAllowed(server, signupSession)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPasskeyName,
      `failed to check if signup is allowed: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signupAllowed) {
    return { errorCode: "signup_not_allowed" }
  }

  let user
  let passkey
  let authSession
  let authSessionSecret: Uint8Array

  try {
    ;({ user, passkey, authSession, authSessionSecret } =
      await completeSignupWithPasskeyRegistration(server, signupSession, passkeyName))
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetSignupPasskeyName,
      `failed to complete signup with passkey registration: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logSignupCompletedWithPasskeyRegistrationRequestEvent(
    server,
    requestId,
    clientIPAddress,
    signupSession.id,
    signupSession.emailAddress,
    signupSession.phoneNumber,
    user.id,
    passkey.id,
    authSession.id
  )

  await callOnSignup(server, requestId, clientIPAddress, actionSetSignupPasskeyName, user)

  return { values: { authSessionToken: createSessionToken(authSession.id, authSessionSecret) } }
}

export async function signInAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  emailAddress: string,
  password: string
): Promise<ActionResult<"sign_in">> {
  if (!verifyAccountIdentifierEmailAddressPattern(emailAddress)) {
    return { errorCode: "invalid_email_address" }
  }

  let user

  try {
    user = await getUserByEmailAddress(server, emailAddress)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "user_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignIn,
      `failed to get user by email address: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return await signInUserAction(server, requestId, clientIPAddress, user, password)
}

// The part of sign_in that is the same for every identifier.
export async function signInUserAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  user: User,
  password: string
): Promise<ActionResult<"sign_in">> {
  if (user.passkeyOnly) {
    return { errorCode: "passkey_required" }
  }

  if (!(await server.userPasswordAuthenticationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (user.passwordHash === null || user.passwordSalt === null) {
    logSigninPasswordVerificationFailedRequestEvent(server, requestId, clientIPAddress, user.id)
    return { errorCode: "incorrect_password" }
  }

  const passwordHash = await hashUserPassword(server, password, user.passwordSalt)

  if (!constantTimeCompare(user.passwordHash, passwordHash)) {
    logSigninPasswordVerificationFailedRequestEvent(server, requestId, clientIPAddress, user.id)
    return { errorCode: "incorrect_password" }
  }

  let signinAllowed: boolean

  try {
    signinAllowed = await isSigninAllowed(server, user.id)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignIn,
      `failed to check if signin is allowed: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signinAllowed) {
    return { errorCode: "signin_not_allowed" }
  }

  if (await isAccountLimitReached(server, user.id)) {
    return { errorCode: "account_limit_reached" }
  }

  let rememberedDevice: RememberedDevice | null = null

  if (user.twoFactorEnabled) {
    rememberedDevice = await validateRequestRememberedDeviceToken(server, user.id)

    if (rememberedDevice === null) {
      return await startTwoFactorVerification(
        server,
        requestId,
        clientIPAddress,
        actionSignIn,
        user.id,
        null
      )
    }
  }

  let authSession
  let authSessionSecret: Uint8Array

  try {
    ;({ authSession, authSessionSecret } = await createAuthSession(
      server,
      user.id,
      rememberedDevice?.id
    ))
  } catch (error) {
    if (error instanceof PasskeyRequiredError) {
      return { errorCode: "passkey_required" }
    }

    // It was forgotten in the meantime.
    if (error instanceof ItemNotFoundError && rememberedDevice !== null) {
      return await startTwoFactorVerification(
        server,
        requestId,
        clientIPAddress,
        actionSignIn,
        user.id,
        null
      )
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignIn,
      `failed to create session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logSignedInRequestEvent(server, requestId, clientIPAddress, user.id, authSession.id)

  await notifySignedIn(server, requestId, clientIPAddress, actionSignIn, user)

  await callOnSignin(server, requestId, clientIPAddress, actionSignIn, user.id, authSession.id)

  return { values: { authSessionToken: createSessionToken(authSession.id, authSessionSecret) } }
}

export async function signOutAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  forgetDevice: boolean
): Promise<ActionResult<"sign_out">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignOut,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    if (server.accountSwitching) {
      await signOutDeviceAccount(server, authSession.id, forgetDevice)
    } else {
      await deleteAuthSession(server, authSession, forgetDevice ? authSession.userId : null)
    }
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignOut,
      `failed to delete auth session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function signOutAllDevicesAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string
): Promise<ActionResult<"sign_out_all_devices">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignOutAllDevices,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await deleteUserAuthSessions(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignOutAllDevices,
      `failed to delete user auth sessions: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export const actionStartEmailCodeSignin = "start_email_code_signin"
export const actionCancelEmailCodeSignin = "cancel_email_code_signin"
export const actionVerifyEmailCodeSigninEmailCode = "verify_email_code_signin_email_code"

export const actionStartPasskeySignin = "start_passkey_signin"
export const actionCancelPasskeySignin = "cancel_passkey_signin"
export const actionVerifyPasskeySigninWebauthnSignature = "verify_passkey_signin_webauthn_signature"

export const actionGetWebauthnCredentialIds = "get_webauthn_credential_ids"

export async function startPasskeySigninAction(
  server: Server,
  requestId: string,
  clientIPAddress: string
): Promise<ActionResult<"start_passkey_signin">> {
  if (
    clientIPAddress !== "" &&
    !(await server.passkeySigninClientIPAddressRateLimit.consume(
      getClientIPAddressRateLimitKey(clientIPAddress)
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  let passkeySigninAttempt

  try {
    passkeySigninAttempt = await createPasskeySigninAttempt(server)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasskeySignin,
      `failed to create passkey signin: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasskeySigninStartedRequestEvent(server, requestId, clientIPAddress, passkeySigninAttempt.id)

  return {
    values: {
      passkeySigninAttemptId: passkeySigninAttempt.id,
      webauthnChallenge: encodeBase64(passkeySigninAttempt.challenge)
    }
  }
}

export async function cancelPasskeySigninAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  passkeySigninAttemptId: string
): Promise<ActionResult<"cancel_passkey_signin">> {
  let passkeySigninAttempt

  try {
    passkeySigninAttempt = await getPasskeySigninAttempt(server, passkeySigninAttemptId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "passkey_signin_attempt_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasskeySignin,
      `failed to validate passkey sign in token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await deletePasskeySigninAttempt(server, passkeySigninAttempt.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasskeySignin,
      `failed to complete passkey signin: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyPasskeySigninWebauthnSignatureAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  passkeySigninAttemptId: string,
  webauthnCredentialId: Uint8Array,
  webauthnAuthenticatorData: Uint8Array,
  webauthnClientDataJSON: Uint8Array,
  webauthnSignature: Uint8Array
): Promise<ActionResult<"verify_passkey_signin_webauthn_signature">> {
  let passkeySigninAttempt

  try {
    passkeySigninAttempt = await getPasskeySigninAttempt(server, passkeySigninAttemptId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "passkey_signin_attempt_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasskeySigninWebauthnSignature,
      `failed to validate passkey sign in token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let passkey

  try {
    passkey = await getPasskeyByWebauthnCredentialId(server, webauthnCredentialId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "passkey_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasskeySigninWebauthnSignature,
      `failed to get passkey by webauthn credential id: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let webauthnAuthenticator

  try {
    webauthnAuthenticator = parseAuthenticatorData(webauthnAuthenticatorData)
    validatePasskeyVerificationWebauthnAuthenticator(server, webauthnAuthenticator)
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  let webauthnClient

  try {
    webauthnClient = parseClientDataJSON(webauthnClientDataJSON)
  } catch {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  try {
    validatePasskeyVerificationWebauthnClient(
      server,
      webauthnClient,
      passkeySigninAttempt.challenge
    )
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  let signatureValid: boolean

  try {
    signatureValid = await verifyAssertionSignatureWithCOSEPublicKey(
      passkey.cosePublicKey,
      webauthnSignature,
      webauthnAuthenticatorData,
      webauthnClientDataJSON
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasskeySigninWebauthnSignature,
      `failed to verify assertion signature with cose public key: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signatureValid) {
    logPasskeySigninSignatureVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      passkeySigninAttempt.id,
      passkey.id,
      passkey.userId
    )

    return { errorCode: "invalid_webauthn_signature" }
  }

  let signinAllowed: boolean

  try {
    signinAllowed = await isSigninAllowed(server, passkey.userId)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasskeySigninWebauthnSignature,
      `failed to check if signin is allowed: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signinAllowed) {
    return { errorCode: "signin_not_allowed" }
  }

  if (await isAccountLimitReached(server, passkey.userId)) {
    return { errorCode: "account_limit_reached" }
  }

  let authSession
  let authSessionSecret: Uint8Array

  try {
    ;({ authSession, authSessionSecret } = await completePasskeySignin(
      server,
      passkeySigninAttempt.id,
      passkey.userId,
      passkey.id
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasskeySigninWebauthnSignature,
      `failed to complete passkey signin: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasskeySigninCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    passkeySigninAttempt.id,
    passkey.id,
    passkey.userId,
    authSession.id
  )

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasskeySigninWebauthnSignature,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (user.emailAddress !== null) {
    try {
      await sendSignedInNotificationEmail(server, user.emailAddress)

      if (server.emails.sendSignedInNotificationEmail) {
        logRequestEmail(
          server,
          requestId,
          clientIPAddress,
          user.emailAddress,
          emailTypeSignedInNotification
        )
      }
    } catch (error) {
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionVerifyPasskeySigninWebauthnSignature,
        `failed to send signed in email: ${String(error)}`
      )
    }
  }

  await callOnSignin(
    server,
    requestId,
    clientIPAddress,
    actionVerifyPasskeySigninWebauthnSignature,
    passkey.userId,
    authSession.id
  )

  return { values: { authSessionToken: createSessionToken(authSession.id, authSessionSecret) } }
}

export async function startEmailCodeSigninAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  emailAddress: string
): Promise<ActionResult<"start_email_code_signin">> {
  if (!verifyAccountIdentifierEmailAddressPattern(emailAddress)) {
    return { errorCode: "invalid_email_address" }
  }

  let user

  try {
    user = await getUserByEmailAddress(server, emailAddress)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "user_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartEmailCodeSignin,
      `failed to get user by email address: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (user.passkeyOnly) {
    return { errorCode: "passkey_required" }
  }

  if (!(await server.userEmailCodeRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  let emailCodeSigninSession
  let emailCodeSigninSessionSecret: Uint8Array
  let emailCode: string

  try {
    ;({ emailCodeSigninSession, emailCodeSigninSessionSecret, emailCode } =
      await createEmailCodeSigninSessionFromUserEmailAddress(server, user.id, user.emailAddress))
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartEmailCodeSignin,
      `failed to create email code signin session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logEmailCodeSigninStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    emailCodeSigninSession.id,
    emailCodeSigninSession.userId,
    user.emailAddress
  )

  try {
    await sendSigninEmailCode(server, user.emailAddress, emailCode)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartEmailCodeSignin,
      `failed to send signin email code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestEmail(server, requestId, clientIPAddress, user.emailAddress, emailTypeSigninEmailCode)

  const emailCodeSigninSessionToken = createSessionToken(
    emailCodeSigninSession.id,
    emailCodeSigninSessionSecret
  )

  return { values: { emailCodeSigninSessionToken } }
}

export async function cancelEmailCodeSigninAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  emailCodeSigninSessionToken: string
): Promise<ActionResult<"cancel_email_code_signin">> {
  let emailCodeSigninSession

  try {
    emailCodeSigninSession = await validateEmailCodeSigninSessionToken(
      server,
      emailCodeSigninSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidEmailCodeSigninSessionTokenError) {
      return { errorCode: "invalid_email_code_signin_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelEmailCodeSignin,
      `failed to validate email code signin session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await deleteEmailCodeSigninSession(server, emailCodeSigninSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelEmailCodeSignin,
      `failed to delete email code signin session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyEmailCodeSigninEmailCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  emailCodeSigninSessionToken: string,
  emailCode: string
): Promise<ActionResult<"verify_email_code_signin_email_code">> {
  let emailCodeSigninSession

  try {
    emailCodeSigninSession = await validateEmailCodeSigninSessionToken(
      server,
      emailCodeSigninSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidEmailCodeSigninSessionTokenError) {
      return { errorCode: "invalid_email_code_signin_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyEmailCodeSigninEmailCode,
      `failed to validate email code signin session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let userEmailAddress: string

  try {
    userEmailAddress = await getEmailCodeSigninSessionUserEmailAddress(
      server,
      emailCodeSigninSession.id
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyEmailCodeSigninEmailCode,
      `failed to get email code signin session user email address: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (
    !(await server.userEmailCodeVerificationAuthenticationRateLimit.consume(
      emailCodeSigninSession.userId
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  const emailCodeHash = await hashEmailCode(server, emailCode, emailCodeSigninSession.emailCodeSalt)

  if (!constantTimeCompare(emailCodeSigninSession.emailCodeHash, emailCodeHash)) {
    logEmailCodeSigninEmailCodeVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      emailCodeSigninSession.id,
      emailCodeSigninSession.userId,
      userEmailAddress
    )

    return { errorCode: "incorrect_email_code" }
  }

  let signinAllowed: boolean

  try {
    signinAllowed = await isSigninAllowed(server, emailCodeSigninSession.userId)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyEmailCodeSigninEmailCode,
      `failed to check if signin is allowed: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signinAllowed) {
    return { errorCode: "signin_not_allowed" }
  }

  if (await isAccountLimitReached(server, emailCodeSigninSession.userId)) {
    return { errorCode: "account_limit_reached" }
  }

  let authSession
  let authSessionSecret: Uint8Array

  try {
    ;({ authSession, authSessionSecret } = await completeEmailCodeSigninSession(
      server,
      emailCodeSigninSession.id,
      emailCodeSigninSession.userId
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyEmailCodeSigninEmailCode,
      `failed to complete email code signin: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logEmailCodeSigninCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    emailCodeSigninSession.id,
    emailCodeSigninSession.userId,
    userEmailAddress,
    authSession.id
  )

  try {
    await sendSignedInNotificationEmail(server, userEmailAddress)

    if (server.emails.sendSignedInNotificationEmail) {
      logRequestEmail(
        server,
        requestId,
        clientIPAddress,
        userEmailAddress,
        emailTypeSignedInNotification
      )
    }
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyEmailCodeSigninEmailCode,
      `failed to send signed in email: ${String(error)}`
    )
  }

  await callOnSignin(
    server,
    requestId,
    clientIPAddress,
    actionVerifyEmailCodeSigninEmailCode,
    emailCodeSigninSession.userId,
    authSession.id
  )

  return { values: { authSessionToken: createSessionToken(authSession.id, authSessionSecret) } }
}

export async function getWebauthnCredentialIdsAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string
): Promise<ActionResult<"get_webauthn_credential_ids">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionGetWebauthnCredentialIds,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let passkeys

  try {
    passkeys = await getUserPasskeys(server, authSession.userId)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionGetWebauthnCredentialIds,
      `failed to get user passkeys: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const webauthnCredentialIds = passkeys.map((passkey) =>
    encodeBase64(passkey.webauthnCredentialId)
  )

  return { values: { webauthnCredentialIds } }
}

export const actionCancelIdentityVerification = "cancel_identity_verification"
export const actionVerifyIdentityVerificationPasskeyWebauthnSignature =
  "verify_identity_verification_passkey_webauthn_signature"
export const actionIssueIdentityVerificationEmailCode = "issue_identity_verification_email_code"
export const actionRevokeIdentityVerificationEmailCode = "revoke_identity_verification_email_code"
export const actionVerifyIdentityVerificationEmailCode = "verify_identity_verification_email_code"

export const actionStartEmailAddressUpdate = "start_email_address_update"
export const actionCancelEmailAddressUpdate = "cancel_email_address_update"
export const actionVerifyEmailAddressUpdateUserPassword =
  "verify_email_address_update_user_password"
export const actionSetEmailAddressUpdateNewEmailAddress =
  "set_email_address_update_new_email_address"
export const actionSendEmailAddressUpdateNewEmailAddressVerificationCode =
  "send_email_address_update_new_email_address_verification_code"
export const actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode =
  "verify_email_address_update_new_email_address_verification_code"

export async function cancelIdentityVerificationAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  identityVerificationSessionToken: string
): Promise<ActionResult<"cancel_identity_verification">> {
  let authSession: AuthSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelIdentityVerification,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let identityVerificationSession: IdentityVerificationSession

  try {
    identityVerificationSession = await validateIdentityVerificationSessionToken(
      server,
      identityVerificationSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidIdentityVerificationSessionTokenError) {
      return { errorCode: "invalid_identity_verification_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelIdentityVerification,
      `failed to validate identity verification session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (identityVerificationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  switch (identityVerificationSession.verifyingAction) {
    case identityVerificationSessionVerifyingActionEmailAddressUpdate:
      try {
        await deleteEmailAddressUpdateSession(server, identityVerificationSession.verifyingActionId)
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete email address update session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break
    case identityVerificationSessionVerifyingActionPhoneNumberUpdate:
      try {
        await deletePhoneNumberUpdateSession(server, identityVerificationSession.verifyingActionId)
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete phone number update session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break
    case identityVerificationSessionVerifyingActionPasskeyRegistration:
      try {
        await deletePasskeyRegistrationSession(
          server,
          identityVerificationSession.verifyingActionId
        )
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete passkey registration session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break
    case identityVerificationSessionVerifyingActionPasskeyDeletion:
      try {
        await deletePasskeyDeletionSession(server, identityVerificationSession.verifyingActionId)
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete passkey deletion session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break
    case identityVerificationSessionVerifyingActionAuthSessionDeletion:
      try {
        await deleteAuthSessionDeletionSession(
          server,
          identityVerificationSession.verifyingActionId
        )
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete auth session deletion session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break
    case identityVerificationSessionVerifyingActionAccountDeletion:
      try {
        await deleteAccountDeletionSession(server, identityVerificationSession.verifyingActionId)
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete account deletion session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break
    // Another tab may have started it, so this needs cancel_application_action with its operation ID.
    case identityVerificationSessionVerifyingActionApplicationAction:
      return { errorCode: "conflict" }
    case identityVerificationSessionVerifyingActionOAuthAccountConnection:
      try {
        await deleteOAuthAccountConnectionSession(
          server,
          identityVerificationSession.verifyingActionId
        )
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete oauth account connection session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break
    case identityVerificationSessionVerifyingActionOAuthAccountDisconnection:
      try {
        await deleteOAuthAccountDisconnectionSession(
          server,
          identityVerificationSession.verifyingActionId
        )
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete oauth account disconnection session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break
    case identityVerificationSessionVerifyingActionUsernameUpdate:
      try {
        await deleteUsernameUpdateSession(server, identityVerificationSession.verifyingActionId)
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete username update session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break
    case identityVerificationSessionVerifyingActionPasswordUpdate:
      try {
        await deletePasswordUpdateSession(server, identityVerificationSession.verifyingActionId)
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete password update session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break
    case identityVerificationSessionVerifyingActionPasskeyOnlyUpdate:
      try {
        await deletePasskeyOnlyUpdateSession(server, identityVerificationSession.verifyingActionId)
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete passkey only update session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break
    case identityVerificationSessionVerifyingActionRecoveryCodeGeneration:
      try {
        await deleteRecoveryCodeGenerationSession(
          server,
          identityVerificationSession.verifyingActionId
        )
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete recovery code generation session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break

    case identityVerificationSessionVerifyingActionTwoFactorRegistration:
      try {
        await deleteTwoFactorRegistrationSession(
          server,
          identityVerificationSession.verifyingActionId
        )
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete two factor registration session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break

    case identityVerificationSessionVerifyingActionTwoFactorDeletion:
      try {
        await deleteTwoFactorDeletionSession(server, identityVerificationSession.verifyingActionId)
      } catch (error) {
        if (error instanceof ItemNotFoundError) {
          return { errorCode: "conflict" }
        }

        logActionInternalError(
          server,
          requestId,
          clientIPAddress,
          actionCancelIdentityVerification,
          `failed to delete two factor deletion session: ${String(error)}`
        )

        return { errorCode: "unexpected_error" }
      }

      break
    default:
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionCancelIdentityVerification,
        `unknown identity verification session verifying action '${String(identityVerificationSession.verifyingAction)}'`
      )

      return { errorCode: "unexpected_error" }
  }

  return { values: { cancelledAction: identityVerificationSession.verifyingAction } }
}

export async function verifyIdentityVerificationPasskeyWebauthnSignatureAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  identityVerificationSessionToken: string,
  webauthnCredentialId: Uint8Array,
  webauthnAuthenticatorData: Uint8Array,
  webauthnClientDataJSON: Uint8Array,
  webauthnSignature: Uint8Array
): Promise<ActionResult<"verify_identity_verification_passkey_webauthn_signature">> {
  let authSession: AuthSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationPasskeyWebauthnSignature,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let identityVerificationSession: IdentityVerificationSession

  try {
    identityVerificationSession = await validateIdentityVerificationSessionToken(
      server,
      identityVerificationSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidIdentityVerificationSessionTokenError) {
      return { errorCode: "invalid_identity_verification_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationPasskeyWebauthnSignature,
      `failed to validate identity verification session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (identityVerificationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  const { passkeyVerificationChallenge } = identityVerificationSession

  // It started before passkeys were turned on.
  if (passkeyVerificationChallenge === null) {
    return { errorCode: "invalid_identity_verification_session_token" }
  }

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationPasskeyWebauthnSignature,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSession.verifyingAction,
    "passkey"
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  let passkey

  try {
    passkey = await getPasskeyByWebauthnCredentialId(server, webauthnCredentialId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "passkey_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationPasskeyWebauthnSignature,
      `failed to get passkey by webauthn credential id: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passkey.userId !== authSession.userId) {
    return { errorCode: "user_mismatch" }
  }

  let webauthnAuthenticator

  try {
    webauthnAuthenticator = parseAuthenticatorData(webauthnAuthenticatorData)
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  try {
    validatePasskeyVerificationWebauthnAuthenticator(server, webauthnAuthenticator)
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  let webauthnClient

  try {
    webauthnClient = parseClientDataJSON(webauthnClientDataJSON)
  } catch {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  try {
    validatePasskeyVerificationWebauthnClient(server, webauthnClient, passkeyVerificationChallenge)
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  let signatureValid: boolean

  try {
    signatureValid = await verifyAssertionSignatureWithCOSEPublicKey(
      passkey.cosePublicKey,
      webauthnSignature,
      webauthnAuthenticatorData,
      webauthnClientDataJSON
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationPasskeyWebauthnSignature,
      `failed to verify assertion signature with cose public key: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signatureValid) {
    logIdentityVerificationPasskeyWebauthnSignatureVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      identityVerificationSession.id,
      identityVerificationSession.verifyingAction,
      identityVerificationSession.verifyingActionId,
      passkey.id
    )

    return { errorCode: "invalid_webauthn_signature" }
  }

  try {
    await completeIdentityVerification(
      server,
      identityVerificationSession.id,
      identityVerificationSession.verifyingAction
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationPasskeyWebauthnSignature,
      `failed to complete email address update identity verification: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logIdentityVerificationPasskeyVerificationCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    identityVerificationSession.id,
    identityVerificationSession.verifyingAction,
    identityVerificationSession.verifyingActionId,
    passkey.id
  )

  return { values: { verifiedAction: identityVerificationSession.verifyingAction } }
}

export async function issueIdentityVerificationEmailCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  identityVerificationSessionToken: string
): Promise<ActionResult<"issue_identity_verification_email_code">> {
  let authSession: AuthSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueIdentityVerificationEmailCode,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let identityVerificationSession: IdentityVerificationSession

  try {
    identityVerificationSession = await validateIdentityVerificationSessionToken(
      server,
      identityVerificationSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidIdentityVerificationSessionTokenError) {
      return { errorCode: "invalid_identity_verification_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueIdentityVerificationEmailCode,
      `failed to validate identity verification session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (identityVerificationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueIdentityVerificationEmailCode,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSession.verifyingAction,
    "email_code",
    identityVerificationSession
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (!(await server.userEmailRateLimit.consume(authSession.userId))) {
    return { errorCode: "rate_limited" }
  }

  let emailCode: string
  let userEmailAddress: string

  try {
    ;({ emailCode, userEmailAddress } = await issueIdentityVerificationSessionEmailCode(
      server,
      identityVerificationSession.id
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    if (error instanceof EmailAddressNotSetError) {
      return { errorCode: "email_address_not_set" }
    }

    if (error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueIdentityVerificationEmailCode,
      `failed to issue identity verification session email code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logIdentityVerificationEmailCodeIssuedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    identityVerificationSession.id,
    identityVerificationSession.verifyingAction,
    identityVerificationSession.verifyingActionId,
    userEmailAddress
  )

  try {
    await sendIdentityVerificationEmailCode(server, userEmailAddress, emailCode)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueIdentityVerificationEmailCode,
      `failed to send identity verification email code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestEmail(
    server,
    requestId,
    clientIPAddress,
    userEmailAddress,
    emailTypeIdentityVerificationEmailCode
  )

  return { values: {} }
}

export async function revokeIdentityVerificationEmailCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  identityVerificationSessionToken: string
): Promise<ActionResult<"revoke_identity_verification_email_code">> {
  let authSession: AuthSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionRevokeIdentityVerificationEmailCode,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let identityVerificationSession: IdentityVerificationSession

  try {
    identityVerificationSession = await validateIdentityVerificationSessionToken(
      server,
      identityVerificationSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidIdentityVerificationSessionTokenError) {
      return { errorCode: "invalid_identity_verification_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionRevokeIdentityVerificationEmailCode,
      `failed to validate identity verification session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (identityVerificationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (identityVerificationSession.emailCodeHash === null) {
    return { errorCode: "email_code_not_issued" }
  }

  try {
    await revokeIdentityVerificationSessionEmailCode(server, identityVerificationSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionRevokeIdentityVerificationEmailCode,
      `failed to revoke identity verification session email code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyIdentityVerificationEmailCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  identityVerificationSessionToken: string,
  emailCode: string
): Promise<ActionResult<"verify_identity_verification_email_code">> {
  let authSession: AuthSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationEmailCode,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let identityVerificationSession: IdentityVerificationSession

  try {
    identityVerificationSession = await validateIdentityVerificationSessionToken(
      server,
      identityVerificationSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidIdentityVerificationSessionTokenError) {
      return { errorCode: "invalid_identity_verification_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationEmailCode,
      `failed to validate identity verification session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let userEmailAddress: string

  try {
    userEmailAddress = await getIdentityVerificationSessionUserEmailAddress(
      server,
      identityVerificationSession.id
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationEmailCode,
      `failed to get identity verification session user email address: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (identityVerificationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationEmailCode,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSession.verifyingAction,
    "email_code",
    identityVerificationSession
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (identityVerificationSession.emailCodeHash === null) {
    return { errorCode: "email_code_not_issued" }
  }

  if (identityVerificationSession.emailCodeSalt === null) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationEmailCode,
      "identity verification session email code salt not defined"
    )

    return { errorCode: "unexpected_error" }
  }

  if (
    !(await server.userEmailCodeVerificationAuthenticationRateLimit.consume(authSession.userId))
  ) {
    return { errorCode: "rate_limited" }
  }

  const emailCodeHash = await hashEmailCode(
    server,
    emailCode,
    identityVerificationSession.emailCodeSalt
  )

  if (!constantTimeCompare(identityVerificationSession.emailCodeHash, emailCodeHash)) {
    logIdentityVerificationEmailCodeVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      identityVerificationSession.id,
      identityVerificationSession.verifyingAction,
      identityVerificationSession.verifyingActionId,
      userEmailAddress
    )

    return { errorCode: "incorrect_email_code" }
  }

  try {
    await completeIdentityVerification(
      server,
      identityVerificationSession.id,
      identityVerificationSession.verifyingAction,
      [
        {
          exists: "verification",
          where: {
            targetId: identityVerificationSession.id,
            action: "identity_verification_email_code",
            codeHash: emailCodeHash
          }
        }
      ]
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationEmailCode,
      `failed to complete email address update identity verification: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logIdentityVerificationEmailCodeVerificationCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    identityVerificationSession.id,
    identityVerificationSession.verifyingAction,
    identityVerificationSession.verifyingActionId,
    userEmailAddress
  )

  return { values: { verifiedAction: identityVerificationSession.verifyingAction } }
}

export async function startEmailAddressUpdateAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string
): Promise<ActionResult<"start_email_address_update">> {
  let authSession: AuthSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartEmailAddressUpdate,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let emailAddressUpdateSession
  let emailAddressUpdateSessionSecret: Uint8Array
  let identityVerificationSession
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      emailAddressUpdateSession,
      emailAddressUpdateSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createEmailAddressUpdateSession(server, authSession.id))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartEmailAddressUpdate,
      `failed to create email address update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logEmailAddressUpdateStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    emailAddressUpdateSession.id,
    server.identityVerification ? identityVerificationSession.id : null
  )

  return {
    values: {
      emailAddressUpdateSessionToken: createSessionToken(
        emailAddressUpdateSession.id,
        emailAddressUpdateSessionSecret
      ),
      ...(server.identityVerification && {
        identityVerificationSessionToken: createSessionToken(
          identityVerificationSession.id,
          identityVerificationSessionSecret
        )
      })
    }
  }
}

export async function cancelEmailAddressUpdateAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  emailAddressUpdateSessionToken: string
): Promise<ActionResult<"cancel_email_address_update">> {
  let authSession: AuthSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelEmailAddressUpdate,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let emailAddressUpdateSession: EmailAddressUpdateSession

  try {
    emailAddressUpdateSession = await validateEmailAddressUpdateSessionToken(
      server,
      emailAddressUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidEmailAddressUpdateSessionTokenError) {
      return { errorCode: "invalid_email_address_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelEmailAddressUpdate,
      `failed to validate email address update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (emailAddressUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!emailAddressUpdateSession.identityVerified && server.identityVerification) {
    return { errorCode: "identity_not_verified" }
  }

  try {
    await deleteEmailAddressUpdateSession(server, emailAddressUpdateSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelEmailAddressUpdate,
      `failed to delete email address update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyEmailAddressUpdateUserPasswordAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  emailAddressUpdateSessionToken: string,
  password: string
): Promise<ActionResult<"verify_email_address_update_user_password">> {
  let authSession: AuthSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyEmailAddressUpdateUserPassword,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let emailAddressUpdateSession: EmailAddressUpdateSession

  try {
    emailAddressUpdateSession = await validateEmailAddressUpdateSessionToken(
      server,
      emailAddressUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidEmailAddressUpdateSessionTokenError) {
      return { errorCode: "invalid_email_address_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyEmailAddressUpdateUserPassword,
      `failed to validate email address update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (emailAddressUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (emailAddressUpdateSession.identityVerified) {
    return { errorCode: "user_identity_already_verified" }
  }

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyEmailAddressUpdateUserPassword,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSessionVerifyingActionEmailAddressUpdate,
    "password"
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (!(await server.userPasswordAuthenticationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (user.passwordHash === null || user.passwordSalt === null) {
    logEmailAddressUpdateUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      emailAddressUpdateSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  const passwordHash = await hashUserPassword(server, password, user.passwordSalt)

  if (!constantTimeCompare(user.passwordHash, passwordHash)) {
    logEmailAddressUpdateUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      emailAddressUpdateSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  logEmailAddressUpdateUserPasswordVerifiedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    emailAddressUpdateSession.id
  )

  try {
    await setEmailAddressUpdateAsUserIdentityVerified(server, emailAddressUpdateSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyEmailAddressUpdateUserPassword,
      `failed to set email address update session as user identity verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function setEmailAddressUpdateNewEmailAddressAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  emailAddressUpdateSessionToken: string,
  newEmailAddress: string | null
): Promise<ActionResult<"set_email_address_update_new_email_address">> {
  let authSession: AuthSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetEmailAddressUpdateNewEmailAddress,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let emailAddressUpdateSession: EmailAddressUpdateSession

  try {
    emailAddressUpdateSession = await validateEmailAddressUpdateSessionToken(
      server,
      emailAddressUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidEmailAddressUpdateSessionTokenError) {
      return { errorCode: "invalid_email_address_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetEmailAddressUpdateNewEmailAddress,
      `failed to validate email address update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (emailAddressUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!emailAddressUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  if (emailAddressUpdateSession.newEmailAddress !== null) {
    return { errorCode: "new_email_address_already_set" }
  }

  if (newEmailAddress === null) {
    let user
    let twoFactorMethods: TwoFactorMethod[] = []

    try {
      user = await getUser(server, authSession.userId)

      if (user.twoFactorEnabled) {
        twoFactorMethods = await getUserTwoFactorMethods(server, user.id)
      }
    } catch (error) {
      if (error instanceof ItemNotFoundError) {
        return { errorCode: "conflict" }
      }

      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionSetEmailAddressUpdateNewEmailAddress,
        `failed to get user: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    if (user.emailAddress === null) {
      return { errorCode: "email_address_not_set" }
    }

    if (twoFactorMethods.includes("email_code")) {
      return { errorCode: "used_for_two_factor" }
    }

    let emailAddress: string

    try {
      emailAddress = await completeEmailAddressRemoval(
        server,
        emailAddressUpdateSession.id,
        authSession.userId
      )
    } catch (error) {
      if (error instanceof LastSigninMethodError) {
        return { errorCode: "last_signin_method" }
      }

      if (error instanceof ItemNotFoundError) {
        return { errorCode: "conflict" }
      }

      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionSetEmailAddressUpdateNewEmailAddress,
        `failed to complete email address removal: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    logEmailAddressRemovalCompletedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      emailAddressUpdateSession.id,
      emailAddress
    )

    await sendNotificationEmail(
      server,
      requestId,
      clientIPAddress,
      actionSetEmailAddressUpdateNewEmailAddress,
      emailAddress,
      emailTypeEmailAddressRemovedNotification,
      server.emails.sendEmailAddressRemovedNotificationEmail
    )

    return { values: { emailAddressUpdateSessionToken: "" } }
  }

  if (!verifyAccountIdentifierEmailAddressPattern(newEmailAddress)) {
    return { errorCode: "invalid_email_address" }
  }

  let newEmailAddressAvailable: boolean

  try {
    newEmailAddressAvailable = await checkUserEmailAddressAvailability(server, newEmailAddress)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetEmailAddressUpdateNewEmailAddress,
      `failed to check user email address availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!newEmailAddressAvailable) {
    return { errorCode: "email_address_already_used" }
  }

  if (!(await server.unverifiedEmailAddressEmailRateLimit.consume(newEmailAddress))) {
    return { errorCode: "rate_limited" }
  }

  let newEmailAddressVerificationCode: string

  try {
    newEmailAddressVerificationCode = await setEmailAddressUpdateSessionNewEmailAddress(
      server,
      emailAddressUpdateSession.id,
      newEmailAddress
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetEmailAddressUpdateNewEmailAddress,
      `failed to set email address update session new email address: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail(
      server,
      newEmailAddress,
      newEmailAddressVerificationCode
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetEmailAddressUpdateNewEmailAddress,
      `failed to send email address update new email address verification code email: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestEmail(
    server,
    requestId,
    clientIPAddress,
    newEmailAddress,
    emailTypeEmailAddressUpdateNewEmailAddressVerificationCode
  )

  return { values: {} }
}

export async function sendEmailAddressUpdateNewEmailAddressVerificationCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  emailAddressUpdateSessionToken: string
): Promise<ActionResult<"send_email_address_update_new_email_address_verification_code">> {
  let authSession: AuthSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendEmailAddressUpdateNewEmailAddressVerificationCode,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let emailAddressUpdateSession: EmailAddressUpdateSession

  try {
    emailAddressUpdateSession = await validateEmailAddressUpdateSessionToken(
      server,
      emailAddressUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidEmailAddressUpdateSessionTokenError) {
      return { errorCode: "invalid_email_address_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendEmailAddressUpdateNewEmailAddressVerificationCode,
      `failed to validate email address update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (emailAddressUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!emailAddressUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  if (emailAddressUpdateSession.newEmailAddress === null) {
    return { errorCode: "new_email_address_not_set" }
  }

  if (
    !(await server.unverifiedEmailAddressEmailRateLimit.consume(
      emailAddressUpdateSession.newEmailAddress
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  let newEmailAddressVerificationCode: string

  try {
    newEmailAddressVerificationCode =
      await replaceEmailAddressUpdateSessionNewEmailAddressVerificationCode(
        server,
        emailAddressUpdateSession.id
      )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendEmailAddressUpdateNewEmailAddressVerificationCode,
      `failed to replace new email address verification code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail(
      server,
      emailAddressUpdateSession.newEmailAddress,
      newEmailAddressVerificationCode
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendEmailAddressUpdateNewEmailAddressVerificationCode,
      `failed to send email address update new email address verification code email: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestEmail(
    server,
    requestId,
    clientIPAddress,
    emailAddressUpdateSession.newEmailAddress,
    emailTypeEmailAddressUpdateNewEmailAddressVerificationCode
  )

  return { values: {} }
}

export async function verifyEmailAddressUpdateNewEmailAddressVerificationCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  emailAddressUpdateSessionToken: string,
  verificationCode: string
): Promise<ActionResult<"verify_email_address_update_new_email_address_verification_code">> {
  let authSession: AuthSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let emailAddressUpdateSession

  try {
    emailAddressUpdateSession = await validateEmailAddressUpdateSessionToken(
      server,
      emailAddressUpdateSessionToken,
      true
    )
  } catch (error) {
    if (error instanceof InvalidEmailAddressUpdateSessionTokenError) {
      return { errorCode: "invalid_email_address_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode,
      `failed to validate email address update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (emailAddressUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!emailAddressUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  if (emailAddressUpdateSession.newEmailAddress === null) {
    return { errorCode: "new_email_address_not_set" }
  }

  if (
    emailAddressUpdateSession.newEmailAddressVerificationCodeHash === null ||
    emailAddressUpdateSession.newEmailAddressVerificationCodeSalt === null
  ) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode,
      "new email address verification code not defined"
    )

    return { errorCode: "unexpected_error" }
  }

  if (
    !(await server.emailAddressVerificationRateLimit.consume(
      emailAddressUpdateSession.newEmailAddress
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  const newEmailAddressVerificationCodeHash = await hashEmailCode(
    server,
    verificationCode,
    emailAddressUpdateSession.newEmailAddressVerificationCodeSalt
  )

  if (
    !constantTimeCompare(
      emailAddressUpdateSession.newEmailAddressVerificationCodeHash,
      newEmailAddressVerificationCodeHash
    )
  ) {
    logEmailAddressUpdateNewEmailAddressVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      emailAddressUpdateSession.id,
      emailAddressUpdateSession.newEmailAddress
    )

    return { errorCode: "incorrect_verification_code" }
  }

  if (!emailAddressUpdateSession.newEmailAddressAvailable) {
    return { errorCode: "email_address_already_used" }
  }

  let oldUserEmailAddress: string | null

  try {
    oldUserEmailAddress = await completeEmailAddressUpdate(
      server,
      emailAddressUpdateSession,
      authSession.userId,
      newEmailAddressVerificationCodeHash
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode,
      `failed to complete email address update: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  // Another request already gave the user this address, so this change has ended too.
  if (oldUserEmailAddress === emailAddressUpdateSession.newEmailAddress) {
    server.authSessionCookies.set(emailAddressUpdateSessionTokenCookieName, "")
    return { errorCode: "email_address_already_used" }
  }

  logEmailAddressUpdateCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    emailAddressUpdateSession.id,
    emailAddressUpdateSession.newEmailAddress
  )

  if (oldUserEmailAddress !== null) {
    try {
      await sendEmailAddressUpdatedNotificationEmail(server, oldUserEmailAddress)

      if (server.emails.sendEmailAddressUpdatedNotificationEmail) {
        logRequestEmail(
          server,
          requestId,
          clientIPAddress,
          oldUserEmailAddress,
          emailTypeEmailAddressUpdatedNotification
        )
      }
    } catch (error) {
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode,
        `failed to send email address update email: ${String(error)}`
      )
    }
  }

  return { values: {} }
}

export const actionStartPasskeyRegistration = "start_passkey_registration"
export const actionCancelPasskeyRegistration = "cancel_passkey_registration"
export const actionSetPasskeyRegistrationPasskeyWebauthnCredential =
  "set_passkey_registration_passkey_webauthn_credential"
export const actionSetPasskeyRegistrationPasskeyName = "set_passkey_registration_passkey_name"

export const actionStartPasskeyDeletion = "start_passkey_deletion"
export const actionCancelPasskeyDeletion = "cancel_passkey_deletion"
export const actionConfirmPasskeyDeletion = "confirm_passkey_deletion"

export const actionStartAccountDeletion = "start_account_deletion"
export const actionCancelAccountDeletion = "cancel_account_deletion"
export const actionVerifyAccountDeletionUserPassword = "verify_account_deletion_user_password"
export const actionConfirmAccountDeletion = "confirm_account_deletion"

export async function startPasskeyRegistrationAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string
): Promise<ActionResult<"start_passkey_registration">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasskeyRegistration,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let userPasskeyCount: number

  try {
    userPasskeyCount = await getUserPasskeyCount(server, authSession.userId)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasskeyRegistration,
      `failed to get user passkey count: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (userPasskeyCount >= maxPasskeyCountLimit) {
    return { errorCode: "passkey_limit_reached" }
  }

  let passkeyRegistrationSession
  let passkeyRegistrationSessionSecret: Uint8Array
  let identityVerificationSession
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      passkeyRegistrationSession,
      passkeyRegistrationSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createPasskeyRegistrationSession(server, authSession.id))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasskeyRegistration,
      `failed to create passkey registration session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasskeyRegistrationStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    passkeyRegistrationSession.id,
    identityVerificationSession.id
  )

  const passkeyRegistrationSessionToken = createSessionToken(
    passkeyRegistrationSession.id,
    passkeyRegistrationSessionSecret
  )

  const identityVerificationSessionToken = createSessionToken(
    identityVerificationSession.id,
    identityVerificationSessionSecret
  )

  return { values: { passkeyRegistrationSessionToken, identityVerificationSessionToken } }
}

export async function cancelPasskeyRegistrationAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  passkeyRegistrationSessionToken: string
): Promise<ActionResult<"cancel_passkey_registration">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasskeyRegistration,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let passkeyRegistrationSession

  try {
    passkeyRegistrationSession = await validatePasskeyRegistrationSessionToken(
      server,
      passkeyRegistrationSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPasskeyRegistrationSessionTokenError) {
      return { errorCode: "invalid_passkey_registration_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasskeyRegistration,
      `failed to validate passkey registration session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passkeyRegistrationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!passkeyRegistrationSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  try {
    await deletePasskeyRegistrationSession(server, passkeyRegistrationSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasskeyRegistration,
      `failed to delete passkey registration session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function setPasskeyRegistrationPasskeyWebauthnCredentialAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  passkeyRegistrationSessionToken: string,
  webauthnAuthenticatorData: Uint8Array,
  webauthnClientDataJSON: Uint8Array
): Promise<ActionResult<"set_passkey_registration_passkey_webauthn_credential">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasskeyRegistrationPasskeyWebauthnCredential,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let passkeyRegistrationSession

  try {
    passkeyRegistrationSession = await validatePasskeyRegistrationSessionToken(
      server,
      passkeyRegistrationSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPasskeyRegistrationSessionTokenError) {
      return { errorCode: "invalid_passkey_registration_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasskeyRegistrationPasskeyWebauthnCredential,
      `failed to validate passkey registration session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passkeyRegistrationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!passkeyRegistrationSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  if (passkeyRegistrationSession.passkeyWebauthnCredentialId !== null) {
    return { errorCode: "webauthn_credential_already_set" }
  }

  let webauthnAuthenticator

  try {
    webauthnAuthenticator = parseAuthenticatorData(webauthnAuthenticatorData)
  } catch (error) {
    if (error instanceof InvalidOrUnknownCOSEPublicKeyError) {
      return { errorCode: "invalid_or_unsupported_public_key" }
    }

    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  try {
    validatePasskeyRegistrationWebauthnAuthenticator(server, webauthnAuthenticator)
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" }
  }

  let webauthnClient

  try {
    webauthnClient = parseClientDataJSON(webauthnClientDataJSON)
  } catch {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  if (passkeyRegistrationSession.passkeyRegistrationChallenge === null) {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  try {
    validatePasskeyRegistrationWebauthnClient(
      server,
      webauthnClient,
      passkeyRegistrationSession.passkeyRegistrationChallenge
    )
  } catch {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  const attestedCredential = webauthnAuthenticator.attestedCredential!

  let webauthnCredentialIdAvailable: boolean

  try {
    webauthnCredentialIdAvailable = await checkPasskeyWebauthnCredentialIdAvailability(
      server,
      attestedCredential.credentialId
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasskeyRegistrationPasskeyWebauthnCredential,
      `failed to check passkey webauthn credential id availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!webauthnCredentialIdAvailable) {
    return { errorCode: "webauthn_credential_id_already_used" }
  }

  try {
    await setPasskeyRegistrationSessionPasskeyWebauthnCredential(
      server,
      passkeyRegistrationSession.id,
      attestedCredential.credentialId,
      attestedCredential.cosePublicKey,
      attestedCredential.aaguid
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasskeyRegistrationPasskeyWebauthnCredential,
      `failed to set passkey registration session passkey webauthn credential: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function setPasskeyRegistrationPasskeyNameAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  passkeyRegistrationSessionToken: string,
  passkeyName: string
): Promise<ActionResult<"set_passkey_registration_passkey_name">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasskeyRegistrationPasskeyName,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let passkeyRegistrationSession

  try {
    passkeyRegistrationSession = await validatePasskeyRegistrationSessionToken(
      server,
      passkeyRegistrationSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPasskeyRegistrationSessionTokenError) {
      return { errorCode: "invalid_passkey_registration_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasskeyRegistrationPasskeyName,
      `failed to validate passkey registration session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passkeyRegistrationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!passkeyRegistrationSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  if (passkeyRegistrationSession.passkeyWebauthnCredentialId === null) {
    return { errorCode: "webauthn_credential_not_set" }
  }

  if (!verifyPasskeyNamePattern(passkeyName)) {
    return { errorCode: "invalid_passkey_name" }
  }

  if (passkeyRegistrationSession.passkeyCOSEPublicKey === null) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasskeyRegistrationPasskeyName,
      "passkey registration session passkey cose public key not defined"
    )

    return { errorCode: "unexpected_error" }
  }

  if (passkeyRegistrationSession.passkeyWebauthnAuthenticatorId === null) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasskeyRegistrationPasskeyName,
      "passkey registration session passkey webauthn authenticator id not defined"
    )

    return { errorCode: "unexpected_error" }
  }

  let userPasskeyCount: number

  try {
    userPasskeyCount = await getUserPasskeyCount(server, authSession.userId)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasskeyRegistrationPasskeyName,
      `failed to get user passkey count: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (userPasskeyCount >= maxPasskeyCountLimit) {
    return { errorCode: "passkey_limit_reached" }
  }

  let webauthnCredentialIdAvailable: boolean

  try {
    webauthnCredentialIdAvailable = await checkPasskeyWebauthnCredentialIdAvailability(
      server,
      passkeyRegistrationSession.passkeyWebauthnCredentialId
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasskeyRegistrationPasskeyName,
      `failed to check passkey webauthn credential id availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!webauthnCredentialIdAvailable) {
    return { errorCode: "webauthn_credential_id_already_used" }
  }

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasskeyRegistrationPasskeyName,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let passkey

  try {
    passkey = await completePasskeyRegistration(
      server,
      passkeyRegistrationSession,
      authSession.userId,
      passkeyName
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasskeyRegistrationPasskeyName,
      `failed to complete passkey registration: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasskeyRegistrationCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    passkeyRegistrationSession.id,
    passkey.id
  )

  if (user.emailAddress !== null) {
    try {
      await sendPasskeyRegisteredNotificationEmail(server, user.emailAddress, passkey.name)

      if (server.emails.sendPasskeyRegisteredNotificationEmail) {
        logRequestEmail(
          server,
          requestId,
          clientIPAddress,
          user.emailAddress,
          emailTypePasskeyRegisteredNotification
        )
      }
    } catch (error) {
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionSetPasskeyRegistrationPasskeyName,
        `failed to send passkey registered notification email: ${String(error)}`
      )
    }
  }

  return { values: {} }
}

export async function startPasskeyDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  passkeyId: string
): Promise<ActionResult<"start_passkey_deletion">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasskeyDeletion,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let passkey

  try {
    passkey = await getPasskey(server, passkeyId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "passkey_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasskeyDeletion,
      `failed to get passkey: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passkey.userId !== authSession.userId) {
    return { errorCode: "passkey_not_found" }
  }

  let otherSigninMethodAvailable: boolean

  try {
    otherSigninMethodAvailable = await checkOtherSigninMethod(server, authSession.userId, {
      passkeyId: passkey.id
    })
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasskeyDeletion,
      `failed to check other signin method: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!otherSigninMethodAvailable) {
    return { errorCode: "last_signin_method" }
  }

  let passkeyDeletionSession
  let passkeyDeletionSessionSecret: Uint8Array
  let identityVerificationSession
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      passkeyDeletionSession,
      passkeyDeletionSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createPasskeyDeletionSession(server, authSession.id, passkey.id))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasskeyDeletion,
      `failed to create passkey deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasskeyDeletionStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    passkeyDeletionSession.id,
    passkeyDeletionSession.passkeyId,
    identityVerificationSession.id
  )

  const passkeyDeletionSessionToken = createSessionToken(
    passkeyDeletionSession.id,
    passkeyDeletionSessionSecret
  )

  const identityVerificationSessionToken = createSessionToken(
    identityVerificationSession.id,
    identityVerificationSessionSecret
  )

  return { values: { passkeyDeletionSessionToken, identityVerificationSessionToken } }
}

export async function cancelPasskeyDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  passkeyDeletionSessionToken: string
): Promise<ActionResult<"cancel_passkey_deletion">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasskeyDeletion,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let passkeyDeletionSession

  try {
    passkeyDeletionSession = await validatePasskeyDeletionSessionToken(
      server,
      passkeyDeletionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPasskeyDeletionSessionTokenError) {
      return { errorCode: "invalid_passkey_deletion_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasskeyDeletion,
      `failed to validate passkey deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passkeyDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!passkeyDeletionSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  try {
    await deletePasskeyDeletionSession(server, passkeyDeletionSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasskeyDeletion,
      `failed to delete passkey deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function confirmPasskeyDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  passkeyDeletionSessionToken: string
): Promise<ActionResult<"confirm_passkey_deletion">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmPasskeyDeletion,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let passkeyDeletionSession

  try {
    passkeyDeletionSession = await validatePasskeyDeletionSessionToken(
      server,
      passkeyDeletionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPasskeyDeletionSessionTokenError) {
      return { errorCode: "invalid_passkey_deletion_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmPasskeyDeletion,
      `failed to validate passkey deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passkeyDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!passkeyDeletionSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmPasskeyDeletion,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let passkeyName: string

  try {
    passkeyName = await completePasskeyDeletion(
      server,
      passkeyDeletionSession.id,
      authSession.userId,
      passkeyDeletionSession.passkeyId
    )
  } catch (error) {
    if (error instanceof LastSigninMethodError) {
      return { errorCode: "last_signin_method" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmPasskeyDeletion,
      `failed to complete passkey deletion: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasskeyDeletionCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    passkeyDeletionSession.id,
    passkeyDeletionSession.passkeyId
  )

  if (user.emailAddress !== null) {
    try {
      await sendPasskeyDeletedNotificationEmail(server, user.emailAddress, passkeyName)

      if (server.emails.sendPasskeyDeletedNotificationEmail) {
        logRequestEmail(
          server,
          requestId,
          clientIPAddress,
          user.emailAddress,
          emailTypePasskeyDeletedNotification
        )
      }
    } catch (error) {
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionConfirmPasskeyDeletion,
        `failed to send passkey deleted notification email: ${String(error)}`
      )
    }
  }

  return { values: {} }
}

export async function startAccountDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string
): Promise<ActionResult<"start_account_deletion">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartAccountDeletion,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let accountDeletionSession
  let accountDeletionSessionSecret: Uint8Array
  let identityVerificationSession
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      accountDeletionSession,
      accountDeletionSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createAccountDeletionSession(server, authSession.id))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartAccountDeletion,
      `failed to create account deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logAccountDeletionStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    accountDeletionSession.id,
    server.identityVerification ? identityVerificationSession.id : null
  )

  const accountDeletionSessionToken = createSessionToken(
    accountDeletionSession.id,
    accountDeletionSessionSecret
  )

  if (!server.identityVerification) {
    return { values: { accountDeletionSessionToken } }
  }

  const identityVerificationSessionToken = createSessionToken(
    identityVerificationSession.id,
    identityVerificationSessionSecret
  )

  return { values: { accountDeletionSessionToken, identityVerificationSessionToken } }
}

export async function cancelAccountDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  accountDeletionSessionToken: string
): Promise<ActionResult<"cancel_account_deletion">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelAccountDeletion,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let accountDeletionSession

  try {
    accountDeletionSession = await validateAccountDeletionSessionToken(
      server,
      accountDeletionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidAccountDeletionSessionTokenError) {
      return { errorCode: "invalid_account_deletion_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelAccountDeletion,
      `failed to validate account deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (accountDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!accountDeletionSession.identityVerified && server.identityVerification) {
    return { errorCode: "identity_not_verified" }
  }

  try {
    await deleteAccountDeletionSession(server, accountDeletionSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelAccountDeletion,
      `failed to delete account deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyAccountDeletionUserPasswordAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  accountDeletionSessionToken: string,
  password: string
): Promise<ActionResult<"verify_account_deletion_user_password">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyAccountDeletionUserPassword,
      `failed to validate session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let accountDeletionSession

  try {
    accountDeletionSession = await validateAccountDeletionSessionToken(
      server,
      accountDeletionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidAccountDeletionSessionTokenError) {
      return { errorCode: "invalid_account_deletion_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyAccountDeletionUserPassword,
      `failed to validate account deletion session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (accountDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (accountDeletionSession.identityVerified) {
    return { errorCode: "user_identity_already_verified" }
  }

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyAccountDeletionUserPassword,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSessionVerifyingActionAccountDeletion,
    "password"
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (!(await server.userPasswordAuthenticationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (user.passwordHash === null || user.passwordSalt === null) {
    logAccountDeletionUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      accountDeletionSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  const passwordHash = await hashUserPassword(server, password, user.passwordSalt)

  if (!constantTimeCompare(user.passwordHash, passwordHash)) {
    logAccountDeletionUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      accountDeletionSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  try {
    await setAccountDeletionSessionAsUserIdentityVerified(server, accountDeletionSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyAccountDeletionUserPassword,
      `failed to set account deletion session as user identity verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logAccountDeletionUserPasswordVerifiedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    accountDeletionSession.id
  )

  return { values: {} }
}

export async function confirmAccountDeletionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  accountDeletionSessionToken: string
): Promise<ActionResult<"confirm_account_deletion">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmAccountDeletion,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let accountDeletionSession

  try {
    accountDeletionSession = await validateAccountDeletionSessionToken(
      server,
      accountDeletionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidAccountDeletionSessionTokenError) {
      return { errorCode: "invalid_account_deletion_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmAccountDeletion,
      `failed to validate account deletion session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (accountDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!accountDeletionSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  try {
    await completeAccountDeletion(server, accountDeletionSession.id, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmAccountDeletion,
      `failed to complete account deletion: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logAccountDeletionCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    accountDeletionSession.id
  )

  await callOnAccountDeleted(
    server,
    requestId,
    clientIPAddress,
    actionConfirmAccountDeletion,
    authSession.userId
  )

  return { values: {} }
}

export const actionStartPasswordUpdate = "start_password_update"
export const actionCancelPasswordUpdate = "cancel_password_update"
export const actionVerifyPasswordUpdateUserPassword = "verify_password_update_user_password"
export const actionSetPasswordUpdateNewPassword = "set_password_update_new_password"

export const actionStartPasswordReset = "start_password_reset"
export const actionCancelPasswordReset = "cancel_password_reset"
export const actionVerifyPasswordResetEmailCode = "verify_password_reset_email_code"
export const actionSetPasswordResetNewPassword = "set_password_reset_new_password"

export async function startPasswordUpdateSessionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string
): Promise<ActionResult<"start_password_update">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasswordUpdate,
      `failed to validate session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasswordUpdate,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (user.passkeyOnly) {
    return { errorCode: "passkey_required" }
  }

  const initialPassword = user.passwordHash === null

  // Without identity verification, a first password is set by resetting it.
  if (initialPassword && !server.passwordlessIdentityVerification) {
    return { errorCode: "password_not_set" }
  }

  let passwordUpdateSession
  let passwordUpdateSessionSecret: Uint8Array
  let identityVerificationSession: IdentityVerificationSession | null
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      passwordUpdateSession,
      passwordUpdateSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createPasswordUpdateSession(
      server,
      authSession.id,
      initialPassword,
      user.twoFactorEnabled
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasswordUpdate,
      `failed to create password update: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasswordUpdateStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    passwordUpdateSession.id,
    identityVerificationSession?.id ?? null
  )

  const passwordUpdateSessionToken = createSessionToken(
    passwordUpdateSession.id,
    passwordUpdateSessionSecret
  )

  if (identityVerificationSession === null) {
    return { values: { passwordUpdateSessionToken } }
  }

  const identityVerificationSessionToken = createSessionToken(
    identityVerificationSession.id,
    identityVerificationSessionSecret
  )

  return { values: { passwordUpdateSessionToken, identityVerificationSessionToken } }
}

export async function cancelPasswordUpdateSessionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  passwordUpdateSessionToken: string
): Promise<ActionResult<"cancel_password_update">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasswordUpdate,
      `failed to validate session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let passwordUpdateSession

  try {
    passwordUpdateSession = await validatePasswordUpdateSessionToken(
      server,
      passwordUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPasswordUpdateSessionTokenError) {
      return { errorCode: "invalid_password_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasswordUpdate,
      `failed to validate password update session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passwordUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  try {
    await deletePasswordUpdateSession(server, passwordUpdateSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasswordUpdate,
      `failed to delete password update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyPasswordUpdateSessionUserPasswordAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  passwordUpdateSessionToken: string,
  password: string
): Promise<ActionResult<"verify_password_update_user_password">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordUpdateUserPassword,
      `failed to validate session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let passwordUpdateSession

  try {
    passwordUpdateSession = await validatePasswordUpdateSessionToken(
      server,
      passwordUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPasswordUpdateSessionTokenError) {
      return { errorCode: "invalid_password_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordUpdateUserPassword,
      `failed to validate password update session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passwordUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (passwordUpdateSession.identityVerified) {
    return { errorCode: "user_identity_already_verified" }
  }

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordUpdateUserPassword,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (user.twoFactorEnabled) {
    return { errorCode: "two_factor_required" }
  }

  if (!(await server.userPasswordAuthenticationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  let passwordCorrect = false

  if (user.passwordHash !== null && user.passwordSalt !== null) {
    const passwordHash = await hashUserPassword(server, password, user.passwordSalt)
    passwordCorrect = constantTimeCompare(user.passwordHash, passwordHash)
  }

  if (!passwordCorrect) {
    logPasswordUpdateUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      passwordUpdateSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  logPasswordUpdateUserPasswordVerifiedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    passwordUpdateSession.id
  )

  try {
    await setPasswordUpdateSessionAsUserIdentityVerified(server, passwordUpdateSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordUpdateUserPassword,
      `failed to set password update session as user identity verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function setPasswordUpdateSessionNewPasswordAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  passwordUpdateSessionToken: string,
  newPassword: string | null
): Promise<ActionResult<"set_password_update_new_password">> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasswordUpdateNewPassword,
      `failed to validate session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let passwordUpdateSession

  try {
    passwordUpdateSession = await validatePasswordUpdateSessionToken(
      server,
      passwordUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPasswordUpdateSessionTokenError) {
      return { errorCode: "invalid_password_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasswordUpdateNewPassword,
      `failed to validate password update session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passwordUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!passwordUpdateSession.identityVerified) {
    return { errorCode: "user_identity_not_verified" }
  }

  if (newPassword === null) {
    let user

    try {
      user = await getUser(server, authSession.userId)
    } catch (error) {
      if (error instanceof ItemNotFoundError) {
        return { errorCode: "conflict" }
      }

      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionSetPasswordUpdateNewPassword,
        `failed to get user: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    if (user.passwordHash === null) {
      return { errorCode: "password_not_set" }
    }

    try {
      await completePasswordRemoval(server, passwordUpdateSession.id, authSession.userId)
    } catch (error) {
      if (error instanceof LastSigninMethodError) {
        return { errorCode: "last_signin_method" }
      }

      if (error instanceof ItemNotFoundError) {
        return { errorCode: "conflict" }
      }

      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionSetPasswordUpdateNewPassword,
        `failed to complete password removal: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    logPasswordRemovalCompletedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      passwordUpdateSession.id
    )

    await sendNotificationEmail(
      server,
      requestId,
      clientIPAddress,
      actionSetPasswordUpdateNewPassword,
      user.emailAddress,
      emailTypePasswordRemovedNotification,
      server.emails.sendPasswordRemovedEmail
    )

    return { values: {} }
  }

  if (!verifyUserPasswordPattern(newPassword)) {
    return { errorCode: "invalid_password" }
  }

  let user: User | undefined

  if (server.validatePassword !== null) {
    try {
      user = await getUser(server, authSession.userId)
    } catch (error) {
      if (error instanceof ItemNotFoundError) {
        return { errorCode: "conflict" }
      }

      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionSetPasswordUpdateNewPassword,
        `failed to get user: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    const validationResult = await runPasswordValidation(
      server,
      requestId,
      clientIPAddress,
      actionSetPasswordUpdateNewPassword,
      {
        password: newPassword,
        emailAddress: user.emailAddress,
        phoneNumber: user.phoneNumber,
        username: user.username,
        request: server.request
      }
    )

    if (validationResult !== "ok") {
      return { errorCode: validationResult }
    }
  }

  let newPasswordStrong: boolean

  try {
    newPasswordStrong = await verifyUserPasswordStrength(newPassword)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasswordUpdateNewPassword,
      `failed to verify user password strength: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!newPasswordStrong) {
    return { errorCode: "weak_password" }
  }

  if (!(await server.userSetPasswordRateLimit.consume(authSession.userId))) {
    return { errorCode: "rate_limited" }
  }

  if (user === undefined) {
    try {
      user = await getUser(server, authSession.userId)
    } catch (error) {
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionSetPasswordUpdateNewPassword,
        `failed to get user: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }
  }

  try {
    await completePasswordUpdateSession(
      server,
      passwordUpdateSession.id,
      authSession.userId,
      newPassword
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasswordUpdateNewPassword,
      `failed to complete password update: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasswordUpdateCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    passwordUpdateSession.id
  )

  if (user.emailAddress !== null) {
    try {
      await sendPasswordUpdatedEmail(server, user.emailAddress)

      if (server.emails.sendPasswordUpdatedEmail) {
        logRequestEmail(
          server,
          requestId,
          clientIPAddress,
          user.emailAddress,
          emailTypePasswordUpdatedNotification
        )
      }
    } catch (error) {
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionSetPasswordUpdateNewPassword,
        `failed to send password update email: ${String(error)}`
      )
    }
  }

  return { values: {} }
}

export async function startPasswordResetAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  emailAddress: string,
  startedWithUsername = false
): Promise<ActionResult<"start_password_reset">> {
  if (!verifyAccountIdentifierEmailAddressPattern(emailAddress)) {
    return { errorCode: "invalid_email_address" }
  }

  let user

  try {
    user = await getUserByEmailAddress(server, emailAddress)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "user_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasswordReset,
      `failed to get user by email address: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (user.passkeyOnly) {
    return { errorCode: "passkey_required" }
  }

  if (!(await server.userEmailCodeRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  let passwordResetSession
  let passwordResetSessionSecret: Uint8Array
  let emailCode: string

  try {
    ;({ passwordResetSession, passwordResetSessionSecret, emailCode } =
      await createPasswordResetFromUserEmailAddress(
        server,
        user.id,
        user.emailAddress,
        startedWithUsername
      ))
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasswordReset,
      `failed to create password reset: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasswordResetStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    passwordResetSession.id,
    passwordResetSession.userId,
    user.emailAddress
  )

  try {
    await sendPasswordResetEmailCodeEmail(server, user.emailAddress, emailCode)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasswordReset,
      `failed to send password reset verification email: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestEmail(
    server,
    requestId,
    clientIPAddress,
    user.emailAddress,
    emailTypePasswordResetEmailCode
  )

  const passwordResetSessionToken = createSessionToken(
    passwordResetSession.id,
    passwordResetSessionSecret
  )

  return { values: { passwordResetSessionToken } }
}

export async function cancelPasswordResetAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  passwordResetSessionToken: string
): Promise<ActionResult<"cancel_password_reset">> {
  let passwordResetSession

  try {
    passwordResetSession = await validatePasswordResetToken(server, passwordResetSessionToken)
  } catch (error) {
    if (error instanceof InvalidPasswordResetTokenError) {
      return { errorCode: "invalid_password_reset_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasswordReset,
      `failed to validate password reset session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await deletePasswordResetSession(server, passwordResetSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPasswordReset,
      `failed to delete password reset session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyPasswordResetEmailCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  passwordResetSessionToken: string,
  emailCode: string
): Promise<ActionResult<"verify_password_reset_email_code">> {
  let passwordResetSession

  try {
    passwordResetSession = await validatePasswordResetToken(server, passwordResetSessionToken)
  } catch (error) {
    if (error instanceof InvalidPasswordResetTokenError) {
      return { errorCode: "invalid_password_reset_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordResetEmailCode,
      `failed to validate password reset session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passwordResetSession.identityVerified) {
    return { errorCode: "user_identity_already_verified" }
  }

  if (passwordResetSession.emailCodeHash === null || passwordResetSession.emailCodeSalt === null) {
    return { errorCode: "email_code_not_issued" }
  }

  let userEmailAddress: string

  try {
    userEmailAddress = await getPasswordResetUserEmailAddress(server, passwordResetSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordResetEmailCode,
      `failed to get password reset session user email address: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (
    !(await server.userPasswordResetCodeVerificationRateLimit.consume(passwordResetSession.userId))
  ) {
    return { errorCode: "rate_limited" }
  }

  const emailCodeHash = await hashPasswordResetEmailCode(
    server,
    emailCode,
    passwordResetSession.emailCodeSalt
  )

  if (!constantTimeCompare(passwordResetSession.emailCodeHash, emailCodeHash)) {
    logPasswordResetCodeVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      passwordResetSession.id,
      passwordResetSession.userId,
      userEmailAddress
    )

    return { errorCode: "incorrect_email_code" }
  }

  logPasswordResetCodeVerifiedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    passwordResetSession.id,
    passwordResetSession.userId,
    userEmailAddress
  )

  let twoFactorVerified: boolean

  try {
    ;({ twoFactorVerified } = await setPasswordResetSessionAsUserIdentityVerified(
      server,
      passwordResetSession.id,
      passwordResetSession.userId,
      "email_code"
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordResetEmailCode,
      `failed to set password reset session as user identity verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let user

  try {
    user = await getUser(server, passwordResetSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordResetEmailCode,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (user.twoFactorEnabled && !twoFactorVerified) {
    return await startTwoFactorVerification(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordResetEmailCode,
      user.id,
      passwordResetSession.id
    )
  }

  return { values: {} }
}

export async function setPasswordResetNewPasswordAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  passwordResetSessionToken: string,
  newPassword: string
): Promise<ActionResult<"set_password_reset_new_password">> {
  let passwordResetSession

  try {
    passwordResetSession = await validatePasswordResetToken(server, passwordResetSessionToken, true)
  } catch (error) {
    if (error instanceof InvalidPasswordResetTokenError) {
      return { errorCode: "invalid_password_reset_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasswordResetNewPassword,
      `failed to validate password reset session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!passwordResetSession.identityVerified) {
    return { errorCode: "verification_code_not_verified" }
  }

  const { user } = passwordResetSession

  if (!user) {
    return { errorCode: "conflict" }
  }

  if (user.twoFactorEnabled && !passwordResetSession.twoFactorVerified) {
    return { errorCode: "two_factor_not_verified" }
  }

  if (!verifyUserPasswordPattern(newPassword)) {
    return { errorCode: "invalid_password" }
  }

  if (server.validatePassword !== null) {
    let fullUser: User

    try {
      fullUser = await getUser(server, passwordResetSession.userId)
    } catch (error) {
      if (error instanceof ItemNotFoundError) {
        return { errorCode: "conflict" }
      }

      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionSetPasswordResetNewPassword,
        `failed to get user: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    const validationResult = await runPasswordValidation(
      server,
      requestId,
      clientIPAddress,
      actionSetPasswordResetNewPassword,
      {
        password: newPassword,
        emailAddress: fullUser.emailAddress,
        phoneNumber: fullUser.phoneNumber,
        username: fullUser.username,
        request: server.request
      }
    )

    if (validationResult !== "ok") {
      return { errorCode: validationResult }
    }
  }

  let newPasswordStrong: boolean

  try {
    newPasswordStrong = await verifyUserPasswordStrength(newPassword)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasswordResetNewPassword,
      `failed to verify user password strength: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!newPasswordStrong) {
    return { errorCode: "weak_password" }
  }

  if (!(await server.userSetPasswordRateLimit.consume(passwordResetSession.userId))) {
    return { errorCode: "rate_limited" }
  }

  let signinAllowed: boolean

  try {
    signinAllowed = await isSigninAllowed(server, passwordResetSession.userId)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasswordResetNewPassword,
      `failed to check if signin is allowed: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signinAllowed) {
    return { errorCode: "signin_not_allowed" }
  }

  if (await isAccountLimitReached(server, passwordResetSession.userId)) {
    return { errorCode: "account_limit_reached" }
  }

  let authSession
  let authSessionSecret: Uint8Array
  // A reset by phone goes on when the email address changes, so it can be another one by now.
  let userEmailAddress: string | null

  try {
    ;({ authSession, authSessionSecret, userEmailAddress } = await completePasswordReset(
      server,
      passwordResetSession.id,
      passwordResetSession.userId,
      newPassword
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPasswordResetNewPassword,
      `failed to complete password reset: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasswordResetCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    passwordResetSession.id,
    passwordResetSession.userId,
    userEmailAddress,
    authSession.id
  )

  if (userEmailAddress !== null) {
    try {
      await sendPasswordUpdatedEmail(server, userEmailAddress)

      if (server.emails.sendPasswordUpdatedEmail) {
        logRequestEmail(
          server,
          requestId,
          clientIPAddress,
          userEmailAddress,
          emailTypePasswordUpdatedNotification
        )
      }
    } catch (error) {
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionSetPasswordResetNewPassword,
        `failed to send password update email: ${String(error)}`
      )
    }
  }

  await callOnSignin(
    server,
    requestId,
    clientIPAddress,
    actionSetPasswordResetNewPassword,
    passwordResetSession.userId,
    authSession.id
  )

  return { values: { authSessionToken: createSessionToken(authSession.id, authSessionSecret) } }
}
