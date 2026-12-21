import {
  identityVerificationSessionVerifyingActionAccountDeletion,
  identityVerificationSessionVerifyingActionEmailAddressUpdate,
  identityVerificationSessionVerifyingActionOAuthAccountConnection,
  identityVerificationSessionVerifyingActionOAuthAccountDisconnection,
  identityVerificationSessionVerifyingActionPasskeyDeletion,
  identityVerificationSessionVerifyingActionPasskeyRegistration,
  identityVerificationSessionVerifyingActionPhoneNumberUpdate
} from "./identity_verification"
import { type Logger, logRequestEvent, type RequestEventTags } from "./logging"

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

export function logSignupStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  signupSessionId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { signupSessionId, emailAddress }
  logRequestEvent(server, requestEventSignupStarted, requestId, clientIPAddress, tags)
}

export function logSignupEmailAddressVerifiedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  signupSessionId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { signupSessionId, emailAddress }
  logRequestEvent(server, requestEventSignupEmailAddressVerified, requestId, clientIPAddress, tags)
}

export function logSignupEmailAddressVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  signupSessionId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { signupSessionId, emailAddress }

  logRequestEvent(
    server,
    requestEventSignupEmailAddressVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logSignupCompletedWithoutPasskeyRegistrationRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  signupSessionId: string,
  emailAddress: string | null,
  phoneNumber: string | null,
  userId: string,
  authSessionId: string
): void {
  const tags: RequestEventTags = {
    signupSessionId,
    emailAddress: emailAddress ?? undefined,
    phoneNumber: phoneNumber ?? undefined,
    userId,
    authSessionId
  }

  logRequestEvent(
    server,
    requestEventSignupCompletedWithoutPasskeyRegistration,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logSignupCompletedWithPasskeyRegistrationRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  signupSessionId: string,
  emailAddress: string | null,
  phoneNumber: string | null,
  userId: string,
  passkeyId: string,
  authSessionId: string
): void {
  const tags: RequestEventTags = {
    signupSessionId,
    emailAddress: emailAddress ?? undefined,
    phoneNumber: phoneNumber ?? undefined,
    userId,
    passkeyId,
    authSessionId
  }

  logRequestEvent(
    server,
    requestEventSignupCompletedWithPasskeyRegistration,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logEmailCodeSigninStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  emailCodeSigninSessionId: string,
  userId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { emailCodeSigninSessionId, userId, emailAddress }
  logRequestEvent(server, requestEventEmailCodeSigninStarted, requestId, clientIPAddress, tags)
}

export function logEmailCodeSigninEmailCodeVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  emailCodeSigninSessionId: string,
  userId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { emailCodeSigninSessionId, userId, emailAddress }

  logRequestEvent(
    server,
    requestEventEmailCodeSigninEmailCodeVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logEmailCodeSigninCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  emailCodeSigninSessionId: string,
  userId: string,
  emailAddress: string,
  authSessionId: string
): void {
  const tags: RequestEventTags = { emailCodeSigninSessionId, userId, emailAddress, authSessionId }
  logRequestEvent(server, requestEventEmailCodeSigninCompleted, requestId, clientIPAddress, tags)
}

export function logPasskeySigninStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  passkeySigninAttemptId: string
): void {
  const tags: RequestEventTags = { passkeySigninAttemptId }
  logRequestEvent(server, requestEventPasskeySigninStarted, requestId, clientIPAddress, tags)
}

export function logPasskeySigninSignatureVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  passkeySigninAttemptId: string,
  passkeyId: string,
  userId: string
): void {
  const tags: RequestEventTags = { passkeySigninAttemptId, passkeyId, userId }

  logRequestEvent(
    server,
    requestEventPasskeySigninSignatureVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPasskeySigninCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  passkeySigninAttemptId: string,
  passkeyId: string,
  userId: string,
  authSessionId: string
): void {
  const tags: RequestEventTags = { passkeySigninAttemptId, passkeyId, userId, authSessionId }
  logRequestEvent(server, requestEventPasskeySigninCompleted, requestId, clientIPAddress, tags)
}

export function logIdentityVerificationEmailCodeIssuedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    identityVerificationSessionId,
    emailAddress
  }

  if (verifyingAction === identityVerificationSessionVerifyingActionEmailAddressUpdate) {
    tags.emailAddressUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPhoneNumberUpdate) {
    tags.phoneNumberUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyRegistration) {
    tags.passkeyRegistrationSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyDeletion) {
    tags.passkeyDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionAccountDeletion) {
    tags.accountDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountConnection) {
    tags.oauthAccountConnectionSessionId = verifyingActionId
  } else if (
    verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountDisconnection
  ) {
    tags.oauthAccountDisconnectionSessionId = verifyingActionId
  }

  logRequestEvent(
    server,
    requestEventIdentityVerificationEmailCodeIssued,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logIdentityVerificationEmailCodeVerificationCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    identityVerificationSessionId,
    emailAddress
  }

  if (verifyingAction === identityVerificationSessionVerifyingActionEmailAddressUpdate) {
    tags.emailAddressUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPhoneNumberUpdate) {
    tags.phoneNumberUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyRegistration) {
    tags.passkeyRegistrationSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyDeletion) {
    tags.passkeyDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionAccountDeletion) {
    tags.accountDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountConnection) {
    tags.oauthAccountConnectionSessionId = verifyingActionId
  } else if (
    verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountDisconnection
  ) {
    tags.oauthAccountDisconnectionSessionId = verifyingActionId
  }

  logRequestEvent(
    server,
    requestEventIdentityVerificationEmailCodeVerificationCompleted,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logIdentityVerificationEmailCodeVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    identityVerificationSessionId,
    emailAddress
  }

  if (verifyingAction === identityVerificationSessionVerifyingActionEmailAddressUpdate) {
    tags.emailAddressUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPhoneNumberUpdate) {
    tags.phoneNumberUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyRegistration) {
    tags.passkeyRegistrationSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyDeletion) {
    tags.passkeyDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionAccountDeletion) {
    tags.accountDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountConnection) {
    tags.oauthAccountConnectionSessionId = verifyingActionId
  } else if (
    verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountDisconnection
  ) {
    tags.oauthAccountDisconnectionSessionId = verifyingActionId
  }

  logRequestEvent(
    server,
    requestEventIdentityVerificationEmailCodeVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logIdentityVerificationPasskeyVerificationCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  passkeyId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, identityVerificationSessionId, passkeyId }

  if (verifyingAction === identityVerificationSessionVerifyingActionEmailAddressUpdate) {
    tags.emailAddressUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPhoneNumberUpdate) {
    tags.phoneNumberUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyRegistration) {
    tags.passkeyRegistrationSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyDeletion) {
    tags.passkeyDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionAccountDeletion) {
    tags.accountDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountConnection) {
    tags.oauthAccountConnectionSessionId = verifyingActionId
  } else if (
    verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountDisconnection
  ) {
    tags.oauthAccountDisconnectionSessionId = verifyingActionId
  }

  logRequestEvent(
    server,
    requestEventIdentityVerificationPasskeyVerificationCompleted,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logIdentityVerificationPasskeyWebauthnSignatureVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  passkeyId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, identityVerificationSessionId, passkeyId }

  if (verifyingAction === identityVerificationSessionVerifyingActionEmailAddressUpdate) {
    tags.emailAddressUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPhoneNumberUpdate) {
    tags.phoneNumberUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyRegistration) {
    tags.passkeyRegistrationSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyDeletion) {
    tags.passkeyDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionAccountDeletion) {
    tags.accountDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountConnection) {
    tags.oauthAccountConnectionSessionId = verifyingActionId
  } else if (
    verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountDisconnection
  ) {
    tags.oauthAccountDisconnectionSessionId = verifyingActionId
  }

  logRequestEvent(
    server,
    requestEventIdentityVerificationPasskeyWebauthnSignatureVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logEmailAddressUpdateStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  emailAddressUpdateSessionId: string,
  identityVerificationSessionId: string | null
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    identityVerificationSessionId: identityVerificationSessionId ?? undefined,
    emailAddressUpdateSessionId
  }

  logRequestEvent(server, requestEventEmailAddressUpdateStarted, requestId, clientIPAddress, tags)
}

export function logEmailAddressUpdateCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  emailAddressUpdateSessionId: string,
  newEmailAddress: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    emailAddressUpdateSessionId,
    emailAddress: newEmailAddress
  }

  logRequestEvent(server, requestEventEmailAddressUpdateCompleted, requestId, clientIPAddress, tags)
}

export function logEmailAddressUpdateNewEmailAddressVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  emailAddressUpdateSessionId: string,
  newEmailAddress: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    emailAddressUpdateSessionId,
    emailAddress: newEmailAddress
  }

  logRequestEvent(
    server,
    requestEventEmailAddressUpdateNewEmailAddressVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPasskeyRegistrationStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  passkeyRegistrationSessionId: string,
  identityVerificationSessionId: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    passkeyRegistrationSessionId,
    identityVerificationSessionId
  }

  logRequestEvent(server, requestEventPasskeyRegistrationStarted, requestId, clientIPAddress, tags)
}

export function logPasskeyRegistrationCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  passkeyRegistrationSessionId: string,
  passkeyId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, passkeyRegistrationSessionId, passkeyId }

  logRequestEvent(
    server,
    requestEventPasskeyRegistrationCompleted,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPasskeyDeletionStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  passkeyDeletionSessionId: string,
  passkeyId: string,
  identityVerificationSessionId: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    passkeyDeletionSessionId,
    passkeyId,
    identityVerificationSessionId
  }

  logRequestEvent(server, requestEventPasskeyDeletionStarted, requestId, clientIPAddress, tags)
}

export function logPasskeyDeletionCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  passkeyDeletionSessionId: string,
  passkeyId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, passkeyDeletionSessionId, passkeyId }
  logRequestEvent(server, requestEventPasskeyDeletionCompleted, requestId, clientIPAddress, tags)
}

export function logAccountDeletionStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  accountDeletionSessionId: string,
  identityVerificationSessionId: string | null
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    accountDeletionSessionId,
    identityVerificationSessionId: identityVerificationSessionId ?? undefined
  }

  logRequestEvent(server, requestEventAccountDeletionStarted, requestId, clientIPAddress, tags)
}

export function logAccountDeletionCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  accountDeletionSessionId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, accountDeletionSessionId }
  logRequestEvent(server, requestEventAccountDeletionCompleted, requestId, clientIPAddress, tags)
}

export function logSignupCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  signupSessionId: string,
  emailAddress: string | null,
  phoneNumber: string | null,
  userId: string,
  authSessionId: string
): void {
  const tags: RequestEventTags = {
    signupSessionId,
    emailAddress: emailAddress ?? undefined,
    phoneNumber: phoneNumber ?? undefined,
    userId,
    authSessionId
  }

  logRequestEvent(server, requestEventSignupCompleted, requestId, clientIPAddress, tags)
}

export function logSignedInRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  userId: string,
  authSessionId: string
): void {
  const tags: RequestEventTags = { userId, authSessionId }
  logRequestEvent(server, requestEventSignedIn, requestId, clientIPAddress, tags)
}

export function logSigninPasswordVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  userId: string
): void {
  const tags: RequestEventTags = { userId }

  logRequestEvent(
    server,
    requestEventSigninPasswordVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logEmailAddressUpdateUserPasswordVerifiedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  emailAddressUpdateSessionId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, emailAddressUpdateSessionId }

  logRequestEvent(
    server,
    requestEventEmailAddressUpdateUserPasswordVerified,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logEmailAddressUpdateUserPasswordVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  emailAddressUpdateSessionId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, emailAddressUpdateSessionId }

  logRequestEvent(
    server,
    requestEventEmailAddressUpdateUserPasswordVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPasswordUpdateStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  passwordUpdateSessionId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, passwordUpdateSessionId }
  logRequestEvent(server, requestEventPasswordUpdateStarted, requestId, clientIPAddress, tags)
}

export function logPasswordUpdateUserPasswordVerifiedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  passwordUpdateSessionId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, passwordUpdateSessionId }

  logRequestEvent(
    server,
    requestEventPasswordUpdateUserPasswordVerified,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPasswordUpdateUserPasswordVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  passwordUpdateSessionId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, passwordUpdateSessionId }

  logRequestEvent(
    server,
    requestEventPasswordUpdateUserPasswordVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPasswordUpdateCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  passwordUpdateSessionId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, passwordUpdateSessionId }
  logRequestEvent(server, requestEventPasswordUpdateCompleted, requestId, clientIPAddress, tags)
}

export function logAccountDeletionUserPasswordVerifiedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  accountDeletionSessionId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, accountDeletionSessionId }

  logRequestEvent(
    server,
    requestEventAccountDeletionUserPasswordVerified,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logAccountDeletionUserPasswordVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  accountDeletionSessionId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, accountDeletionSessionId }

  logRequestEvent(
    server,
    requestEventAccountDeletionUserPasswordVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPasswordResetStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  passwordResetSessionId: string,
  userId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { passwordResetSessionId, userId, emailAddress }
  logRequestEvent(server, requestEventPasswordResetStarted, requestId, clientIPAddress, tags)
}

export function logPasswordResetCodeVerifiedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  passwordResetSessionId: string,
  userId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { passwordResetSessionId, userId, emailAddress }
  logRequestEvent(server, requestEventPasswordResetCodeVerified, requestId, clientIPAddress, tags)
}

export function logPasswordResetCodeVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  passwordResetSessionId: string,
  userId: string,
  emailAddress: string
): void {
  const tags: RequestEventTags = { passwordResetSessionId, userId, emailAddress }

  logRequestEvent(
    server,
    requestEventPasswordResetCodeVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPasswordResetCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  passwordResetSessionId: string,
  userId: string,
  emailAddress: string | null,
  authSessionId: string
): void {
  const tags: RequestEventTags = {
    passwordResetSessionId,
    userId,
    emailAddress: emailAddress ?? undefined,
    authSessionId
  }

  logRequestEvent(server, requestEventPasswordResetCompleted, requestId, clientIPAddress, tags)
}

export function logOAuthSigninStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  oauthSigninSessionId: string
): void {
  const tags: RequestEventTags = { oauthSigninSessionId }
  logRequestEvent(server, requestEventOAuthSigninStarted, requestId, clientIPAddress, tags)
}

export function logOAuthSigninCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  oauthSigninSessionId: string,
  oauthAccountId: string,
  userId: string,
  authSessionId: string
): void {
  const tags: RequestEventTags = { oauthSigninSessionId, oauthAccountId, userId, authSessionId }
  logRequestEvent(server, requestEventOAuthSigninCompleted, requestId, clientIPAddress, tags)
}

export function logOAuthSigninCompletedWithAccountConnectionRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  oauthSigninSessionId: string,
  oauthAccountId: string,
  userId: string,
  authSessionId: string
): void {
  const tags: RequestEventTags = { oauthSigninSessionId, oauthAccountId, userId, authSessionId }

  logRequestEvent(
    server,
    requestEventOAuthSigninCompletedWithAccountConnection,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logOAuthSigninCompletedWithSignupRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  oauthSigninSessionId: string,
  oauthAccountId: string,
  userId: string,
  authSessionId: string
): void {
  const tags: RequestEventTags = { oauthSigninSessionId, oauthAccountId, userId, authSessionId }

  logRequestEvent(
    server,
    requestEventOAuthSigninCompletedWithSignup,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logIdentityVerificationOAuthVerificationCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  oauthAccountId: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    identityVerificationSessionId,
    oauthAccountId
  }

  if (verifyingAction === identityVerificationSessionVerifyingActionEmailAddressUpdate) {
    tags.emailAddressUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPhoneNumberUpdate) {
    tags.phoneNumberUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyRegistration) {
    tags.passkeyRegistrationSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyDeletion) {
    tags.passkeyDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionAccountDeletion) {
    tags.accountDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountConnection) {
    tags.oauthAccountConnectionSessionId = verifyingActionId
  } else if (
    verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountDisconnection
  ) {
    tags.oauthAccountDisconnectionSessionId = verifyingActionId
  }

  logRequestEvent(
    server,
    requestEventIdentityVerificationOAuthVerificationCompleted,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logIdentityVerificationOAuthVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, identityVerificationSessionId }

  if (verifyingAction === identityVerificationSessionVerifyingActionEmailAddressUpdate) {
    tags.emailAddressUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPhoneNumberUpdate) {
    tags.phoneNumberUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyRegistration) {
    tags.passkeyRegistrationSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyDeletion) {
    tags.passkeyDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionAccountDeletion) {
    tags.accountDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountConnection) {
    tags.oauthAccountConnectionSessionId = verifyingActionId
  } else if (
    verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountDisconnection
  ) {
    tags.oauthAccountDisconnectionSessionId = verifyingActionId
  }

  logRequestEvent(
    server,
    requestEventIdentityVerificationOAuthVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logOAuthAccountConnectionStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  oauthAccountConnectionSessionId: string,
  identityVerificationSessionId: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    oauthAccountConnectionSessionId,
    identityVerificationSessionId
  }

  logRequestEvent(
    server,
    requestEventOAuthAccountConnectionStarted,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logOAuthAccountConnectionCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  oauthAccountConnectionSessionId: string,
  oauthAccountId: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    oauthAccountConnectionSessionId,
    oauthAccountId
  }

  logRequestEvent(
    server,
    requestEventOAuthAccountConnectionCompleted,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logOAuthAccountDisconnectionStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  oauthAccountDisconnectionSessionId: string,
  oauthAccountId: string,
  identityVerificationSessionId: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    oauthAccountDisconnectionSessionId,
    oauthAccountId,
    identityVerificationSessionId
  }

  logRequestEvent(
    server,
    requestEventOAuthAccountDisconnectionStarted,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logOAuthAccountDisconnectionCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  oauthAccountDisconnectionSessionId: string,
  oauthAccountId: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    oauthAccountDisconnectionSessionId,
    oauthAccountId
  }

  logRequestEvent(
    server,
    requestEventOAuthAccountDisconnectionCompleted,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPhoneNumberSignupStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  signupSessionId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { signupSessionId, phoneNumber }
  logRequestEvent(server, requestEventSignupStarted, requestId, clientIPAddress, tags)
}

export function logSignupPhoneNumberVerifiedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  signupSessionId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { signupSessionId, phoneNumber }
  logRequestEvent(server, requestEventSignupPhoneNumberVerified, requestId, clientIPAddress, tags)
}

export function logSignupPhoneNumberVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  signupSessionId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { signupSessionId, phoneNumber }

  logRequestEvent(
    server,
    requestEventSignupPhoneNumberVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPhoneCodeSigninStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  phoneCodeSigninSessionId: string,
  userId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { phoneCodeSigninSessionId, userId, phoneNumber }
  logRequestEvent(server, requestEventPhoneCodeSigninStarted, requestId, clientIPAddress, tags)
}

export function logPhoneCodeSigninPhoneCodeVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  phoneCodeSigninSessionId: string,
  userId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { phoneCodeSigninSessionId, userId, phoneNumber }

  logRequestEvent(
    server,
    requestEventPhoneCodeSigninPhoneCodeVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPhoneCodeSigninCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  phoneCodeSigninSessionId: string,
  userId: string,
  phoneNumber: string,
  authSessionId: string
): void {
  const tags: RequestEventTags = { phoneCodeSigninSessionId, userId, phoneNumber, authSessionId }
  logRequestEvent(server, requestEventPhoneCodeSigninCompleted, requestId, clientIPAddress, tags)
}

export function logIdentityVerificationPhoneCodeIssuedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    identityVerificationSessionId,
    phoneNumber
  }

  if (verifyingAction === identityVerificationSessionVerifyingActionEmailAddressUpdate) {
    tags.emailAddressUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPhoneNumberUpdate) {
    tags.phoneNumberUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyRegistration) {
    tags.passkeyRegistrationSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyDeletion) {
    tags.passkeyDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionAccountDeletion) {
    tags.accountDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountConnection) {
    tags.oauthAccountConnectionSessionId = verifyingActionId
  } else if (
    verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountDisconnection
  ) {
    tags.oauthAccountDisconnectionSessionId = verifyingActionId
  }

  logRequestEvent(
    server,
    requestEventIdentityVerificationPhoneCodeIssued,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logIdentityVerificationPhoneCodeVerificationCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    identityVerificationSessionId,
    phoneNumber
  }

  if (verifyingAction === identityVerificationSessionVerifyingActionEmailAddressUpdate) {
    tags.emailAddressUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPhoneNumberUpdate) {
    tags.phoneNumberUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyRegistration) {
    tags.passkeyRegistrationSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyDeletion) {
    tags.passkeyDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionAccountDeletion) {
    tags.accountDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountConnection) {
    tags.oauthAccountConnectionSessionId = verifyingActionId
  } else if (
    verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountDisconnection
  ) {
    tags.oauthAccountDisconnectionSessionId = verifyingActionId
  }

  logRequestEvent(
    server,
    requestEventIdentityVerificationPhoneCodeVerificationCompleted,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logIdentityVerificationPhoneCodeVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  identityVerificationSessionId: string,
  verifyingAction: string,
  verifyingActionId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    identityVerificationSessionId,
    phoneNumber
  }

  if (verifyingAction === identityVerificationSessionVerifyingActionEmailAddressUpdate) {
    tags.emailAddressUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPhoneNumberUpdate) {
    tags.phoneNumberUpdateSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyRegistration) {
    tags.passkeyRegistrationSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyDeletion) {
    tags.passkeyDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionAccountDeletion) {
    tags.accountDeletionSessionId = verifyingActionId
  } else if (verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountConnection) {
    tags.oauthAccountConnectionSessionId = verifyingActionId
  } else if (
    verifyingAction === identityVerificationSessionVerifyingActionOAuthAccountDisconnection
  ) {
    tags.oauthAccountDisconnectionSessionId = verifyingActionId
  }

  logRequestEvent(
    server,
    requestEventIdentityVerificationPhoneCodeVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPhoneNumberUpdateStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  phoneNumberUpdateSessionId: string,
  identityVerificationSessionId: string | null
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    identityVerificationSessionId: identityVerificationSessionId ?? undefined,
    phoneNumberUpdateSessionId
  }

  logRequestEvent(server, requestEventPhoneNumberUpdateStarted, requestId, clientIPAddress, tags)
}

export function logPhoneNumberUpdateCompletedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  phoneNumberUpdateSessionId: string,
  newPhoneNumber: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    phoneNumberUpdateSessionId,
    phoneNumber: newPhoneNumber
  }

  logRequestEvent(server, requestEventPhoneNumberUpdateCompleted, requestId, clientIPAddress, tags)
}

export function logPhoneNumberUpdateNewPhoneNumberVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  phoneNumberUpdateSessionId: string,
  newPhoneNumber: string
): void {
  const tags: RequestEventTags = {
    authSessionId,
    userId,
    phoneNumberUpdateSessionId,
    phoneNumber: newPhoneNumber
  }

  logRequestEvent(
    server,
    requestEventPhoneNumberUpdateNewPhoneNumberVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPhoneNumberUpdateUserPasswordVerifiedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  phoneNumberUpdateSessionId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, phoneNumberUpdateSessionId }

  logRequestEvent(
    server,
    requestEventPhoneNumberUpdateUserPasswordVerified,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPhoneNumberUpdateUserPasswordVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  phoneNumberUpdateSessionId: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, phoneNumberUpdateSessionId }

  logRequestEvent(
    server,
    requestEventPhoneNumberUpdateUserPasswordVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logPhoneNumberPasswordResetStartedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  passwordResetSessionId: string,
  userId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { passwordResetSessionId, userId, phoneNumber }
  logRequestEvent(server, requestEventPasswordResetStarted, requestId, clientIPAddress, tags)
}

export function logPasswordResetPhoneCodeVerifiedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  passwordResetSessionId: string,
  userId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { passwordResetSessionId, userId, phoneNumber }
  logRequestEvent(server, requestEventPasswordResetCodeVerified, requestId, clientIPAddress, tags)
}

export function logPasswordResetPhoneCodeVerificationFailedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  passwordResetSessionId: string,
  userId: string,
  phoneNumber: string
): void {
  const tags: RequestEventTags = { passwordResetSessionId, userId, phoneNumber }

  logRequestEvent(
    server,
    requestEventPasswordResetCodeVerificationFailed,
    requestId,
    clientIPAddress,
    tags
  )
}

export function logUsernameUpdatedRequestEvent(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  userId: string,
  username: string
): void {
  const tags: RequestEventTags = { authSessionId, userId, username }
  logRequestEvent(server, requestEventUsernameUpdated, requestId, clientIPAddress, tags)
}
