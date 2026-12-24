export interface Logger {
  logging: LoggingOptions
}

export interface LoggingOptions {
  internalError: boolean
  backgroundJob: boolean
  actionResult: boolean
  requestEmail: boolean
  requestPhoneMessage: boolean
  requestEvent: boolean
}

function timestamp(): number {
  return Math.floor(Date.now() / 1000)
}

function log(value: object): void {
  console.log(
    JSON.stringify(value)
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029")
  )
}

export type RequestRejectionReason =
  | "rate_limited"
  | "untrusted_origin"
  | "invalid_content_type"
  | "invalid_request_body"
  | "unknown_action"
  | "disabled_action"
  | "invalid_action_values"

export function logRequestRejected(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  status: number,
  reason: RequestRejectionReason
): void {
  if (!server.logging.actionResult) {
    return
  }

  log({
    type: "request_rejected",
    timestamp: timestamp(),
    requestId,
    clientIPAddress,
    status,
    reason
  })
}

export function logActionSuccessResult(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  actionName: string
): void {
  if (!server.logging.actionResult) {
    return
  }

  log({
    type: "action_success_result",
    timestamp: timestamp(),
    requestId,
    clientIPAddress,
    action: actionName
  })
}

export function logActionErrorResult(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  errorCode: string
): void {
  if (!server.logging.actionResult) {
    return
  }

  log({
    type: "action_error_result",
    timestamp: timestamp(),
    requestId,
    clientIPAddress,
    action: actionName,
    errorCode
  })
}

export function logActionInternalError(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  errorMessage: string
): void {
  if (!server.logging.internalError) {
    return
  }

  log({
    type: "action_internal_error",
    timestamp: timestamp(),
    requestId,
    clientIPAddress,
    action: actionName,
    message: errorMessage
  })
}

export function logRouteInternalError(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  routeName: string,
  errorMessage: string
): void {
  if (!server.logging.internalError) {
    return
  }

  log({
    type: "request_error",
    timestamp: timestamp(),
    requestId,
    clientIPAddress,
    action: routeName,
    message: errorMessage
  })
}

export interface RequestEventTags {
  userId?: string
  passkeyId?: string
  authSessionId?: string
  signupSessionId?: string
  emailCodeSigninSessionId?: string
  phoneCodeSigninSessionId?: string
  passkeySigninAttemptId?: string
  identityVerificationSessionId?: string
  emailAddressUpdateSessionId?: string
  phoneNumberUpdateSessionId?: string
  usernameUpdateSessionId?: string
  passkeyRegistrationSessionId?: string
  passkeyDeletionSessionId?: string
  passkeyOnlyUpdateSessionId?: string
  recoveryCodeGenerationSessionId?: string
  accountRecoverySessionId?: string
  authSessionDeletionSessionId?: string
  targetAuthSessionId?: string
  applicationActionSessionId?: string
  accountDeletionSessionId?: string
  passwordUpdateSessionId?: string
  passwordResetSessionId?: string
  oauthAccountId?: string
  oauthSigninSessionId?: string
  oauthAccountConnectionSessionId?: string
  oauthAccountDisconnectionSessionId?: string
  twoFactorVerificationSessionId?: string
  twoFactorRegistrationSessionId?: string
  twoFactorDeletionSessionId?: string
  verificationMethod?: string
  emailAddress?: string
  phoneNumber?: string
  username?: string
  passkeyOnly?: boolean
  applicationAction?: string
}

export function logRequestEvent(
  server: Logger,
  eventName: string,
  requestId: string,
  clientIPAddress: string,
  tags: RequestEventTags
): void {
  if (!server.logging.requestEvent) {
    return
  }

  log({
    type: "action_event",
    timestamp: timestamp(),
    requestId,
    clientIPAddress,
    event: eventName,
    tags
  })
}

export const backgroundJobClearData = "clear_data"

export function logBackgroundJobRun(
  server: Logger,
  runId: string,
  backgroundJobName: string
): void {
  if (!server.logging.backgroundJob) {
    return
  }

  log({
    type: "background_job_run",
    runId,
    backgroundJob: backgroundJobName,
    timestamp: timestamp()
  })
}

export function logBackgroundJobError(
  server: Logger,
  runId: string,
  backgroundJobName: string,
  errorMessage: string
): void {
  if (!server.logging.backgroundJob) {
    return
  }

  log({
    type: "background_job_error",
    runId,
    backgroundJob: backgroundJobName,
    timestamp: timestamp(),
    message: errorMessage
  })
}

export function logBackgroundJobRunCompletion(
  server: Logger,
  runId: string,
  backgroundJobName: string
): void {
  if (!server.logging.backgroundJob) {
    return
  }

  log({
    type: "background_job_run_completion",
    backgroundJob: backgroundJobName,
    runId,
    timestamp: timestamp()
  })
}

export const emailTypeSignupEmailAddressVerificationCode = "signup_email_address_verification_code"
export const emailTypeSigninEmailCode = "signin_email_code"
export const emailTypeSignedInNotification = "signed_in_notification"
export const emailTypeEmailAddressUpdatedNotification = "email_address_updated_notification"
export const emailTypeEmailAddressUpdateNewEmailAddressVerificationCode =
  "email_address_update_new_email_address_verification_code"
export const emailTypeIdentityVerificationEmailCode = "identity_verification_email_code"
export const emailTypePasskeyRegisteredNotification = "passkey_registered_notification"
export const emailTypePasskeyDeletedNotification = "passkey_deleted_notification"
export const emailTypePasswordUpdatedNotification = "password_updated_notification"
export const emailTypePasswordResetEmailCode = "password_reset_email_code"
export const emailTypeOAuthAccountConnectedNotification = "oauth_account_connected_notification"
export const emailTypeOAuthAccountDisconnectedNotification =
  "oauth_account_disconnected_notification"

export const emailTypeEmailAddressRemovedNotification = "email_address_removed_notification"
export const emailTypePasswordRemovedNotification = "password_removed_notification"
export const emailTypePasskeyOnlyUpdatedNotification = "passkey_only_updated_notification"
export const emailTypeRecoveryCodesGeneratedNotification = "recovery_codes_generated_notification"
export const emailTypeAccountRecoveredNotification = "account_recovered_notification"
export const emailTypeTwoFactorEmailCode = "two_factor_email_code"
export const emailTypeTwoFactorRegisteredNotification = "two_factor_registered_notification"
export const emailTypeTwoFactorDeletedNotification = "two_factor_deleted_notification"
export const emailTypeRecoveryCodeUsedNotification = "recovery_code_used_notification"

export function logRequestEmail(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  emailAddress: string,
  emailType: string
): void {
  if (!server.logging.requestEmail) {
    return
  }

  log({
    type: "request_email",
    requestId,
    clientIPAddress,
    timestamp: timestamp(),
    emailAddress,
    emailType
  })
}

export const phoneMessageTypeSignupPhoneNumberVerificationCode =
  "signup_phone_number_verification_code"
export const phoneMessageTypeSigninPhoneCode = "signin_phone_code"
export const phoneMessageTypePhoneNumberUpdateNewPhoneNumberVerificationCode =
  "phone_number_update_new_phone_number_verification_code"
export const phoneMessageTypeIdentityVerificationPhoneCode = "identity_verification_phone_code"
export const phoneMessageTypePasswordResetPhoneCode = "password_reset_phone_code"
export const phoneMessageTypeTwoFactorPhoneCode = "two_factor_phone_code"

export function logRequestPhoneMessage(
  server: Logger,
  requestId: string,
  clientIPAddress: string,
  phoneNumber: string,
  phoneMessageType: string
): void {
  if (!server.logging.requestPhoneMessage) {
    return
  }

  log({
    type: "request_phone_message",
    requestId,
    clientIPAddress,
    timestamp: timestamp(),
    phoneNumber,
    phoneMessageType
  })
}
