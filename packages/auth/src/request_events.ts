import {
  identityVerificationSessionVerifyingActionAccountDeletion,
  identityVerificationSessionVerifyingActionApplicationAction,
  identityVerificationSessionVerifyingActionSessionDeletion,
  identityVerificationSessionVerifyingActionEmailAddressUpdate,
  identityVerificationSessionVerifyingActionOAuthAccountConnection,
  identityVerificationSessionVerifyingActionOAuthAccountDisconnection,
  identityVerificationSessionVerifyingActionPasskeyDeletion,
  identityVerificationSessionVerifyingActionPasskeyRegistration,
  identityVerificationSessionVerifyingActionPasskeyOnlyUpdate,
  identityVerificationSessionVerifyingActionPasswordUpdate,
  identityVerificationSessionVerifyingActionPhoneNumberUpdate,
  identityVerificationSessionVerifyingActionRecoveryCodeGeneration,
  identityVerificationSessionVerifyingActionTwoFactorDeletion,
  identityVerificationSessionVerifyingActionTwoFactorRegistration,
  identityVerificationSessionVerifyingActionUsernameUpdate,
  type IdentityVerificationSession
} from "./identity_verification"
import {
  type ActionLogger,
  logActionEvent,
  type Logger,
  logRequestEvent,
  type RequestEventTags
} from "./logging"

export const requestEventSignupStarted = "signup_started"
export const requestEventSignupEmailAddressVerified = "signup_email_address_verified"
export const requestEventSignupEmailAddressVerificationFailed =
  "signup_email_address_verification_failed"
export const requestEventSignupCompletedWithoutPasskeyRegistration =
  "signup_completed_without_passkey_registration"
export const requestEventSignupCompletedWithPasskeyRegistration =
  "signup_completed_with_passkey_registration"
export const requestEventEmailCodeSigninStarted = "email_code_signin_started"
export const requestEventEmailCodeSigninCompleted = "email_code_signin_completed"
export const requestEventEmailCodeSigninEmailCodeVerificationFailed =
  "email_code_signin_email_code_verification_failed"
export const requestEventPasskeySigninStarted = "passkey_signin_started"
export const requestEventPasskeySigninCompleted = "passkey_signin_completed"
export const requestEventPasskeySigninSignatureVerificationFailed =
  "passkey_signin_signature_verification_failed"
export const requestEventIdentityVerificationPasskeyVerificationCompleted =
  "identity_verification_passkey_verification_completed"
export const requestEventIdentityVerificationPasskeyWebauthnSignatureVerificationFailed =
  "identity_verification_passkey_verification_webauthn_signature_verification_failed"
export const requestEventIdentityVerificationEmailCodeIssued =
  "identity_verification_email_code_issued"
export const requestEventIdentityVerificationEmailCodeVerificationCompleted =
  "identity_verification_email_code_verification_completed"
export const requestEventIdentityVerificationEmailCodeVerificationFailed =
  "identity_verification_email_code_verification_failed"
export const requestEventEmailAddressUpdateStarted = "email_address_update_started"
export const requestEventEmailAddressUpdateCompleted = "email_address_update_completed"
export const requestEventEmailAddressUpdateNewEmailAddressVerificationFailed =
  "email_address_update_new_email_address_verification_failed"
export const requestEventPasskeyRegistrationStarted = "passkey_registration_started"
export const requestEventPasskeyRegistrationCompleted = "passkey_registration_completed"
export const requestEventPasskeyDeletionStarted = "passkey_deletion_started"
export const requestEventPasskeyDeletionCompleted = "passkey_deletion_completed"
export const requestEventApplicationActionStarted = "application_action_started"
export const requestEventApplicationActionCompleted = "application_action_completed"
export const requestEventApplicationActionUserPasswordVerified =
  "application_action_user_password_verified"
export const requestEventApplicationActionUserPasswordVerificationFailed =
  "application_action_user_password_verification_failed"
export const requestEventSessionDeletionStarted = "session_deletion_started"
export const requestEventSessionDeletionCompleted = "session_deletion_completed"
export const requestEventSessionDeletionUserPasswordVerified =
  "session_deletion_user_password_verified"
export const requestEventSessionDeletionUserPasswordVerificationFailed =
  "session_deletion_user_password_verification_failed"
export const requestEventAccountDeletionStarted = "account_deletion_started"
export const requestEventAccountDeletionCompleted = "account_deletion_completed"
export const requestEventSignupCompleted = "signup_completed"
export const requestEventSignedIn = "signed_in"
export const requestEventSigninPasswordVerificationFailed = "signin_password_verification_failed"
export const requestEventEmailAddressUpdateUserPasswordVerified =
  "email_address_update_user_password_verified"
export const requestEventEmailAddressUpdateUserPasswordVerificationFailed =
  "email_address_update_user_password_verification_failed"
export const requestEventPasswordUpdateStarted = "password_update_started"
export const requestEventPasswordUpdateUserPasswordVerified =
  "password_update_user_password_verified"
export const requestEventPasswordUpdateUserPasswordVerificationFailed =
  "password_update_user_password_verification_failed"
export const requestEventPasswordUpdateCompleted = "password_update_completed"
export const requestEventAccountDeletionUserPasswordVerified =
  "account_deletion_user_password_verified"
export const requestEventAccountDeletionUserPasswordVerificationFailed =
  "account_deletion_user_password_verification_failed"
export const requestEventPasswordResetStarted = "password_reset_started"
export const requestEventPasswordResetCodeVerified = "password_reset_code_verified"
export const requestEventPasswordResetCodeVerificationFailed =
  "password_reset_code_verification_failed"
export const requestEventPasswordResetCompleted = "password_reset_completed"
export const requestEventIdentityVerificationOAuthVerificationCompleted =
  "identity_verification_oauth_verification_completed"
export const requestEventIdentityVerificationOAuthVerificationFailed =
  "identity_verification_oauth_verification_failed"
export const requestEventSignupPhoneNumberVerified = "signup_phone_number_verified"
export const requestEventSignupPhoneNumberVerificationFailed =
  "signup_phone_number_verification_failed"
export const requestEventPhoneCodeSigninStarted = "phone_code_signin_started"
export const requestEventPhoneCodeSigninCompleted = "phone_code_signin_completed"
export const requestEventPhoneCodeSigninPhoneCodeVerificationFailed =
  "phone_code_signin_phone_code_verification_failed"
export const requestEventIdentityVerificationPhoneCodeIssued =
  "identity_verification_phone_code_issued"
export const requestEventIdentityVerificationPhoneCodeVerificationCompleted =
  "identity_verification_phone_code_verification_completed"
export const requestEventIdentityVerificationPhoneCodeVerificationFailed =
  "identity_verification_phone_code_verification_failed"
export const requestEventPhoneNumberUpdateStarted = "phone_number_update_started"
export const requestEventPhoneNumberUpdateCompleted = "phone_number_update_completed"
export const requestEventPhoneNumberUpdateNewPhoneNumberVerificationFailed =
  "phone_number_update_new_phone_number_verification_failed"
export const requestEventPhoneNumberUpdateUserPasswordVerified =
  "phone_number_update_user_password_verified"
export const requestEventPhoneNumberUpdateUserPasswordVerificationFailed =
  "phone_number_update_user_password_verification_failed"
export const requestEventUsernameUpdated = "username_updated"
export const requestEventOAuthSigninStarted = "oauth_signin_started"
export const requestEventOAuthSigninCompleted = "oauth_signin_completed"
export const requestEventOAuthSigninCompletedWithAccountConnection =
  "oauth_signin_completed_with_account_connection"
export const requestEventOAuthSigninCompletedWithSignup = "oauth_signin_completed_with_signup"
export const requestEventOAuthAccountConnectionStarted = "oauth_account_connection_started"
export const requestEventOAuthAccountConnectionCompleted = "oauth_account_connection_completed"
export const requestEventOAuthAccountDisconnectionStarted = "oauth_account_disconnection_started"
export const requestEventOAuthAccountDisconnectionCompleted =
  "oauth_account_disconnection_completed"
export const requestEventUsernameUpdateStarted = "username_update_started"
export const requestEventUsernameUpdateUserPasswordVerified =
  "username_update_user_password_verified"
export const requestEventUsernameUpdateUserPasswordVerificationFailed =
  "username_update_user_password_verification_failed"
export const requestEventUsernameUpdateCompleted = "username_update_completed"
export const requestEventUsernameRemovalCompleted = "username_removal_completed"
export const requestEventEmailAddressRemovalCompleted = "email_address_removal_completed"
export const requestEventPhoneNumberRemovalCompleted = "phone_number_removal_completed"
export const requestEventPasswordRemovalCompleted = "password_removal_completed"
export const requestEventPasskeyRenamed = "passkey_renamed"
export const requestEventPasskeyOnlyUpdateStarted = "passkey_only_update_started"
export const requestEventPasskeyOnlyUpdateCompleted = "passkey_only_update_completed"
export const requestEventRecoveryCodeGenerationStarted = "recovery_code_generation_started"
export const requestEventRecoveryCodeGenerationCompleted = "recovery_code_generation_completed"
export const requestEventAccountRecoveryStarted = "account_recovery_started"
export const requestEventAccountRecoveryCodeVerificationFailed =
  "account_recovery_code_verification_failed"
export const requestEventAccountRecoveryPasskeyWebauthnSignatureVerificationFailed =
  "account_recovery_passkey_webauthn_signature_verification_failed"
export const requestEventAccountRecoveryCompleted = "account_recovery_completed"
export const requestEventTwoFactorVerificationStarted = "two_factor_verification_started"
export const requestEventTwoFactorVerificationCompleted = "two_factor_verification_completed"
export const requestEventTwoFactorVerificationFailed = "two_factor_verification_failed"
export const requestEventTwoFactorRegistrationStarted = "two_factor_registration_started"
export const requestEventTwoFactorRegistrationCompleted = "two_factor_registration_completed"
export const requestEventTwoFactorRegistrationVerificationFailed =
  "two_factor_registration_verification_failed"
export const requestEventTwoFactorDeletionStarted = "two_factor_deletion_started"
export const requestEventTwoFactorDeletionCompleted = "two_factor_deletion_completed"
export const requestEventIdentityVerificationUserPasswordVerified =
  "identity_verification_user_password_verified"
export const requestEventIdentityVerificationUserPasswordVerificationFailed =
  "identity_verification_user_password_verification_failed"
export const requestEventIdentityVerificationTOTPVerificationCompleted =
  "identity_verification_totp_verification_completed"
export const requestEventIdentityVerificationTOTPVerificationFailed =
  "identity_verification_totp_verification_failed"
export const requestEventIdentityVerificationRecoveryCodeVerificationCompleted =
  "identity_verification_recovery_code_verification_completed"
export const requestEventIdentityVerificationRecoveryCodeVerificationFailed =
  "identity_verification_recovery_code_verification_failed"

export function logSignupStartedRequestEvent(
  server: ActionLogger,
  signupSessionId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { signupSessionId, emailAddress }
  logActionEvent(server, requestEventSignupStarted, tags)
}

export function logSignupEmailAddressVerifiedRequestEvent(
  server: ActionLogger,
  signupSessionId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { signupSessionId, emailAddress }
  logActionEvent(server, requestEventSignupEmailAddressVerified, tags)
}

export function logSignupEmailAddressVerificationFailedRequestEvent(
  server: ActionLogger,
  signupSessionId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { signupSessionId, emailAddress }

  logActionEvent(server, requestEventSignupEmailAddressVerificationFailed, tags)
}

export function logSignupCompletedWithoutPasskeyRegistrationRequestEvent(
  server: ActionLogger,
  signupSessionId: string,
  emailAddress: string | null,
  phoneNumber: string | null,
  userId: string,
  sessionId: string
): void {
  const tags: RequestEventTags = {
    signupSessionId,
    emailAddress: emailAddress ?? undefined,
    phoneNumber: phoneNumber ?? undefined,
    userId,
    sessionId
  }

  logActionEvent(server, requestEventSignupCompletedWithoutPasskeyRegistration, tags)
}

export function logSignupCompletedWithPasskeyRegistrationRequestEvent(
  server: ActionLogger,
  signupSessionId: string,
  emailAddress: string | null,
  phoneNumber: string | null,
  userId: string,
  passkeyId: string,
  sessionId: string
): void {
  const tags: RequestEventTags = {
    signupSessionId,
    emailAddress: emailAddress ?? undefined,
    phoneNumber: phoneNumber ?? undefined,
    userId,
    passkeyId,
    sessionId
  }

  logActionEvent(server, requestEventSignupCompletedWithPasskeyRegistration, tags)
}

export function logEmailCodeSigninStartedRequestEvent(
  server: ActionLogger,
  emailCodeSigninSessionId: string,
  userId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { emailCodeSigninSessionId, userId, emailAddress }
  logActionEvent(server, requestEventEmailCodeSigninStarted, tags)
}

export function logEmailCodeSigninEmailCodeVerificationFailedRequestEvent(
  server: ActionLogger,
  emailCodeSigninSessionId: string,
  userId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { emailCodeSigninSessionId, userId, emailAddress }

  logActionEvent(server, requestEventEmailCodeSigninEmailCodeVerificationFailed, tags)
}

export function logEmailCodeSigninCompletedRequestEvent(
  server: ActionLogger,
  emailCodeSigninSessionId: string,
  userId: string,
  emailAddress: string,
  sessionId: string
): void {
  const tags: RequestEventTags = { emailCodeSigninSessionId, userId, emailAddress, sessionId }
  logActionEvent(server, requestEventEmailCodeSigninCompleted, tags)
}

export function logPasskeySigninStartedRequestEvent(
  server: ActionLogger,
  passkeySigninAttemptId: string
): void {
  const tags: RequestEventTags = { passkeySigninAttemptId }
  logActionEvent(server, requestEventPasskeySigninStarted, tags)
}

export function logPasskeySigninSignatureVerificationFailedRequestEvent(
  server: ActionLogger,
  passkeySigninAttemptId: string,
  passkeyId: string,
  userId: string
): void {
  const tags: RequestEventTags = { passkeySigninAttemptId, passkeyId, userId }

  logActionEvent(server, requestEventPasskeySigninSignatureVerificationFailed, tags)
}

export function logPasskeySigninCompletedRequestEvent(
  server: ActionLogger,
  passkeySigninAttemptId: string,
  passkeyId: string,
  userId: string,
  sessionId: string
): void {
  const tags: RequestEventTags = { passkeySigninAttemptId, passkeyId, userId, sessionId }
  logActionEvent(server, requestEventPasskeySigninCompleted, tags)
}

export function logIdentityVerificationEmailCodeIssuedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    identityVerificationSessionId,
    emailAddress
  }

  setVerifyingActionTag(tags, verifyingAction, verifyingActionId)

  logActionEvent(server, requestEventIdentityVerificationEmailCodeIssued, tags)
}

export function logIdentityVerificationEmailCodeVerificationCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    identityVerificationSessionId,
    emailAddress
  }

  setVerifyingActionTag(tags, verifyingAction, verifyingActionId)

  logActionEvent(server, requestEventIdentityVerificationEmailCodeVerificationCompleted, tags)
}

export function logIdentityVerificationEmailCodeVerificationFailedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    identityVerificationSessionId,
    emailAddress
  }

  setVerifyingActionTag(tags, verifyingAction, verifyingActionId)

  logActionEvent(server, requestEventIdentityVerificationEmailCodeVerificationFailed, tags)
}

export function logIdentityVerificationPasskeyVerificationCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  passkeyId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, identityVerificationSessionId, passkeyId }

  setVerifyingActionTag(tags, verifyingAction, verifyingActionId)

  logActionEvent(server, requestEventIdentityVerificationPasskeyVerificationCompleted, tags)
}

export function logIdentityVerificationPasskeyWebauthnSignatureVerificationFailedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  passkeyId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, identityVerificationSessionId, passkeyId }

  setVerifyingActionTag(tags, verifyingAction, verifyingActionId)

  logActionEvent(
    server,
    requestEventIdentityVerificationPasskeyWebauthnSignatureVerificationFailed,
    tags
  )
}

export function logEmailAddressUpdateStartedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  emailAddressUpdateSessionId: string,
  identityVerificationSessionId: string | null
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    identityVerificationSessionId: identityVerificationSessionId ?? undefined,
    emailAddressUpdateSessionId
  }

  logActionEvent(server, requestEventEmailAddressUpdateStarted, tags)
}

export function logEmailAddressUpdateCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  emailAddressUpdateSessionId: string,
  newEmailAddress: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    emailAddressUpdateSessionId,
    emailAddress: newEmailAddress
  }

  logActionEvent(server, requestEventEmailAddressUpdateCompleted, tags)
}

export function logEmailAddressUpdateNewEmailAddressVerificationFailedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  emailAddressUpdateSessionId: string,
  newEmailAddress: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    emailAddressUpdateSessionId,
    emailAddress: newEmailAddress
  }

  logActionEvent(server, requestEventEmailAddressUpdateNewEmailAddressVerificationFailed, tags)
}

export function logPasskeyRegistrationStartedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  passkeyRegistrationSessionId: string,
  identityVerificationSessionId: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    passkeyRegistrationSessionId,
    identityVerificationSessionId
  }

  logActionEvent(server, requestEventPasskeyRegistrationStarted, tags)
}

export function logPasskeyRegistrationCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  passkeyRegistrationSessionId: string,
  passkeyId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, passkeyRegistrationSessionId, passkeyId }

  logActionEvent(server, requestEventPasskeyRegistrationCompleted, tags)
}

export function logPasskeyDeletionStartedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  passkeyDeletionSessionId: string,
  passkeyId: string,
  identityVerificationSessionId: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    passkeyDeletionSessionId,
    passkeyId,
    identityVerificationSessionId
  }

  logActionEvent(server, requestEventPasskeyDeletionStarted, tags)
}

export function logPasskeyDeletionCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  passkeyDeletionSessionId: string,
  passkeyId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, passkeyDeletionSessionId, passkeyId }
  logActionEvent(server, requestEventPasskeyDeletionCompleted, tags)
}

export function logApplicationActionStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  sessionId: string,
  userId: string,
  applicationActionSessionId: string,
  applicationAction: string,
  identityVerificationSessionId: string | null
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    applicationActionSessionId,
    applicationAction,
    identityVerificationSessionId: identityVerificationSessionId ?? undefined
  }

  logRequestEvent(server, requestEventApplicationActionStarted, requestId, clientIPAddress, tags)
}

export function logApplicationActionCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  sessionId: string,
  userId: string,
  applicationActionSessionId: string,
  applicationAction: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    applicationActionSessionId,
    applicationAction
  }

  logRequestEvent(server, requestEventApplicationActionCompleted, requestId, clientIPAddress, tags)
}

export function logApplicationActionUserPasswordVerifiedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  applicationActionSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, applicationActionSessionId }

  logActionEvent(server, requestEventApplicationActionUserPasswordVerified, tags)
}

export function logApplicationActionUserPasswordVerificationFailedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  applicationActionSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, applicationActionSessionId }

  logActionEvent(server, requestEventApplicationActionUserPasswordVerificationFailed, tags)
}

export function logSessionDeletionStartedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  sessionDeletionSessionId: string,
  targetSessionId: string | null,
  identityVerificationSessionId: string | null
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    sessionDeletionSessionId,
    targetSessionId: targetSessionId ?? undefined,
    identityVerificationSessionId: identityVerificationSessionId ?? undefined
  }

  logActionEvent(server, requestEventSessionDeletionStarted, tags)
}

export function logSessionDeletionCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  sessionDeletionSessionId: string,
  targetSessionId: string | null
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    sessionDeletionSessionId,
    targetSessionId: targetSessionId ?? undefined
  }

  logActionEvent(server, requestEventSessionDeletionCompleted, tags)
}

export function logSessionDeletionUserPasswordVerifiedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  sessionDeletionSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, sessionDeletionSessionId }

  logActionEvent(server, requestEventSessionDeletionUserPasswordVerified, tags)
}

export function logSessionDeletionUserPasswordVerificationFailedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  sessionDeletionSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, sessionDeletionSessionId }

  logActionEvent(server, requestEventSessionDeletionUserPasswordVerificationFailed, tags)
}

export function logAccountDeletionStartedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  accountDeletionSessionId: string,
  identityVerificationSessionId: string | null
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    accountDeletionSessionId,
    identityVerificationSessionId: identityVerificationSessionId ?? undefined
  }

  logActionEvent(server, requestEventAccountDeletionStarted, tags)
}

export function logAccountDeletionCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  accountDeletionSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, accountDeletionSessionId }
  logActionEvent(server, requestEventAccountDeletionCompleted, tags)
}

export function logSignupCompletedRequestEvent(
  server: ActionLogger,
  signupSessionId: string,
  emailAddress: string | null,
  phoneNumber: string | null,
  userId: string,
  sessionId: string
): void {
  const tags: RequestEventTags = {
    signupSessionId,
    emailAddress: emailAddress ?? undefined,
    phoneNumber: phoneNumber ?? undefined,
    userId,
    sessionId
  }

  logActionEvent(server, requestEventSignupCompleted, tags)
}

export function logSignedInRequestEvent(
  server: ActionLogger,
  userId: string,
  sessionId: string
): void {
  const tags: RequestEventTags = { userId, sessionId }
  logActionEvent(server, requestEventSignedIn, tags)
}

export function logSigninPasswordVerificationFailedRequestEvent(
  server: ActionLogger,
  userId: string
): void {
  const tags: RequestEventTags = { userId }

  logActionEvent(server, requestEventSigninPasswordVerificationFailed, tags)
}

export function logEmailAddressUpdateUserPasswordVerifiedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  emailAddressUpdateSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, emailAddressUpdateSessionId }

  logActionEvent(server, requestEventEmailAddressUpdateUserPasswordVerified, tags)
}

export function logEmailAddressUpdateUserPasswordVerificationFailedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  emailAddressUpdateSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, emailAddressUpdateSessionId }

  logActionEvent(server, requestEventEmailAddressUpdateUserPasswordVerificationFailed, tags)
}

export function logPasswordUpdateStartedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  passwordUpdateSessionId: string,
  identityVerificationSessionId: string | null
): void {
  const tags: RequestEventTags = { sessionId, userId, passwordUpdateSessionId }

  if (identityVerificationSessionId !== null) {
    tags.identityVerificationSessionId = identityVerificationSessionId
  }

  logActionEvent(server, requestEventPasswordUpdateStarted, tags)
}

export function logPasswordUpdateUserPasswordVerifiedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  passwordUpdateSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, passwordUpdateSessionId }

  logActionEvent(server, requestEventPasswordUpdateUserPasswordVerified, tags)
}

export function logPasswordUpdateUserPasswordVerificationFailedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  passwordUpdateSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, passwordUpdateSessionId }

  logActionEvent(server, requestEventPasswordUpdateUserPasswordVerificationFailed, tags)
}

export function logPasswordUpdateCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  passwordUpdateSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, passwordUpdateSessionId }
  logActionEvent(server, requestEventPasswordUpdateCompleted, tags)
}

export function logAccountDeletionUserPasswordVerifiedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  accountDeletionSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, accountDeletionSessionId }

  logActionEvent(server, requestEventAccountDeletionUserPasswordVerified, tags)
}

export function logAccountDeletionUserPasswordVerificationFailedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  accountDeletionSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, accountDeletionSessionId }

  logActionEvent(server, requestEventAccountDeletionUserPasswordVerificationFailed, tags)
}

export function logPasswordResetStartedRequestEvent(
  server: ActionLogger,
  passwordResetSessionId: string,
  userId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { passwordResetSessionId, userId, emailAddress }
  logActionEvent(server, requestEventPasswordResetStarted, tags)
}

export function logPasswordResetCodeVerifiedRequestEvent(
  server: ActionLogger,
  passwordResetSessionId: string,
  userId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { passwordResetSessionId, userId, emailAddress }
  logActionEvent(server, requestEventPasswordResetCodeVerified, tags)
}

export function logPasswordResetCodeVerificationFailedRequestEvent(
  server: ActionLogger,
  passwordResetSessionId: string,
  userId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { passwordResetSessionId, userId, emailAddress }

  logActionEvent(server, requestEventPasswordResetCodeVerificationFailed, tags)
}

export function logPasswordResetCompletedRequestEvent(
  server: ActionLogger,
  passwordResetSessionId: string,
  userId: string,
  emailAddress: string | null,
  sessionId: string
): void {
  const tags: RequestEventTags = {
    passwordResetSessionId,
    userId,
    emailAddress: emailAddress ?? undefined,
    sessionId
  }

  logActionEvent(server, requestEventPasswordResetCompleted, tags)
}

export function logOAuthSigninStartedRequestEvent(
  server: ActionLogger,
  oauthSigninSessionId: string
): void {
  const tags: RequestEventTags = { oauthSigninSessionId }
  logActionEvent(server, requestEventOAuthSigninStarted, tags)
}

export function logOAuthSigninCompletedRequestEvent(
  server: ActionLogger,
  oauthSigninSessionId: string,
  oauthAccountId: string,
  userId: string,
  sessionId: string
): void {
  const tags: RequestEventTags = { oauthSigninSessionId, oauthAccountId, userId, sessionId }
  logActionEvent(server, requestEventOAuthSigninCompleted, tags)
}

export function logOAuthSigninCompletedWithAccountConnectionRequestEvent(
  server: ActionLogger,
  oauthSigninSessionId: string,
  oauthAccountId: string,
  userId: string,
  sessionId: string
): void {
  const tags: RequestEventTags = { oauthSigninSessionId, oauthAccountId, userId, sessionId }

  logActionEvent(server, requestEventOAuthSigninCompletedWithAccountConnection, tags)
}

export function logOAuthSigninCompletedWithSignupRequestEvent(
  server: ActionLogger,
  oauthSigninSessionId: string,
  oauthAccountId: string,
  userId: string,
  sessionId: string
): void {
  const tags: RequestEventTags = { oauthSigninSessionId, oauthAccountId, userId, sessionId }

  logActionEvent(server, requestEventOAuthSigninCompletedWithSignup, tags)
}

function setVerifyingActionTag(
  tags: RequestEventTags,
  verifyingAction: string,
  verifyingActionId: string
): void {
  if (verifyingAction === identityVerificationSessionVerifyingActionEmailAddressUpdate) {
    tags.emailAddressUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPhoneNumberUpdate) {
    tags.phoneNumberUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyRegistration) {
    tags.passkeyRegistrationSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyDeletion) {
    tags.passkeyDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionSessionDeletion) {
    tags.sessionDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionAccountDeletion) {
    tags.accountDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionApplicationAction) {
    tags.applicationActionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountConnection) {
    tags.oauthAccountConnectionSessionId = verifyingActionId
  } else if (
    verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountDisconnection
  ) {
    tags.oauthAccountDisconnectionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionUsernameUpdate) {
    tags.usernameUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasswordUpdate) {
    tags.passwordUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyOnlyUpdate) {
    tags.passkeyOnlyUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionRecoveryCodeGeneration) {
    tags.recoveryCodeGenerationSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionTwoFactorRegistration) {
    tags.twoFactorRegistrationSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionTwoFactorDeletion) {
    tags.twoFactorDeletionSessionId = verifyingActionId
  }
}

export function logIdentityVerificationTwoFactorRequestEvent(
  server: ActionLogger,
  eventName: string,
  userId: string,
  identityVerificationSession: IdentityVerificationSession
): void {
  const { id, sessionId, verifyingAction, verifyingActionId } = identityVerificationSession
  const tags: RequestEventTags = { sessionId, userId, identityVerificationSessionId: id }
  setVerifyingActionTag(tags, verifyingAction, verifyingActionId)
  logActionEvent(server, eventName, tags)
}

export function logIdentityVerificationOAuthVerificationCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  oauthAccountId: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    identityVerificationSessionId,
    oauthAccountId
  }

  setVerifyingActionTag(tags, verifyingAction, verifyingActionId)

  logActionEvent(server, requestEventIdentityVerificationOAuthVerificationCompleted, tags)
}

export function logIdentityVerificationOAuthVerificationFailedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, identityVerificationSessionId }

  setVerifyingActionTag(tags, verifyingAction, verifyingActionId)

  logActionEvent(server, requestEventIdentityVerificationOAuthVerificationFailed, tags)
}

export function logOAuthAccountConnectionStartedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  oauthAccountConnectionSessionId: string,
  identityVerificationSessionId: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    oauthAccountConnectionSessionId,
    identityVerificationSessionId
  }

  logActionEvent(server, requestEventOAuthAccountConnectionStarted, tags)
}

export function logOAuthAccountConnectionCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  oauthAccountConnectionSessionId: string,
  oauthAccountId: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    oauthAccountConnectionSessionId,
    oauthAccountId
  }

  logActionEvent(server, requestEventOAuthAccountConnectionCompleted, tags)
}

export function logOAuthAccountDisconnectionStartedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  oauthAccountDisconnectionSessionId: string,
  oauthAccountId: string,
  identityVerificationSessionId: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    oauthAccountDisconnectionSessionId,
    oauthAccountId,
    identityVerificationSessionId
  }

  logActionEvent(server, requestEventOAuthAccountDisconnectionStarted, tags)
}

export function logOAuthAccountDisconnectionCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  oauthAccountDisconnectionSessionId: string,
  oauthAccountId: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    oauthAccountDisconnectionSessionId,
    oauthAccountId
  }

  logActionEvent(server, requestEventOAuthAccountDisconnectionCompleted, tags)
}

export function logPhoneNumberSignupStartedRequestEvent(
  server: ActionLogger,
  signupSessionId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { signupSessionId, phoneNumber }
  logActionEvent(server, requestEventSignupStarted, tags)
}

export function logSignupPhoneNumberVerifiedRequestEvent(
  server: ActionLogger,
  signupSessionId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { signupSessionId, phoneNumber }
  logActionEvent(server, requestEventSignupPhoneNumberVerified, tags)
}

export function logSignupPhoneNumberVerificationFailedRequestEvent(
  server: ActionLogger,
  signupSessionId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { signupSessionId, phoneNumber }

  logActionEvent(server, requestEventSignupPhoneNumberVerificationFailed, tags)
}

export function logPhoneCodeSigninStartedRequestEvent(
  server: ActionLogger,
  phoneCodeSigninSessionId: string,
  userId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { phoneCodeSigninSessionId, userId, phoneNumber }
  logActionEvent(server, requestEventPhoneCodeSigninStarted, tags)
}

export function logPhoneCodeSigninPhoneCodeVerificationFailedRequestEvent(
  server: ActionLogger,
  phoneCodeSigninSessionId: string,
  userId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { phoneCodeSigninSessionId, userId, phoneNumber }

  logActionEvent(server, requestEventPhoneCodeSigninPhoneCodeVerificationFailed, tags)
}

export function logPhoneCodeSigninCompletedRequestEvent(
  server: ActionLogger,
  phoneCodeSigninSessionId: string,
  userId: string,
  phoneNumber: string,
  sessionId: string
): void {
  const tags: RequestEventTags = { phoneCodeSigninSessionId, userId, phoneNumber, sessionId }
  logActionEvent(server, requestEventPhoneCodeSigninCompleted, tags)
}

export function logIdentityVerificationPhoneCodeIssuedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    identityVerificationSessionId,
    phoneNumber
  }

  setVerifyingActionTag(tags, verifyingAction, verifyingActionId)

  logActionEvent(server, requestEventIdentityVerificationPhoneCodeIssued, tags)
}

export function logIdentityVerificationPhoneCodeVerificationCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    identityVerificationSessionId,
    phoneNumber
  }

  setVerifyingActionTag(tags, verifyingAction, verifyingActionId)

  logActionEvent(server, requestEventIdentityVerificationPhoneCodeVerificationCompleted, tags)
}

export function logIdentityVerificationPhoneCodeVerificationFailedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    identityVerificationSessionId,
    phoneNumber
  }

  setVerifyingActionTag(tags, verifyingAction, verifyingActionId)

  logActionEvent(server, requestEventIdentityVerificationPhoneCodeVerificationFailed, tags)
}

export function logPhoneNumberUpdateStartedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  phoneNumberUpdateSessionId: string,
  identityVerificationSessionId: string | null
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    identityVerificationSessionId: identityVerificationSessionId ?? undefined,
    phoneNumberUpdateSessionId
  }

  logActionEvent(server, requestEventPhoneNumberUpdateStarted, tags)
}

export function logPhoneNumberUpdateCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  phoneNumberUpdateSessionId: string,
  newPhoneNumber: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    phoneNumberUpdateSessionId,
    phoneNumber: newPhoneNumber
  }

  logActionEvent(server, requestEventPhoneNumberUpdateCompleted, tags)
}

export function logPhoneNumberUpdateNewPhoneNumberVerificationFailedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  phoneNumberUpdateSessionId: string,
  newPhoneNumber: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    phoneNumberUpdateSessionId,
    phoneNumber: newPhoneNumber
  }

  logActionEvent(server, requestEventPhoneNumberUpdateNewPhoneNumberVerificationFailed, tags)
}

export function logPhoneNumberUpdateUserPasswordVerifiedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  phoneNumberUpdateSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, phoneNumberUpdateSessionId }

  logActionEvent(server, requestEventPhoneNumberUpdateUserPasswordVerified, tags)
}

export function logPhoneNumberUpdateUserPasswordVerificationFailedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  phoneNumberUpdateSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, phoneNumberUpdateSessionId }

  logActionEvent(server, requestEventPhoneNumberUpdateUserPasswordVerificationFailed, tags)
}

export function logPhoneNumberPasswordResetStartedRequestEvent(
  server: ActionLogger,
  passwordResetSessionId: string,
  userId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { passwordResetSessionId, userId, phoneNumber }
  logActionEvent(server, requestEventPasswordResetStarted, tags)
}

export function logPasswordResetPhoneCodeVerifiedRequestEvent(
  server: ActionLogger,
  passwordResetSessionId: string,
  userId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { passwordResetSessionId, userId, phoneNumber }
  logActionEvent(server, requestEventPasswordResetCodeVerified, tags)
}

export function logPasswordResetPhoneCodeVerificationFailedRequestEvent(
  server: ActionLogger,
  passwordResetSessionId: string,
  userId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { passwordResetSessionId, userId, phoneNumber }

  logActionEvent(server, requestEventPasswordResetCodeVerificationFailed, tags)
}

export function logUsernameUpdatedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  username: string
): void {
  const tags: RequestEventTags = { sessionId, userId, username }
  logActionEvent(server, requestEventUsernameUpdated, tags)
}

export function logUsernameUpdateStartedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  usernameUpdateSessionId: string,
  identityVerificationSessionId: string | null
): void {
  const tags: RequestEventTags = { sessionId, userId, usernameUpdateSessionId }

  if (identityVerificationSessionId !== null) {
    tags.identityVerificationSessionId = identityVerificationSessionId
  }

  logActionEvent(server, requestEventUsernameUpdateStarted, tags)
}

export function logUsernameUpdateUserPasswordVerifiedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  usernameUpdateSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, usernameUpdateSessionId }

  logActionEvent(server, requestEventUsernameUpdateUserPasswordVerified, tags)
}

export function logUsernameUpdateUserPasswordVerificationFailedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  usernameUpdateSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, usernameUpdateSessionId }

  logActionEvent(server, requestEventUsernameUpdateUserPasswordVerificationFailed, tags)
}

export function logUsernameUpdateCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  usernameUpdateSessionId: string,
  username: string
): void {
  const tags: RequestEventTags = { sessionId, userId, usernameUpdateSessionId, username }

  logActionEvent(server, requestEventUsernameUpdateCompleted, tags)
}

export function logUsernameRemovalCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  usernameUpdateSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, usernameUpdateSessionId }

  logActionEvent(server, requestEventUsernameRemovalCompleted, tags)
}

export function logEmailAddressRemovalCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  emailAddressUpdateSessionId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    emailAddressUpdateSessionId,
    emailAddress
  }

  logActionEvent(server, requestEventEmailAddressRemovalCompleted, tags)
}

export function logPhoneNumberRemovalCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  phoneNumberUpdateSessionId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { sessionId, userId, phoneNumberUpdateSessionId, phoneNumber }

  logActionEvent(server, requestEventPhoneNumberRemovalCompleted, tags)
}

export function logPasswordRemovalCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  passwordUpdateSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, passwordUpdateSessionId }

  logActionEvent(server, requestEventPasswordRemovalCompleted, tags)
}

export function logPasskeyRenamedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  passkeyId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, passkeyId }

  logActionEvent(server, requestEventPasskeyRenamed, tags)
}

export function logPasskeyOnlyUpdateStartedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  passkeyOnlyUpdateSessionId: string,
  passkeyOnly: boolean,
  identityVerificationSessionId: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    passkeyOnlyUpdateSessionId,
    passkeyOnly,
    identityVerificationSessionId
  }

  logActionEvent(server, requestEventPasskeyOnlyUpdateStarted, tags)
}

export function logPasskeyOnlyUpdateCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  passkeyOnlyUpdateSessionId: string,
  passkeyOnly: boolean
): void {
  const tags: RequestEventTags = { sessionId, userId, passkeyOnlyUpdateSessionId, passkeyOnly }

  logActionEvent(server, requestEventPasskeyOnlyUpdateCompleted, tags)
}

export function logRecoveryCodeGenerationStartedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  recoveryCodeGenerationSessionId: string,
  identityVerificationSessionId: string
): void {
  const tags: RequestEventTags = {
    sessionId,
    userId,
    recoveryCodeGenerationSessionId,
    identityVerificationSessionId
  }

  logActionEvent(server, requestEventRecoveryCodeGenerationStarted, tags)
}

export function logRecoveryCodeGenerationCompletedRequestEvent(
  server: ActionLogger,
  sessionId: string,
  userId: string,
  recoveryCodeGenerationSessionId: string
): void {
  const tags: RequestEventTags = { sessionId, userId, recoveryCodeGenerationSessionId }

  logActionEvent(server, requestEventRecoveryCodeGenerationCompleted, tags)
}

export function logAccountRecoveryStartedRequestEvent(
  server: ActionLogger,
  userId: string,
  accountRecoverySessionId: string
): void {
  const tags: RequestEventTags = { userId, accountRecoverySessionId }

  logActionEvent(server, requestEventAccountRecoveryStarted, tags)
}

export function logAccountRecoveryCodeVerificationFailedRequestEvent(server: ActionLogger): void {
  const tags: RequestEventTags = {}

  logActionEvent(server, requestEventAccountRecoveryCodeVerificationFailed, tags)
}

export function logAccountRecoveryPasskeyWebauthnSignatureVerificationFailedRequestEvent(
  server: ActionLogger,
  userId: string,
  accountRecoverySessionId: string
): void {
  const tags: RequestEventTags = { userId, accountRecoverySessionId }

  logActionEvent(
    server,
    requestEventAccountRecoveryPasskeyWebauthnSignatureVerificationFailed,
    tags
  )
}

export function logAccountRecoveryCompletedRequestEvent(
  server: ActionLogger,
  userId: string,
  accountRecoverySessionId: string,
  passkeyId: string,
  sessionId: string
): void {
  const tags: RequestEventTags = { userId, accountRecoverySessionId, passkeyId, sessionId }

  logActionEvent(server, requestEventAccountRecoveryCompleted, tags)
}
