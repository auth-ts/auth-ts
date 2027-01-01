import type { TOTPAlgorithm } from "./totp"
import type { TwoFactorMethod } from "./two_factor_options"

export type VerifyingAction =
  | "email_address_update"
  | "phone_number_update"
  | "passkey_registration"
  | "passkey_deletion"
  | "session_deletion"
  | "account_deletion"
  | "oauth_account_connection"
  | "oauth_account_disconnection"
  | "username_update"
  | "password_update"
  | "passkey_only_update"
  | "recovery_code_generation"
  | "two_factor_registration"
  | "two_factor_deletion"
  | "application_action"

// What a second step is for.
export type TwoFactorVerifyingAction = "signin" | "password_reset"

export type UserIdentifier =
  | { emailAddress: string; phoneNumber?: undefined }
  | { phoneNumber: string; emailAddress?: undefined }

export type AccountIdentifier =
  | (UserIdentifier & { username?: undefined })
  | { username: string; emailAddress?: undefined; phoneNumber?: undefined }

export interface Actions {
  start_signup: {
    values: UserIdentifier & { rememberMe?: boolean }
    result: { signupSessionToken: string }
    errorCode:
      | "invalid_email_address"
      | "invalid_phone_number"
      | "unexpected_error"
      | "signup_not_allowed"
      | "email_address_already_used"
      | "phone_number_already_used"
      | "rate_limited"
      | "account_limit_reached"
  }
  cancel_signup: {
    values: { signupSessionToken: string }
    result: {}
    errorCode: "invalid_signup_session_token" | "unexpected_error" | "conflict"
  }
  send_signup_email_address_verification_code: {
    values: { signupSessionToken: string }
    result: {}
    errorCode:
      | "invalid_signup_session_token"
      | "unexpected_error"
      | "signup_not_allowed"
      | "email_address_already_verified"
      | "email_address_not_set"
      | "rate_limited"
      | "conflict"
  }
  verify_signup_email_address_verification_code: {
    values: { signupSessionToken: string; verificationCode: string }
    result: {}
    errorCode:
      | "invalid_signup_session_token"
      | "unexpected_error"
      | "email_address_already_verified"
      | "email_address_not_set"
      | "rate_limited"
      | "incorrect_verification_code"
      | "conflict"
  }
  send_signup_phone_number_verification_code: {
    values: { signupSessionToken: string }
    result: {}
    errorCode:
      | "invalid_signup_session_token"
      | "unexpected_error"
      | "signup_not_allowed"
      | "phone_number_already_verified"
      | "phone_number_not_set"
      | "rate_limited"
      | "conflict"
  }
  verify_signup_phone_number_verification_code: {
    values: { signupSessionToken: string; verificationCode: string }
    result: {}
    errorCode:
      | "invalid_signup_session_token"
      | "unexpected_error"
      | "phone_number_already_verified"
      | "phone_number_not_set"
      | "rate_limited"
      | "incorrect_verification_code"
      | "conflict"
  }
  set_signup_password: {
    values: { signupSessionToken: string; password: string }
    result: { sessionToken: string }
    errorCode:
      | "invalid_signup_session_token"
      | "unexpected_error"
      | "signup_not_allowed"
      | "email_address_not_verified"
      | "phone_number_not_verified"
      | "passkey_webauthn_credential_set"
      | "invalid_password"
      | "weak_password"
      | "rate_limited"
      | "email_address_already_used"
      | "phone_number_already_used"
      | "conflict"
      | "account_limit_reached"
  }
  complete_code_signup: {
    values: { signupSessionToken: string }
    result: { sessionToken: string }
    errorCode:
      | "invalid_signup_session_token"
      | "unexpected_error"
      | "signup_not_allowed"
      | "email_address_not_verified"
      | "phone_number_not_verified"
      | "passkey_webauthn_credential_set"
      | "email_address_already_used"
      | "phone_number_already_used"
      | "account_limit_reached"
      | "conflict"
  }
  set_signup_passkey_webauthn_credential: {
    values: {
      signupSessionToken: string
      webauthnAuthenticatorData: string
      webauthnClientDataJSON: string
    }
    result: {}
    errorCode:
      | "invalid_signup_session_token"
      | "unexpected_error"
      | "email_address_not_verified"
      | "phone_number_not_verified"
      | "passkey_webauthn_credential_already_set"
      | "invalid_or_unsupported_public_key"
      | "invalid_webauthn_authenticator_data"
      | "invalid_webauthn_client_data_json"
      | "webauthn_credential_id_already_used"
      | "conflict"
  }
  set_signup_passkey_name: {
    values: { signupSessionToken: string; passkeyName: string }
    result: { sessionToken: string }
    errorCode:
      | "invalid_signup_session_token"
      | "unexpected_error"
      | "signup_not_allowed"
      | "email_address_not_verified"
      | "phone_number_not_verified"
      | "passkey_webauthn_credential_not_set"
      | "invalid_passkey_name"
      | "email_address_already_used"
      | "phone_number_already_used"
      | "webauthn_credential_id_already_used"
      | "conflict"
      | "account_limit_reached"
  }
  sign_in: {
    values: AccountIdentifier & { password: string; rememberMe?: boolean }
    result: { sessionToken: string }
    errorCode:
      | "invalid_email_address"
      | "invalid_phone_number"
      | "invalid_username"
      | "user_not_found"
      | "passkey_required"
      | "unexpected_error"
      | "signin_not_allowed"
      | "rate_limited"
      | "incorrect_password"
      | "two_factor_required"
      | "account_limit_reached"
  }
  sign_out: {
    values: { sessionToken: string; sessionId?: string; forgetDevice?: boolean }
    result: {}
    errorCode: "invalid_session_token" | "unexpected_error" | "session_not_found" | "conflict"
  }
  sign_out_all_devices: {
    values: { sessionToken: string }
    result: {}
    errorCode: "invalid_session_token" | "unexpected_error" | "conflict"
  }
  switch_account: {
    values: { sessionId: string }
    result: { sessionToken: string }
    errorCode: "session_not_found" | "signin_not_allowed" | "unexpected_error"
  }
  sign_out_all_accounts: {
    values: {}
    result: {}
    errorCode: "unexpected_error"
  }
  check_username_availability: {
    values: { username: string }
    result: { available: boolean }
    errorCode: "invalid_username" | "unexpected_error"
  }
  set_username: {
    values: { sessionToken: string; username: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_username"
      | "rate_limited"
      | "username_already_set"
      | "username_already_used"
      | "conflict"
  }
  start_username_update: {
    values: { sessionToken: string }
    result: { usernameUpdateSessionToken: string; identityVerificationSessionToken?: string }
    errorCode: "invalid_session_token" | "unexpected_error" | "username_not_set" | "conflict"
  }
  cancel_username_update: {
    values: { sessionToken: string; usernameUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_username_update_session_token"
      | "session_mismatch"
      | "conflict"
  }
  verify_username_update_user_password: {
    values: { sessionToken: string; password: string; usernameUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_username_update_session_token"
      | "session_mismatch"
      | "user_identity_already_verified"
      | "passkey_required"
      | "two_factor_required"
      | "conflict"
      | "rate_limited"
      | "incorrect_password"
  }
  set_username_update_new_username: {
    values: {
      sessionToken: string
      newUsername: string | null
      usernameUpdateSessionToken: string
    }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_username_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "username_not_set"
      | "last_signin_method"
      | "invalid_username"
      | "rate_limited"
      | "username_already_used"
      | "conflict"
  }
  start_email_code_signin: {
    values: { emailAddress: string; rememberMe?: boolean }
    result: { emailCodeSigninSessionToken: string }
    errorCode:
      | "invalid_email_address"
      | "user_not_found"
      | "passkey_required"
      | "unexpected_error"
      | "rate_limited"
      | "conflict"
  }
  cancel_email_code_signin: {
    values: { emailCodeSigninSessionToken: string }
    result: {}
    errorCode: "invalid_email_code_signin_session_token" | "unexpected_error" | "conflict"
  }
  verify_email_code_signin_email_code: {
    values: { emailCodeSigninSessionToken: string; emailCode: string }
    result: { sessionToken: string }
    errorCode:
      | "invalid_email_code_signin_session_token"
      | "unexpected_error"
      | "signin_not_allowed"
      | "conflict"
      | "rate_limited"
      | "incorrect_email_code"
      | "account_limit_reached"
  }
  start_phone_code_signin: {
    values: { phoneNumber: string; rememberMe?: boolean }
    result: { phoneCodeSigninSessionToken: string }
    errorCode:
      | "invalid_phone_number"
      | "user_not_found"
      | "passkey_required"
      | "unexpected_error"
      | "rate_limited"
      | "conflict"
  }
  cancel_phone_code_signin: {
    values: { phoneCodeSigninSessionToken: string }
    result: {}
    errorCode: "invalid_phone_code_signin_session_token" | "unexpected_error" | "conflict"
  }
  verify_phone_code_signin_phone_code: {
    values: { phoneCodeSigninSessionToken: string; phoneCode: string }
    result: { sessionToken: string }
    errorCode:
      | "invalid_phone_code_signin_session_token"
      | "unexpected_error"
      | "signin_not_allowed"
      | "conflict"
      | "rate_limited"
      | "incorrect_phone_code"
      | "account_limit_reached"
  }
  start_passkey_signin: {
    values: {}
    result: { passkeySigninAttemptId: string; webauthnChallenge: string }
    errorCode: "unexpected_error" | "rate_limited"
  }
  cancel_passkey_signin: {
    values: { passkeySigninAttemptId: string }
    result: {}
    errorCode: "passkey_signin_attempt_not_found" | "unexpected_error" | "conflict"
  }
  verify_passkey_signin_webauthn_signature: {
    values: {
      passkeySigninAttemptId: string
      webauthnCredentialId: string
      webauthnAuthenticatorData: string
      webauthnClientDataJSON: string
      webauthnSignature: string
      webauthnUserHandle: string
      rememberMe?: boolean
    }
    result: { sessionToken: string }
    errorCode:
      | "passkey_signin_attempt_not_found"
      | "unexpected_error"
      | "signin_not_allowed"
      | "passkey_not_found"
      | "invalid_webauthn_authenticator_data"
      | "invalid_webauthn_client_data_json"
      | "invalid_webauthn_signature"
      | "conflict"
      | "account_limit_reached"
  }
  get_webauthn_credential_ids: {
    values: { sessionToken: string }
    result: { webauthnCredentialIds: string[] }
    errorCode: "invalid_session_token" | "unexpected_error"
  }
  cancel_identity_verification: {
    values: { sessionToken: string; identityVerificationSessionToken: string }
    result: { cancelledAction: VerifyingAction }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
      | "conflict"
  }
  verify_identity_verification_passkey_webauthn_signature: {
    values: {
      sessionToken: string
      webauthnCredentialId: string
      webauthnAuthenticatorData: string
      webauthnClientDataJSON: string
      webauthnSignature: string
      webauthnUserHandle?: string
      identityVerificationSessionToken: string
    }
    result: { verifiedAction: VerifyingAction }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
      | "passkey_required"
      | "two_factor_required"
      | "passkey_not_found"
      | "user_mismatch"
      | "invalid_webauthn_authenticator_data"
      | "invalid_webauthn_client_data_json"
      | "invalid_webauthn_signature"
      | "conflict"
  }
  issue_identity_verification_email_code: {
    values: { sessionToken: string; identityVerificationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
      | "passkey_required"
      | "two_factor_required"
      | "rate_limited"
      | "email_address_not_set"
      | "conflict"
  }
  revoke_identity_verification_email_code: {
    values: { sessionToken: string; identityVerificationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
      | "email_code_not_issued"
      | "conflict"
  }
  verify_identity_verification_email_code: {
    values: {
      sessionToken: string
      emailCode: string
      identityVerificationSessionToken: string
    }
    result: { verifiedAction: VerifyingAction }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "conflict"
      | "session_mismatch"
      | "passkey_required"
      | "two_factor_required"
      | "email_code_not_issued"
      | "rate_limited"
      | "incorrect_email_code"
  }
  issue_identity_verification_phone_code: {
    values: { sessionToken: string; identityVerificationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
      | "passkey_required"
      | "two_factor_required"
      | "rate_limited"
      | "phone_number_not_set"
      | "conflict"
  }
  revoke_identity_verification_phone_code: {
    values: { sessionToken: string; identityVerificationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
      | "phone_code_not_issued"
      | "conflict"
  }
  verify_identity_verification_phone_code: {
    values: {
      sessionToken: string
      phoneCode: string
      identityVerificationSessionToken: string
    }
    result: { verifiedAction: VerifyingAction }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "conflict"
      | "session_mismatch"
      | "passkey_required"
      | "two_factor_required"
      | "phone_code_not_issued"
      | "rate_limited"
      | "incorrect_phone_code"
  }
  issue_identity_verification_oauth_authorization_url: {
    values: {
      sessionToken: string
      identityVerificationSessionToken: string
      provider: string
      redirectURL?: string
      errorURL?: string
    }
    result: { authorizationURL: string }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
      | "passkey_required"
      | "two_factor_required"
      | "oauth_provider_not_found"
      | "oauth_account_not_found"
      | "invalid_redirect_url"
      | "invalid_error_url"
      | "conflict"
  }
  start_email_address_update: {
    values: { sessionToken: string }
    result: { emailAddressUpdateSessionToken: string; identityVerificationSessionToken?: string }
    errorCode: "invalid_session_token" | "unexpected_error" | "conflict"
  }
  cancel_email_address_update: {
    values: { sessionToken: string; emailAddressUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_email_address_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  verify_email_address_update_user_password: {
    values: { sessionToken: string; password: string; emailAddressUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_email_address_update_session_token"
      | "session_mismatch"
      | "user_identity_already_verified"
      | "passkey_required"
      | "two_factor_required"
      | "conflict"
      | "rate_limited"
      | "incorrect_password"
  }
  set_email_address_update_new_email_address: {
    values: {
      sessionToken: string
      newEmailAddress: string | null
      emailAddressUpdateSessionToken: string
    }
    // Empty after a removal, which ends the update.
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_email_address_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "new_email_address_already_set"
      | "email_address_not_set"
      | "used_for_two_factor"
      | "last_signin_method"
      | "invalid_email_address"
      | "email_address_already_used"
      | "rate_limited"
      | "conflict"
  }
  send_email_address_update_new_email_address_verification_code: {
    values: { sessionToken: string; emailAddressUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_email_address_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "new_email_address_not_set"
      | "rate_limited"
      | "conflict"
  }
  verify_email_address_update_new_email_address_verification_code: {
    values: {
      sessionToken: string
      verificationCode: string
      emailAddressUpdateSessionToken: string
    }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_email_address_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "new_email_address_not_set"
      | "rate_limited"
      | "incorrect_verification_code"
      | "email_address_already_used"
      | "conflict"
  }
  start_phone_number_update: {
    values: { sessionToken: string }
    result: { phoneNumberUpdateSessionToken: string; identityVerificationSessionToken?: string }
    errorCode: "invalid_session_token" | "unexpected_error" | "conflict"
  }
  cancel_phone_number_update: {
    values: { sessionToken: string; phoneNumberUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_phone_number_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  verify_phone_number_update_user_password: {
    values: { sessionToken: string; password: string; phoneNumberUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_phone_number_update_session_token"
      | "session_mismatch"
      | "user_identity_already_verified"
      | "passkey_required"
      | "two_factor_required"
      | "conflict"
      | "rate_limited"
      | "incorrect_password"
  }
  set_phone_number_update_new_phone_number: {
    values: {
      sessionToken: string
      newPhoneNumber: string | null
      phoneNumberUpdateSessionToken: string
    }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_phone_number_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "new_phone_number_already_set"
      | "phone_number_not_set"
      | "used_for_two_factor"
      | "last_signin_method"
      | "invalid_phone_number"
      | "phone_number_already_used"
      | "rate_limited"
      | "conflict"
  }
  send_phone_number_update_new_phone_number_verification_code: {
    values: { sessionToken: string; phoneNumberUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_phone_number_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "new_phone_number_not_set"
      | "rate_limited"
      | "conflict"
  }
  verify_phone_number_update_new_phone_number_verification_code: {
    values: {
      sessionToken: string
      verificationCode: string
      phoneNumberUpdateSessionToken: string
    }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_phone_number_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "new_phone_number_not_set"
      | "rate_limited"
      | "incorrect_verification_code"
      | "phone_number_already_used"
      | "conflict"
  }
  start_passkey_registration: {
    values: { sessionToken: string }
    result: { passkeyRegistrationSessionToken: string; identityVerificationSessionToken: string }
    errorCode: "invalid_session_token" | "unexpected_error" | "passkey_limit_reached" | "conflict"
  }
  cancel_passkey_registration: {
    values: { sessionToken: string; passkeyRegistrationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_passkey_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  set_passkey_registration_passkey_webauthn_credential: {
    values: {
      sessionToken: string
      passkeyRegistrationSessionToken: string
      webauthnAuthenticatorData: string
      webauthnClientDataJSON: string
    }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_passkey_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "webauthn_credential_already_set"
      | "invalid_or_unsupported_public_key"
      | "invalid_webauthn_authenticator_data"
      | "invalid_webauthn_client_data_json"
      | "webauthn_credential_id_already_used"
      | "conflict"
  }
  set_passkey_registration_passkey_name: {
    values: {
      sessionToken: string
      passkeyRegistrationSessionToken: string
      passkeyName: string
    }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_passkey_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "webauthn_credential_not_set"
      | "invalid_passkey_name"
      | "passkey_limit_reached"
      | "webauthn_credential_id_already_used"
      | "conflict"
  }
  start_passkey_deletion: {
    values: { sessionToken: string; passkeyId: string }
    result: { passkeyDeletionSessionToken: string; identityVerificationSessionToken: string }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "passkey_not_found"
      | "last_signin_method"
      | "conflict"
  }
  cancel_passkey_deletion: {
    values: { sessionToken: string; passkeyDeletionSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_passkey_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  confirm_passkey_deletion: {
    values: { sessionToken: string; passkeyDeletionSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_passkey_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "last_signin_method"
      | "conflict"
  }
  rename_passkey: {
    values: { sessionToken: string; passkeyId: string; passkeyName: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_passkey_name"
      | "passkey_not_found"
  }
  start_passkey_only_update: {
    values: { sessionToken: string; passkeyOnly: boolean }
    result: { passkeyOnlyUpdateSessionToken: string; identityVerificationSessionToken: string }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "passkey_not_found"
      | "recovery_codes_not_set"
      | "conflict"
  }
  cancel_passkey_only_update: {
    values: { sessionToken: string; passkeyOnlyUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_passkey_only_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  confirm_passkey_only_update: {
    values: { sessionToken: string; passkeyOnlyUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_passkey_only_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "passkey_not_found"
      | "recovery_codes_not_set"
      | "conflict"
  }
  start_recovery_code_generation: {
    values: { sessionToken: string }
    result: { recoveryCodeGenerationSessionToken: string; identityVerificationSessionToken: string }
    errorCode: "invalid_session_token" | "unexpected_error" | "conflict" | "two_factor_not_set"
  }
  cancel_recovery_code_generation: {
    values: { sessionToken: string; recoveryCodeGenerationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_recovery_code_generation_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  confirm_recovery_code_generation: {
    values: { sessionToken: string; recoveryCodeGenerationSessionToken: string }
    result: { recoveryCodes: string[] }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_recovery_code_generation_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  start_account_recovery: {
    values: { recoveryCode: string; rememberMe?: boolean }
    result: { accountRecoverySessionToken: string }
    errorCode:
      | "unexpected_error"
      | "signin_not_allowed"
      | "rate_limited"
      | "incorrect_recovery_code"
      | "account_recovery_not_available"
      | "account_limit_reached"
  }
  cancel_account_recovery: {
    values: { accountRecoverySessionToken: string }
    result: {}
    errorCode: "invalid_account_recovery_session_token" | "unexpected_error" | "conflict"
  }
  set_account_recovery_passkey_webauthn_credential: {
    values: {
      accountRecoverySessionToken: string
      webauthnAuthenticatorData: string
      webauthnClientDataJSON: string
    }
    result: {}
    errorCode:
      | "invalid_account_recovery_session_token"
      | "unexpected_error"
      | "passkey_already_verified"
      | "invalid_or_unsupported_public_key"
      | "invalid_webauthn_authenticator_data"
      | "invalid_webauthn_client_data_json"
      | "webauthn_credential_id_already_used"
      | "conflict"
  }
  verify_account_recovery_passkey_webauthn_signature: {
    values: {
      accountRecoverySessionToken: string
      webauthnAuthenticatorData: string
      webauthnClientDataJSON: string
      webauthnSignature: string
      webauthnUserHandle?: string
    }
    result: {}
    errorCode:
      | "invalid_account_recovery_session_token"
      | "unexpected_error"
      | "webauthn_credential_not_set"
      | "passkey_already_verified"
      | "invalid_webauthn_authenticator_data"
      | "invalid_webauthn_client_data_json"
      | "invalid_webauthn_signature"
      | "conflict"
  }
  set_account_recovery_passkey_name: {
    values: { accountRecoverySessionToken: string; passkeyName: string }
    result: { sessionToken: string; recoveryCodes: string[] }
    errorCode:
      | "invalid_account_recovery_session_token"
      | "unexpected_error"
      | "signin_not_allowed"
      | "passkey_not_verified"
      | "invalid_passkey_name"
      | "webauthn_credential_id_already_used"
      | "conflict"
      | "account_limit_reached"
  }
  start_session_deletion: {
    values: { sessionToken: string } & (
      | { sessionId: string; allOtherDevices?: undefined }
      | { allOtherDevices: true; sessionId?: undefined }
    )
    result: { sessionDeletionSessionToken: string; identityVerificationSessionToken?: string }
    errorCode: "invalid_session_token" | "unexpected_error" | "session_not_found" | "conflict"
  }
  cancel_session_deletion: {
    values: {
      sessionToken: string
      sessionDeletionSessionToken: string
    }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_session_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  verify_session_deletion_user_password: {
    values: { sessionToken: string; sessionDeletionSessionToken: string; password: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_session_deletion_session_token"
      | "session_mismatch"
      | "user_identity_already_verified"
      | "passkey_required"
      | "two_factor_required"
      | "conflict"
      | "rate_limited"
      | "incorrect_password"
  }
  confirm_session_deletion: {
    values: {
      sessionToken: string
      sessionDeletionSessionToken: string
    }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_session_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  cancel_application_action: {
    values: {
      sessionToken: string
      applicationActionSessionToken: string
      operationId: string
    }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_application_action_session_token"
      | "session_mismatch"
      | "conflict"
  }
  verify_application_action_user_password: {
    values: {
      sessionToken: string
      applicationActionSessionToken: string
      operationId: string
      password: string
    }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_application_action_session_token"
      | "session_mismatch"
      | "user_identity_already_verified"
      | "passkey_required"
      | "two_factor_required"
      | "conflict"
      | "rate_limited"
      | "incorrect_password"
  }
  start_account_deletion: {
    values: { sessionToken: string }
    result: { accountDeletionSessionToken: string; identityVerificationSessionToken?: string }
    errorCode: "invalid_session_token" | "unexpected_error" | "conflict"
  }
  cancel_account_deletion: {
    values: { sessionToken: string; accountDeletionSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_account_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  verify_account_deletion_user_password: {
    values: { sessionToken: string; accountDeletionSessionToken: string; password: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_account_deletion_session_token"
      | "session_mismatch"
      | "user_identity_already_verified"
      | "passkey_required"
      | "two_factor_required"
      | "conflict"
      | "rate_limited"
      | "incorrect_password"
  }
  confirm_account_deletion: {
    values: { sessionToken: string; accountDeletionSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_account_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  start_password_update: {
    values: { sessionToken: string }
    result: { passwordUpdateSessionToken: string; identityVerificationSessionToken?: string }
    errorCode: "invalid_session_token" | "unexpected_error" | "passkey_required" | "conflict"
  }
  cancel_password_update: {
    values: { sessionToken: string; passwordUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_password_update_session_token"
      | "session_mismatch"
      | "conflict"
  }
  verify_password_update_user_password: {
    values: { sessionToken: string; passwordUpdateSessionToken: string; password: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_password_update_session_token"
      | "session_mismatch"
      | "user_identity_already_verified"
      | "two_factor_required"
      | "rate_limited"
      | "incorrect_password"
      | "conflict"
  }
  set_password_update_new_password: {
    values: {
      sessionToken: string
      passwordUpdateSessionToken: string
      newPassword: string | null
    }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_password_update_session_token"
      | "session_mismatch"
      | "user_identity_not_verified"
      | "last_signin_method"
      | "invalid_password"
      | "weak_password"
      | "rate_limited"
      | "conflict"
  }
  start_password_reset: {
    values: AccountIdentifier & { rememberMe?: boolean }
    result: { passwordResetSessionToken: string }
    errorCode:
      | "invalid_email_address"
      | "invalid_phone_number"
      | "invalid_username"
      | "user_not_found"
      | "passkey_required"
      | "unexpected_error"
      | "rate_limited"
      | "conflict"
  }
  cancel_password_reset: {
    values: { passwordResetSessionToken: string }
    result: {}
    errorCode: "invalid_password_reset_session_token" | "unexpected_error" | "conflict"
  }
  verify_password_reset_email_code: {
    values: { passwordResetSessionToken: string; emailCode: string }
    result: {}
    errorCode:
      | "invalid_password_reset_session_token"
      | "unexpected_error"
      | "user_identity_already_verified"
      | "email_code_not_issued"
      | "conflict"
      | "rate_limited"
      | "incorrect_email_code"
      | "two_factor_required"
  }
  verify_password_reset_phone_code: {
    values: { passwordResetSessionToken: string; phoneCode: string }
    result: {}
    errorCode:
      | "invalid_password_reset_session_token"
      | "unexpected_error"
      | "user_identity_already_verified"
      | "phone_code_not_issued"
      | "conflict"
      | "rate_limited"
      | "incorrect_phone_code"
      | "two_factor_required"
  }
  set_password_reset_new_password: {
    values: { passwordResetSessionToken: string; newPassword: string }
    result: { sessionToken: string }
    errorCode:
      | "invalid_password_reset_session_token"
      | "unexpected_error"
      | "signin_not_allowed"
      | "verification_code_not_verified"
      | "two_factor_not_verified"
      | "conflict"
      | "invalid_password"
      | "weak_password"
      | "rate_limited"
      | "account_limit_reached"
  }
  start_oauth_signin: {
    values: { provider: string; redirectURL?: string; errorURL?: string; rememberMe?: boolean }
    result: { oauthSigninSessionToken: string; authorizationURL: string }
    errorCode:
      | "oauth_provider_not_found"
      | "invalid_redirect_url"
      | "invalid_error_url"
      | "rate_limited"
      | "unexpected_error"
  }
  cancel_oauth_signin: {
    values: { oauthSigninSessionToken: string }
    result: {}
    errorCode: "invalid_oauth_signin_session_token" | "unexpected_error" | "conflict"
  }
  start_oauth_account_connection: {
    values: { sessionToken: string; provider: string; redirectURL?: string; errorURL?: string }
    result: { oauthAccountConnectionSessionToken: string; identityVerificationSessionToken: string }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "oauth_provider_not_found"
      | "invalid_redirect_url"
      | "invalid_error_url"
      | "conflict"
  }
  cancel_oauth_account_connection: {
    values: { sessionToken: string; oauthAccountConnectionSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_oauth_account_connection_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  issue_oauth_account_connection_authorization_url: {
    values: { sessionToken: string; oauthAccountConnectionSessionToken: string }
    result: { authorizationURL: string }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_oauth_account_connection_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "oauth_provider_not_found"
      | "conflict"
  }
  start_oauth_account_disconnection: {
    values: { sessionToken: string; oauthAccountId: string }
    result: {
      oauthAccountDisconnectionSessionToken: string
      identityVerificationSessionToken: string
    }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "oauth_account_not_found"
      | "last_signin_method"
      | "conflict"
  }
  cancel_oauth_account_disconnection: {
    values: { sessionToken: string; oauthAccountDisconnectionSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_oauth_account_disconnection_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  confirm_oauth_account_disconnection: {
    values: { sessionToken: string; oauthAccountDisconnectionSessionToken: string }
    result: {}
    errorCode:
      | "last_signin_method"
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_oauth_account_disconnection_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  cancel_two_factor_verification: {
    values: { twoFactorVerificationSessionToken: string }
    result: { cancelledAction: TwoFactorVerifyingAction }
    errorCode: "invalid_two_factor_verification_session_token" | "unexpected_error" | "conflict"
  }
  issue_two_factor_verification_email_code: {
    values: { twoFactorVerificationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_two_factor_verification_session_token"
      | "unexpected_error"
      | "recovery_code_required"
      | "two_factor_method_mismatch"
      | "rate_limited"
      | "conflict"
  }
  issue_two_factor_verification_phone_code: {
    values: { twoFactorVerificationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_two_factor_verification_session_token"
      | "unexpected_error"
      | "recovery_code_required"
      | "two_factor_method_mismatch"
      | "rate_limited"
      | "conflict"
  }
  verify_two_factor_verification_email_code: {
    values: {
      twoFactorVerificationSessionToken: string
      emailCode: string
      rememberDevice?: boolean
    }
    result: { verifiedAction: TwoFactorVerifyingAction; sessionToken?: string }
    errorCode:
      | "invalid_two_factor_verification_session_token"
      | "unexpected_error"
      | "signin_not_allowed"
      | "recovery_code_required"
      | "two_factor_method_mismatch"
      | "email_code_not_issued"
      | "rate_limited"
      | "incorrect_email_code"
      | "conflict"
      | "account_limit_reached"
  }
  verify_two_factor_verification_phone_code: {
    values: {
      twoFactorVerificationSessionToken: string
      phoneCode: string
      rememberDevice?: boolean
    }
    result: { verifiedAction: TwoFactorVerifyingAction; sessionToken?: string }
    errorCode:
      | "invalid_two_factor_verification_session_token"
      | "unexpected_error"
      | "signin_not_allowed"
      | "recovery_code_required"
      | "two_factor_method_mismatch"
      | "phone_code_not_issued"
      | "rate_limited"
      | "incorrect_phone_code"
      | "conflict"
      | "account_limit_reached"
  }
  verify_two_factor_verification_totp: {
    values: { twoFactorVerificationSessionToken: string; totp: string; rememberDevice?: boolean }
    result: { verifiedAction: TwoFactorVerifyingAction; sessionToken?: string }
    errorCode:
      | "invalid_two_factor_verification_session_token"
      | "unexpected_error"
      | "signin_not_allowed"
      | "recovery_code_required"
      | "two_factor_method_mismatch"
      | "rate_limited"
      | "incorrect_totp"
      | "conflict"
      | "account_limit_reached"
  }
  verify_two_factor_verification_recovery_code: {
    values: { twoFactorVerificationSessionToken: string; recoveryCode: string }
    result: { verifiedAction: TwoFactorVerifyingAction; sessionToken?: string }
    errorCode:
      | "invalid_two_factor_verification_session_token"
      | "unexpected_error"
      | "signin_not_allowed"
      | "rate_limited"
      | "incorrect_recovery_code"
      | "conflict"
      | "account_limit_reached"
  }
  verify_identity_verification_user_password: {
    values: { sessionToken: string; identityVerificationSessionToken: string; password: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
      | "passkey_required"
      | "two_factor_not_set"
      | "rate_limited"
      | "incorrect_password"
      | "conflict"
  }
  verify_identity_verification_totp: {
    values: { sessionToken: string; identityVerificationSessionToken: string; totp: string }
    result: { verifiedAction: VerifyingAction }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
      | "passkey_required"
      | "two_factor_required"
      | "rate_limited"
      | "incorrect_totp"
      | "conflict"
  }
  verify_identity_verification_recovery_code: {
    values: {
      sessionToken: string
      identityVerificationSessionToken: string
      recoveryCode: string
    }
    result: { verifiedAction: VerifyingAction }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
      | "passkey_required"
      | "two_factor_required"
      | "rate_limited"
      | "incorrect_recovery_code"
      | "conflict"
  }
  start_two_factor_registration: {
    values: { sessionToken: string }
    result: { twoFactorRegistrationSessionToken: string; identityVerificationSessionToken: string }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "passkey_required"
      | "password_not_set"
      | "conflict"
  }
  cancel_two_factor_registration: {
    values: { sessionToken: string; twoFactorRegistrationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_two_factor_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  issue_two_factor_registration_totp_key: {
    values: { sessionToken: string; twoFactorRegistrationSessionToken: string }
    result: { totpKey: string; totpAlgorithm: TOTPAlgorithm; totpKeyURI: string }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_two_factor_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  issue_two_factor_registration_email_code: {
    values: { sessionToken: string; twoFactorRegistrationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_two_factor_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "email_address_not_set"
      | "rate_limited"
      | "conflict"
  }
  issue_two_factor_registration_phone_code: {
    values: { sessionToken: string; twoFactorRegistrationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_two_factor_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "phone_number_not_set"
      | "rate_limited"
      | "conflict"
  }
  verify_two_factor_registration_totp: {
    values: { sessionToken: string; twoFactorRegistrationSessionToken: string; totp: string }
    // Only when the user had no recovery codes left.
    result: { recoveryCodes?: string[] }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_two_factor_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "totp_key_not_issued"
      | "rate_limited"
      | "incorrect_totp"
      | "conflict"
  }
  verify_two_factor_registration_email_code: {
    values: {
      sessionToken: string
      twoFactorRegistrationSessionToken: string
      emailCode: string
    }
    result: { recoveryCodes?: string[] }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_two_factor_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "email_code_not_issued"
      | "rate_limited"
      | "incorrect_email_code"
      | "conflict"
  }
  verify_two_factor_registration_phone_code: {
    values: {
      sessionToken: string
      twoFactorRegistrationSessionToken: string
      phoneCode: string
    }
    result: { recoveryCodes?: string[] }
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_two_factor_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "phone_code_not_issued"
      | "rate_limited"
      | "incorrect_phone_code"
      | "conflict"
  }
  start_two_factor_deletion: {
    values: { sessionToken: string; twoFactorMethod: TwoFactorMethod }
    result: { twoFactorDeletionSessionToken: string; identityVerificationSessionToken: string }
    errorCode: "invalid_session_token" | "unexpected_error" | "two_factor_not_set" | "conflict"
  }
  cancel_two_factor_deletion: {
    values: {
      sessionToken: string
      twoFactorDeletionSessionToken: string
    }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_two_factor_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  confirm_two_factor_deletion: {
    values: {
      sessionToken: string
      twoFactorDeletionSessionToken: string
    }
    result: {}
    errorCode:
      | "invalid_session_token"
      | "unexpected_error"
      | "invalid_two_factor_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
}

// The callback has no JSON response, so it adds one of these to the errorURL as ?error=.
export type OAuthCallbackErrorCode =
  | "access_denied"
  | "invalid_state"
  | "unexpected_error"
  | "conflict"
  | "email_address_already_used"
  | "signup_not_allowed"
  | "signin_not_allowed"
  | "invalid_session_token"
  | "session_mismatch"
  | "oauth_account_already_used"
  | "oauth_account_not_connected"
  | "passkey_required"
  | "two_factor_required"
  | "account_limit_reached"

// With only keyof Actions, the declarations of an app would have to name Actions on TypeScript 5.4.
export type ActionName = Extract<keyof Actions, string>
export type ActionValues<A extends ActionName> = Actions[A]["values"]
export type ActionResultValues<A extends ActionName> = Actions[A]["result"]
export type ActionErrorCode<A extends ActionName = ActionName> = Actions[A]["errorCode"]

type KeyOfUnion<T> = T extends unknown ? keyof T : never
export type SessionTokenKey = Extract<
  KeyOfUnion<ActionValues<ActionName> | ActionResultValues<ActionName>>,
  "sessionToken" | `${string}SessionToken`
>

// The ID in a pending session's cookie isn't secret, so the client gets it and sends it back. Whatever
// started in another tab since then has another one. An application action has its operationId instead,
// and the signed-in session is matched with getSessionId.
type SessionIdKey<K extends SessionTokenKey> = K extends
  | "sessionToken"
  | "applicationActionSessionToken"
  ? never
  : K extends `${infer Name}Token`
    ? `${Name}Id`
    : never

// Not Omit, because the declarations of an app would have to name SessionTokenKey.
type ReplaceSessionTokens<T> = T extends unknown
  ? { [K in keyof T as K extends SessionTokenKey ? SessionIdKey<K> : K]: T[K] }
  : never

// {} would accept numbers, strings and objects with any property.
export type EmptyValues<T> = T extends unknown
  ? [keyof T] extends [never]
    ? Record<string, never>
    : T
  : never

export type ActionInputKey<A extends ActionName> = KeyOfUnion<ReplaceSessionTokens<ActionValues<A>>>
export type ActionInput<A extends ActionName> = EmptyValues<ReplaceSessionTokens<ActionValues<A>>>
export type ActionOutput<A extends ActionName> = ReplaceSessionTokens<ActionResultValues<A>>

/** The actions that start a second step when they return two_factor_required. */
export type TwoFactorStartingAction =
  | "sign_in"
  | "verify_password_reset_email_code"
  | "verify_password_reset_phone_code"

export function getSessionIdKey(key: SessionTokenKey): string | null {
  return key === "sessionToken" || key === "applicationActionSessionToken"
    ? null
    : key.replace(/Token$/, "Id")
}

export const sessionTokenCookieNames: Record<SessionTokenKey, string> = {
  sessionToken: "session_token",
  signupSessionToken: "signup_session_token",
  emailCodeSigninSessionToken: "email_code_signin_session_token",
  phoneCodeSigninSessionToken: "phone_code_signin_session_token",
  identityVerificationSessionToken: "identity_verification_session_token",
  emailAddressUpdateSessionToken: "email_address_update_session_token",
  phoneNumberUpdateSessionToken: "phone_number_update_session_token",
  usernameUpdateSessionToken: "username_update_session_token",
  passkeyRegistrationSessionToken: "passkey_registration_session_token",
  passkeyDeletionSessionToken: "passkey_deletion_session_token",
  passkeyOnlyUpdateSessionToken: "passkey_only_update_session_token",
  recoveryCodeGenerationSessionToken: "recovery_code_generation_session_token",
  accountRecoverySessionToken: "account_recovery_session_token",
  sessionDeletionSessionToken: "session_deletion_session_token",
  applicationActionSessionToken: "application_action_session_token",
  accountDeletionSessionToken: "account_deletion_session_token",
  passwordUpdateSessionToken: "password_update_session_token",
  passwordResetSessionToken: "password_reset_session_token",
  oauthSigninSessionToken: "oauth_signin_session_token",
  oauthAccountConnectionSessionToken: "oauth_account_connection_session_token",
  oauthAccountDisconnectionSessionToken: "oauth_account_disconnection_session_token",
  twoFactorVerificationSessionToken: "two_factor_verification_session_token",
  twoFactorRegistrationSessionToken: "two_factor_registration_session_token",
  twoFactorDeletionSessionToken: "two_factor_deletion_session_token"
}

export const verifyingActionSessionTokenKeys: Record<
  VerifyingAction,
  Exclude<SessionTokenKey, "sessionToken">
> = {
  email_address_update: "emailAddressUpdateSessionToken",
  phone_number_update: "phoneNumberUpdateSessionToken",
  passkey_registration: "passkeyRegistrationSessionToken",
  passkey_deletion: "passkeyDeletionSessionToken",
  session_deletion: "sessionDeletionSessionToken",
  account_deletion: "accountDeletionSessionToken",
  oauth_account_connection: "oauthAccountConnectionSessionToken",
  oauth_account_disconnection: "oauthAccountDisconnectionSessionToken",
  username_update: "usernameUpdateSessionToken",
  password_update: "passwordUpdateSessionToken",
  passkey_only_update: "passkeyOnlyUpdateSessionToken",
  recovery_code_generation: "recoveryCodeGenerationSessionToken",
  two_factor_registration: "twoFactorRegistrationSessionToken",
  two_factor_deletion: "twoFactorDeletionSessionToken",
  application_action: "applicationActionSessionToken"
}

export type AuthMethod = "password" | "passkey" | "signinCode" | "oauth"

export type ActionOption =
  | "emailAddress"
  | "phoneNumber"
  | "username"
  | "passkeyOnly"
  | "recoveryCodes"
  | "signupEmailAddress"
  | "signupPhoneNumber"
  | "signinEmailCode"
  | "signinPhoneCode"
  | "passwordResetEmailCode"
  | "passwordResetPhoneCode"
  | "identityVerification"
  | "identityVerificationEmailCode"
  | "identityVerificationPhoneCode"
  | "twoFactor"
  | "twoFactorEmailCode"
  | "twoFactorPhoneCode"
  | "twoFactorTOTP"
  | "allowRememberDevice"
  | "twoFactorRegistration"
  | "twoFactorRegistrationEmailCode"
  | "twoFactorRegistrationPhoneCode"
  | "twoFactorRegistrationTOTP"
  | "applicationActions"
  | "accountSwitching"

export type ActionRules = {
  readonly [A in ActionName]: {
    /** It needs one of these to be on. With null, it doesn't need any. */
    readonly methods: readonly AuthMethod[] | null
    /** It also needs one of these to be on. With null, it doesn't need any. */
    readonly options: readonly ActionOption[] | null
    /** The sessions that are over afterwards, so their cookies are deleted. */
    readonly ends: {
      readonly success: readonly SessionTokenKey[]
      readonly error?: { readonly [E in ActionErrorCode<A>]?: readonly SessionTokenKey[] }
    }
  }
}

const actionRulesByName = {
  start_signup: {
    methods: ["password", "passkey", "signinCode"],
    options: ["signupEmailAddress", "signupPhoneNumber"],
    ends: { success: [] }
  },
  cancel_signup: {
    methods: ["password", "passkey", "signinCode"],
    options: ["emailAddress", "phoneNumber"],
    ends: { success: ["signupSessionToken"] }
  },
  send_signup_email_address_verification_code: {
    methods: ["password", "passkey", "signinCode"],
    options: ["emailAddress"],
    ends: { success: [] }
  },
  send_signup_phone_number_verification_code: {
    methods: ["password", "passkey", "signinCode"],
    options: ["phoneNumber"],
    ends: { success: [] }
  },
  verify_signup_email_address_verification_code: {
    methods: ["password", "passkey", "signinCode"],
    options: ["emailAddress"],
    ends: { success: [] }
  },
  verify_signup_phone_number_verification_code: {
    methods: ["password", "passkey", "signinCode"],
    options: ["phoneNumber"],
    ends: { success: [] }
  },
  set_signup_password: {
    methods: ["password"],
    options: ["emailAddress", "phoneNumber"],
    ends: { success: ["signupSessionToken"] }
  },
  complete_code_signup: {
    methods: ["signinCode"],
    options: ["signinEmailCode", "signinPhoneCode"],
    ends: {
      success: ["signupSessionToken"],
      error: {
        email_address_already_used: ["signupSessionToken"],
        phone_number_already_used: ["signupSessionToken"]
      }
    }
  },
  set_signup_passkey_webauthn_credential: {
    methods: ["passkey"],
    options: ["emailAddress", "phoneNumber"],
    ends: { success: [] }
  },
  set_signup_passkey_name: {
    methods: ["passkey"],
    options: ["emailAddress", "phoneNumber"],
    ends: {
      success: ["signupSessionToken"],
      error: {
        email_address_already_used: ["signupSessionToken"],
        phone_number_already_used: ["signupSessionToken"]
      }
    }
  },
  sign_in: {
    methods: ["password"],
    options: ["emailAddress", "phoneNumber"],
    ends: { success: [] }
  },
  sign_out: {
    methods: null,
    options: null,
    ends: {
      success: ["sessionToken"],
      // The session was ended from elsewhere at the same time.
      error: { conflict: ["sessionToken"] }
    }
  },
  sign_out_all_devices: {
    methods: null,
    options: null,
    ends: { success: ["sessionToken"] }
  },
  switch_account: {
    methods: null,
    options: ["accountSwitching"],
    ends: { success: [] }
  },
  sign_out_all_accounts: {
    methods: null,
    options: ["accountSwitching"],
    ends: { success: [] }
  },
  check_username_availability: {
    methods: null,
    options: ["username"],
    ends: { success: [] }
  },
  set_username: {
    methods: null,
    options: ["username"],
    ends: { success: [] }
  },
  start_username_update: {
    methods: null,
    options: ["username"],
    ends: { success: [] }
  },
  cancel_username_update: {
    methods: null,
    options: ["username"],
    ends: { success: ["usernameUpdateSessionToken"] }
  },
  verify_username_update_user_password: {
    methods: ["password"],
    options: ["username"],
    ends: { success: [] }
  },
  set_username_update_new_username: {
    methods: null,
    options: ["username"],
    ends: {
      success: ["usernameUpdateSessionToken"],
      error: { last_signin_method: ["usernameUpdateSessionToken"] }
    }
  },
  start_email_code_signin: {
    methods: ["signinCode"],
    options: ["signinEmailCode"],
    ends: { success: [] }
  },
  start_phone_code_signin: {
    methods: ["signinCode"],
    options: ["signinPhoneCode"],
    ends: { success: [] }
  },
  cancel_email_code_signin: {
    methods: ["signinCode"],
    options: ["signinEmailCode"],
    ends: { success: ["emailCodeSigninSessionToken"] }
  },
  cancel_phone_code_signin: {
    methods: ["signinCode"],
    options: ["signinPhoneCode"],
    ends: { success: ["phoneCodeSigninSessionToken"] }
  },
  verify_email_code_signin_email_code: {
    methods: ["signinCode"],
    options: ["signinEmailCode"],
    ends: { success: ["emailCodeSigninSessionToken"] }
  },
  verify_phone_code_signin_phone_code: {
    methods: ["signinCode"],
    options: ["signinPhoneCode"],
    ends: { success: ["phoneCodeSigninSessionToken"] }
  },
  start_passkey_signin: {
    methods: ["passkey"],
    options: null,
    ends: { success: [] }
  },
  cancel_passkey_signin: {
    methods: ["passkey"],
    options: null,
    ends: { success: [] }
  },
  verify_passkey_signin_webauthn_signature: {
    methods: ["passkey"],
    options: null,
    ends: { success: [] }
  },
  get_webauthn_credential_ids: {
    methods: ["passkey"],
    options: null,
    ends: { success: [] }
  },
  cancel_identity_verification: {
    methods: null,
    options: ["identityVerification"],
    ends: { success: ["identityVerificationSessionToken"] }
  },
  verify_identity_verification_passkey_webauthn_signature: {
    methods: ["passkey"],
    options: null,
    ends: { success: ["identityVerificationSessionToken"] }
  },
  issue_identity_verification_email_code: {
    methods: null,
    options: ["identityVerificationEmailCode"],
    ends: { success: [] }
  },
  issue_identity_verification_phone_code: {
    methods: null,
    options: ["identityVerificationPhoneCode"],
    ends: { success: [] }
  },
  revoke_identity_verification_email_code: {
    methods: null,
    options: ["identityVerificationEmailCode"],
    ends: { success: [] }
  },
  revoke_identity_verification_phone_code: {
    methods: null,
    options: ["identityVerificationPhoneCode"],
    ends: { success: [] }
  },
  verify_identity_verification_email_code: {
    methods: null,
    options: ["identityVerificationEmailCode"],
    ends: { success: ["identityVerificationSessionToken"] }
  },
  verify_identity_verification_phone_code: {
    methods: null,
    options: ["identityVerificationPhoneCode"],
    ends: { success: ["identityVerificationSessionToken"] }
  },
  issue_identity_verification_oauth_authorization_url: {
    methods: ["oauth"],
    options: null,
    ends: { success: [] }
  },
  start_email_address_update: {
    methods: null,
    options: ["emailAddress"],
    ends: { success: [] }
  },
  start_phone_number_update: {
    methods: null,
    options: ["phoneNumber"],
    ends: { success: [] }
  },
  cancel_email_address_update: {
    methods: null,
    options: ["emailAddress"],
    ends: { success: ["emailAddressUpdateSessionToken"] }
  },
  cancel_phone_number_update: {
    methods: null,
    options: ["phoneNumber"],
    ends: { success: ["phoneNumberUpdateSessionToken"] }
  },
  verify_email_address_update_user_password: {
    methods: ["password"],
    options: ["emailAddress"],
    ends: { success: [] }
  },
  verify_phone_number_update_user_password: {
    methods: ["password"],
    options: ["phoneNumber"],
    ends: { success: [] }
  },
  set_email_address_update_new_email_address: {
    methods: null,
    options: ["emailAddress"],
    ends: {
      success: [],
      error: {
        last_signin_method: ["emailAddressUpdateSessionToken"],
        used_for_two_factor: ["emailAddressUpdateSessionToken"]
      }
    }
  },
  set_phone_number_update_new_phone_number: {
    methods: null,
    options: ["phoneNumber"],
    ends: {
      success: [],
      error: {
        last_signin_method: ["phoneNumberUpdateSessionToken"],
        used_for_two_factor: ["phoneNumberUpdateSessionToken"]
      }
    }
  },
  send_email_address_update_new_email_address_verification_code: {
    methods: null,
    options: ["emailAddress"],
    ends: { success: [] }
  },
  send_phone_number_update_new_phone_number_verification_code: {
    methods: null,
    options: ["phoneNumber"],
    ends: { success: [] }
  },
  verify_email_address_update_new_email_address_verification_code: {
    methods: null,
    options: ["emailAddress"],
    ends: { success: ["emailAddressUpdateSessionToken"] }
  },
  verify_phone_number_update_new_phone_number_verification_code: {
    methods: null,
    options: ["phoneNumber"],
    ends: { success: ["phoneNumberUpdateSessionToken"] }
  },
  start_passkey_registration: {
    methods: ["passkey"],
    options: null,
    ends: { success: [] }
  },
  cancel_passkey_registration: {
    methods: ["passkey"],
    options: null,
    ends: { success: ["passkeyRegistrationSessionToken"] }
  },
  set_passkey_registration_passkey_webauthn_credential: {
    methods: ["passkey"],
    options: null,
    ends: { success: [] }
  },
  set_passkey_registration_passkey_name: {
    methods: ["passkey"],
    options: null,
    ends: {
      success: ["passkeyRegistrationSessionToken"],
      error: { passkey_limit_reached: ["passkeyRegistrationSessionToken"] }
    }
  },
  start_passkey_deletion: {
    methods: ["passkey"],
    options: null,
    ends: { success: [] }
  },
  cancel_passkey_deletion: {
    methods: ["passkey"],
    options: null,
    ends: { success: ["passkeyDeletionSessionToken"] }
  },
  confirm_passkey_deletion: {
    methods: ["passkey"],
    options: null,
    ends: {
      success: ["passkeyDeletionSessionToken"],
      error: { last_signin_method: ["passkeyDeletionSessionToken"] }
    }
  },
  rename_passkey: {
    methods: ["passkey"],
    options: null,
    ends: { success: [] }
  },
  start_passkey_only_update: {
    methods: ["passkey"],
    options: ["passkeyOnly"],
    ends: { success: [] }
  },
  cancel_passkey_only_update: {
    methods: ["passkey"],
    options: ["passkeyOnly"],
    ends: { success: ["passkeyOnlyUpdateSessionToken"] }
  },
  confirm_passkey_only_update: {
    methods: ["passkey"],
    options: ["passkeyOnly"],
    ends: { success: ["passkeyOnlyUpdateSessionToken"] }
  },
  start_recovery_code_generation: {
    methods: null,
    options: ["recoveryCodes"],
    ends: { success: [] }
  },
  cancel_recovery_code_generation: {
    methods: null,
    options: ["recoveryCodes"],
    ends: { success: ["recoveryCodeGenerationSessionToken"] }
  },
  confirm_recovery_code_generation: {
    methods: null,
    options: ["recoveryCodes"],
    ends: { success: ["recoveryCodeGenerationSessionToken"] }
  },
  start_account_recovery: {
    methods: ["passkey"],
    options: ["passkeyOnly"],
    ends: { success: [] }
  },
  cancel_account_recovery: {
    methods: ["passkey"],
    options: ["passkeyOnly"],
    ends: { success: ["accountRecoverySessionToken"] }
  },
  set_account_recovery_passkey_webauthn_credential: {
    methods: ["passkey"],
    options: ["passkeyOnly"],
    ends: { success: [] }
  },
  verify_account_recovery_passkey_webauthn_signature: {
    methods: ["passkey"],
    options: ["passkeyOnly"],
    ends: { success: [] }
  },
  set_account_recovery_passkey_name: {
    methods: ["passkey"],
    options: ["passkeyOnly"],
    ends: { success: ["accountRecoverySessionToken"] }
  },
  start_session_deletion: {
    methods: null,
    options: null,
    ends: { success: [] }
  },
  cancel_session_deletion: {
    methods: null,
    options: null,
    ends: { success: ["sessionDeletionSessionToken"] }
  },
  verify_session_deletion_user_password: {
    methods: ["password"],
    options: null,
    ends: { success: [] }
  },
  confirm_session_deletion: {
    methods: null,
    options: null,
    ends: { success: ["sessionDeletionSessionToken"] }
  },
  cancel_application_action: {
    methods: null,
    options: ["applicationActions"],
    ends: { success: ["applicationActionSessionToken"] }
  },
  verify_application_action_user_password: {
    methods: ["password"],
    options: ["applicationActions"],
    ends: { success: [] }
  },
  start_account_deletion: {
    methods: null,
    options: null,
    ends: { success: [] }
  },
  cancel_account_deletion: {
    methods: null,
    options: null,
    ends: { success: ["accountDeletionSessionToken"] }
  },
  verify_account_deletion_user_password: {
    methods: ["password"],
    options: null,
    ends: { success: [] }
  },
  confirm_account_deletion: {
    methods: null,
    options: null,
    ends: { success: ["sessionToken", "accountDeletionSessionToken"] }
  },
  start_password_update: {
    methods: ["password"],
    options: null,
    ends: { success: [] }
  },
  cancel_password_update: {
    methods: ["password"],
    options: null,
    ends: { success: ["passwordUpdateSessionToken"] }
  },
  verify_password_update_user_password: {
    methods: ["password"],
    options: null,
    ends: { success: [] }
  },
  set_password_update_new_password: {
    methods: ["password"],
    options: null,
    ends: {
      success: ["passwordUpdateSessionToken"],
      error: { last_signin_method: ["passwordUpdateSessionToken"] }
    }
  },
  start_password_reset: {
    methods: ["password"],
    options: ["passwordResetEmailCode", "passwordResetPhoneCode"],
    ends: { success: [] }
  },
  cancel_password_reset: {
    methods: ["password"],
    options: ["passwordResetEmailCode", "passwordResetPhoneCode"],
    ends: { success: ["passwordResetSessionToken"] }
  },
  verify_password_reset_email_code: {
    methods: ["password"],
    options: ["passwordResetEmailCode"],
    ends: { success: [] }
  },
  verify_password_reset_phone_code: {
    methods: ["password"],
    options: ["passwordResetPhoneCode"],
    ends: { success: [] }
  },
  set_password_reset_new_password: {
    methods: ["password"],
    options: ["passwordResetEmailCode", "passwordResetPhoneCode"],
    ends: { success: ["passwordResetSessionToken"] }
  },
  start_oauth_signin: {
    methods: ["oauth"],
    options: null,
    ends: { success: [] }
  },
  cancel_oauth_signin: {
    methods: ["oauth"],
    options: null,
    ends: { success: ["oauthSigninSessionToken"] }
  },
  start_oauth_account_connection: {
    methods: ["oauth"],
    options: null,
    ends: { success: [] }
  },
  cancel_oauth_account_connection: {
    methods: ["oauth"],
    options: null,
    ends: { success: ["oauthAccountConnectionSessionToken"] }
  },
  issue_oauth_account_connection_authorization_url: {
    methods: ["oauth"],
    options: null,
    ends: { success: [] }
  },
  start_oauth_account_disconnection: {
    methods: ["oauth"],
    options: null,
    ends: { success: [] }
  },
  cancel_oauth_account_disconnection: {
    methods: ["oauth"],
    options: null,
    ends: { success: ["oauthAccountDisconnectionSessionToken"] }
  },
  confirm_oauth_account_disconnection: {
    methods: ["oauth"],
    options: null,
    ends: {
      success: ["oauthAccountDisconnectionSessionToken"],
      error: { last_signin_method: ["oauthAccountDisconnectionSessionToken"] }
    }
  },
  cancel_two_factor_verification: {
    methods: ["password"],
    options: ["twoFactor"],
    ends: { success: ["twoFactorVerificationSessionToken"] }
  },
  issue_two_factor_verification_email_code: {
    methods: ["password"],
    options: ["twoFactorEmailCode"],
    ends: { success: [] }
  },
  issue_two_factor_verification_phone_code: {
    methods: ["password"],
    options: ["twoFactorPhoneCode"],
    ends: { success: [] }
  },
  verify_two_factor_verification_email_code: {
    methods: ["password"],
    options: ["twoFactorEmailCode"],
    ends: { success: ["twoFactorVerificationSessionToken"] }
  },
  verify_two_factor_verification_phone_code: {
    methods: ["password"],
    options: ["twoFactorPhoneCode"],
    ends: { success: ["twoFactorVerificationSessionToken"] }
  },
  verify_two_factor_verification_totp: {
    methods: ["password"],
    options: ["twoFactorTOTP"],
    ends: { success: ["twoFactorVerificationSessionToken"] }
  },
  verify_two_factor_verification_recovery_code: {
    methods: ["password"],
    options: ["twoFactor"],
    ends: { success: ["twoFactorVerificationSessionToken"] }
  },
  verify_identity_verification_user_password: {
    methods: null,
    options: ["twoFactor"],
    ends: { success: [] }
  },
  verify_identity_verification_totp: {
    methods: null,
    options: ["twoFactorTOTP"],
    ends: { success: ["identityVerificationSessionToken"] }
  },
  verify_identity_verification_recovery_code: {
    methods: null,
    options: ["twoFactor"],
    ends: { success: ["identityVerificationSessionToken"] }
  },
  start_two_factor_registration: {
    methods: null,
    options: ["twoFactorRegistration"],
    ends: { success: [] }
  },
  cancel_two_factor_registration: {
    methods: null,
    options: ["twoFactorRegistration"],
    ends: { success: ["twoFactorRegistrationSessionToken"] }
  },
  issue_two_factor_registration_totp_key: {
    methods: null,
    options: ["twoFactorRegistrationTOTP"],
    ends: { success: [] }
  },
  issue_two_factor_registration_email_code: {
    methods: null,
    options: ["twoFactorRegistrationEmailCode"],
    ends: { success: [] }
  },
  issue_two_factor_registration_phone_code: {
    methods: null,
    options: ["twoFactorRegistrationPhoneCode"],
    ends: { success: [] }
  },
  verify_two_factor_registration_totp: {
    methods: null,
    options: ["twoFactorRegistrationTOTP"],
    ends: { success: ["twoFactorRegistrationSessionToken"] }
  },
  verify_two_factor_registration_email_code: {
    methods: null,
    options: ["twoFactorRegistrationEmailCode"],
    ends: { success: ["twoFactorRegistrationSessionToken"] }
  },
  verify_two_factor_registration_phone_code: {
    methods: null,
    options: ["twoFactorRegistrationPhoneCode"],
    ends: { success: ["twoFactorRegistrationSessionToken"] }
  },
  start_two_factor_deletion: {
    methods: null,
    options: ["twoFactor"],
    ends: { success: [] }
  },
  cancel_two_factor_deletion: {
    methods: null,
    options: ["twoFactor"],
    ends: { success: ["twoFactorDeletionSessionToken"] }
  },
  confirm_two_factor_deletion: {
    methods: null,
    options: ["twoFactor"],
    ends: { success: ["twoFactorDeletionSessionToken"] }
  }
} as const

type Rules = typeof actionRulesByName

// With isolatedDeclarations, the constant can't use satisfies itself. Assigning it to ActionRules finds
// everything except keys that don't exist, such as an error that the action doesn't return.
type OnlyKeysOf<T, Shape> = T extends readonly unknown[]
  ? T
  : { [K in keyof T]: K extends keyof Shape ? OnlyKeysOf<T[K], NonNullable<Shape[K]>> : never }

export type CheckedActionRules<T> = ActionRules & OnlyKeysOf<T, ActionRules>

export const actionRules: ActionRules = actionRulesByName satisfies CheckedActionRules<Rules>

// Keep autocomplete in sync with the endpoint's two gates. In an app without strictNullChecks, null is also
// a list, so it comes first.
type Matches<List, Available> = List extends null
  ? true
  : List extends readonly string[]
    ? Extract<List[number], Available> extends never
      ? false
      : true
    : true

export type AvailableActions<Available extends string> = {
  [A in ActionName]: Matches<Rules[A]["methods"], Available> extends true
    ? Matches<Rules[A]["options"], Available> extends true
      ? A
      : never
    : never
}[ActionName]
