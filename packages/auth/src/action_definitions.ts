import type { TwoFactorMethod } from "./two_factor_options"

export type VerifyingAction =
  | "email_address_update"
  | "phone_number_update"
  | "passkey_registration"
  | "passkey_deletion"
  | "auth_session_deletion"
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
  }
  set_signup_password: {
    values: { signupSessionToken: string; password: string }
    result: { authSessionToken: string }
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
  complete_signup_without_passkey_registration: {
    values: { signupSessionToken: string }
    result: { authSessionToken: string }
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
    result: { authSessionToken: string }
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
    result: { authSessionToken: string }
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
    values: { authSessionToken: string; authSessionId?: string; forgetDevice?: boolean }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "auth_session_not_found"
      | "conflict"
  }
  sign_out_all_devices: {
    values: { authSessionToken: string }
    result: {}
    errorCode: "invalid_auth_session_token" | "unexpected_error" | "conflict"
  }
  switch_account: {
    values: { authSessionId: string }
    result: { authSessionToken: string }
    errorCode: "auth_session_not_found" | "signin_not_allowed" | "unexpected_error"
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
    values: { authSessionToken: string; username: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_username"
      | "rate_limited"
      | "username_already_set"
      | "username_already_used"
      | "conflict"
  }
  start_username_update: {
    values: { authSessionToken: string }
    result: { usernameUpdateSessionToken: string; identityVerificationSessionToken?: string }
    errorCode: "invalid_auth_session_token" | "unexpected_error" | "username_not_set" | "conflict"
  }
  cancel_username_update: {
    values: { authSessionToken: string; usernameUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_username_update_session_token"
      | "session_mismatch"
      | "conflict"
  }
  verify_username_update_user_password: {
    values: { authSessionToken: string; password: string; usernameUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
      authSessionToken: string
      newUsername: string | null
      usernameUpdateSessionToken: string
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
    result: { authSessionToken: string }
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
    result: { authSessionToken: string }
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
      rememberMe?: boolean
    }
    result: { authSessionToken: string }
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
    values: { authSessionToken: string }
    result: { webauthnCredentialIds: string[] }
    errorCode: "invalid_auth_session_token" | "unexpected_error"
  }
  cancel_identity_verification: {
    values: { authSessionToken: string; identityVerificationSessionToken: string }
    result: { cancelledAction: VerifyingAction }
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
      | "conflict"
  }
  verify_identity_verification_passkey_webauthn_signature: {
    values: {
      authSessionToken: string
      webauthnCredentialId: string
      webauthnAuthenticatorData: string
      webauthnClientDataJSON: string
      webauthnSignature: string
      identityVerificationSessionToken: string
    }
    result: { verifiedAction: VerifyingAction }
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string; identityVerificationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string; identityVerificationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
      | "email_code_not_issued"
      | "conflict"
  }
  verify_identity_verification_email_code: {
    values: {
      authSessionToken: string
      emailCode: string
      identityVerificationSessionToken: string
    }
    result: { verifiedAction: VerifyingAction }
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string; identityVerificationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string; identityVerificationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
      | "phone_code_not_issued"
      | "conflict"
  }
  verify_identity_verification_phone_code: {
    values: {
      authSessionToken: string
      phoneCode: string
      identityVerificationSessionToken: string
    }
    result: { verifiedAction: VerifyingAction }
    errorCode:
      | "invalid_auth_session_token"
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
      authSessionToken: string
      identityVerificationSessionToken: string
      provider: string
      redirectURL?: string
      errorURL?: string
    }
    result: { authorizationURL: string }
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string }
    result: { emailAddressUpdateSessionToken: string; identityVerificationSessionToken?: string }
    errorCode: "invalid_auth_session_token" | "unexpected_error" | "conflict"
  }
  cancel_email_address_update: {
    values: { authSessionToken: string; emailAddressUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_email_address_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  verify_email_address_update_user_password: {
    values: { authSessionToken: string; password: string; emailAddressUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
      authSessionToken: string
      newEmailAddress: string | null
      emailAddressUpdateSessionToken: string
    }
    // Empty after a removal, which ends the update.
    result: { emailAddressUpdateSessionToken?: string }
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string; emailAddressUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
      authSessionToken: string
      verificationCode: string
      emailAddressUpdateSessionToken: string
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string }
    result: { phoneNumberUpdateSessionToken: string; identityVerificationSessionToken?: string }
    errorCode: "invalid_auth_session_token" | "unexpected_error" | "conflict"
  }
  cancel_phone_number_update: {
    values: { authSessionToken: string; phoneNumberUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_phone_number_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  verify_phone_number_update_user_password: {
    values: { authSessionToken: string; password: string; phoneNumberUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
      authSessionToken: string
      newPhoneNumber: string | null
      phoneNumberUpdateSessionToken: string
    }
    result: { phoneNumberUpdateSessionToken?: string }
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string; phoneNumberUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
      authSessionToken: string
      verificationCode: string
      phoneNumberUpdateSessionToken: string
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string }
    result: { passkeyRegistrationSessionToken: string; identityVerificationSessionToken: string }
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "passkey_limit_reached"
      | "conflict"
  }
  cancel_passkey_registration: {
    values: { authSessionToken: string; passkeyRegistrationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_passkey_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  set_passkey_registration_passkey_webauthn_credential: {
    values: {
      authSessionToken: string
      passkeyRegistrationSessionToken: string
      webauthnAuthenticatorData: string
      webauthnClientDataJSON: string
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
      authSessionToken: string
      passkeyRegistrationSessionToken: string
      passkeyName: string
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string; passkeyId: string }
    result: { passkeyDeletionSessionToken: string; identityVerificationSessionToken: string }
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "passkey_not_found"
      | "last_signin_method"
      | "conflict"
  }
  cancel_passkey_deletion: {
    values: { authSessionToken: string; passkeyDeletionSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_passkey_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  confirm_passkey_deletion: {
    values: { authSessionToken: string; passkeyDeletionSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_passkey_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "last_signin_method"
      | "conflict"
  }
  rename_passkey: {
    values: { authSessionToken: string; passkeyId: string; passkeyName: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_passkey_name"
      | "passkey_not_found"
  }
  start_passkey_only_update: {
    values: { authSessionToken: string; passkeyOnly: boolean }
    result: { passkeyOnlyUpdateSessionToken: string; identityVerificationSessionToken: string }
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "passkey_not_found"
      | "recovery_codes_not_set"
      | "conflict"
  }
  cancel_passkey_only_update: {
    values: { authSessionToken: string; passkeyOnlyUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_passkey_only_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  confirm_passkey_only_update: {
    values: { authSessionToken: string; passkeyOnlyUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_passkey_only_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "passkey_not_found"
      | "recovery_codes_not_set"
      | "conflict"
  }
  start_recovery_code_generation: {
    values: { authSessionToken: string }
    result: { recoveryCodeGenerationSessionToken: string; identityVerificationSessionToken: string }
    errorCode: "invalid_auth_session_token" | "unexpected_error" | "conflict" | "two_factor_not_set"
  }
  cancel_recovery_code_generation: {
    values: { authSessionToken: string; recoveryCodeGenerationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_recovery_code_generation_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  confirm_recovery_code_generation: {
    values: { authSessionToken: string; recoveryCodeGenerationSessionToken: string }
    result: { recoveryCodes: string[] }
    errorCode:
      | "invalid_auth_session_token"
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
    result: { authSessionToken: string; recoveryCodes: string[] }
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
  start_auth_session_deletion: {
    values: { authSessionToken: string } & (
      | { authSessionId: string; allOtherDevices?: undefined }
      | { allOtherDevices: true; authSessionId?: undefined }
    )
    result: { authSessionDeletionSessionToken: string; identityVerificationSessionToken?: string }
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "auth_session_not_found"
      | "conflict"
  }
  cancel_auth_session_deletion: {
    values: {
      authSessionToken: string
      authSessionDeletionSessionToken: string
      authSessionDeletionSessionId: string
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_auth_session_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  verify_auth_session_deletion_user_password: {
    values: { authSessionToken: string; authSessionDeletionSessionToken: string; password: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_auth_session_deletion_session_token"
      | "session_mismatch"
      | "user_identity_already_verified"
      | "passkey_required"
      | "two_factor_required"
      | "conflict"
      | "rate_limited"
      | "incorrect_password"
  }
  confirm_auth_session_deletion: {
    values: {
      authSessionToken: string
      authSessionDeletionSessionToken: string
      authSessionDeletionSessionId: string
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_auth_session_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  cancel_application_action: {
    values: {
      authSessionToken: string
      applicationActionSessionToken: string
      operationId: string
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_application_action_session_token"
      | "session_mismatch"
      | "conflict"
  }
  verify_application_action_user_password: {
    values: {
      authSessionToken: string
      applicationActionSessionToken: string
      operationId: string
      password: string
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string }
    result: { accountDeletionSessionToken: string; identityVerificationSessionToken?: string }
    errorCode: "invalid_auth_session_token" | "unexpected_error" | "conflict"
  }
  cancel_account_deletion: {
    values: { authSessionToken: string; accountDeletionSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_account_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  verify_account_deletion_user_password: {
    values: { authSessionToken: string; accountDeletionSessionToken: string; password: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string; accountDeletionSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_account_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  start_password_update: {
    values: { authSessionToken: string }
    result: { passwordUpdateSessionToken: string; identityVerificationSessionToken?: string }
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "passkey_required"
      | "password_not_set"
      | "conflict"
  }
  cancel_password_update: {
    values: { authSessionToken: string; passwordUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_password_update_session_token"
      | "session_mismatch"
      | "conflict"
  }
  verify_password_update_user_password: {
    values: { authSessionToken: string; passwordUpdateSessionToken: string; password: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
      authSessionToken: string
      passwordUpdateSessionToken: string
      newPassword: string | null
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_password_update_session_token"
      | "session_mismatch"
      | "user_identity_not_verified"
      | "password_not_set"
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
    result: { authSessionToken: string }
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
    values: { authSessionToken: string; provider: string; redirectURL?: string; errorURL?: string }
    result: { oauthAccountConnectionSessionToken: string; identityVerificationSessionToken: string }
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "oauth_provider_not_found"
      | "invalid_redirect_url"
      | "invalid_error_url"
      | "conflict"
  }
  cancel_oauth_account_connection: {
    values: { authSessionToken: string; oauthAccountConnectionSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_oauth_account_connection_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  issue_oauth_account_connection_authorization_url: {
    values: { authSessionToken: string; oauthAccountConnectionSessionToken: string }
    result: { authorizationURL: string }
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_oauth_account_connection_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "oauth_provider_not_found"
      | "conflict"
  }
  start_oauth_account_disconnection: {
    values: { authSessionToken: string; oauthAccountId: string }
    result: {
      oauthAccountDisconnectionSessionToken: string
      identityVerificationSessionToken: string
    }
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "oauth_account_not_found"
      | "last_signin_method"
      | "conflict"
  }
  cancel_oauth_account_disconnection: {
    values: { authSessionToken: string; oauthAccountDisconnectionSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_oauth_account_disconnection_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  confirm_oauth_account_disconnection: {
    values: { authSessionToken: string; oauthAccountDisconnectionSessionToken: string }
    result: {}
    errorCode:
      | "last_signin_method"
      | "invalid_auth_session_token"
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
    result: { verifiedAction: TwoFactorVerifyingAction; authSessionToken?: string }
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
    result: { verifiedAction: TwoFactorVerifyingAction; authSessionToken?: string }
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
    result: { verifiedAction: TwoFactorVerifyingAction; authSessionToken?: string }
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
    result: { verifiedAction: TwoFactorVerifyingAction; authSessionToken?: string }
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
    values: { authSessionToken: string; identityVerificationSessionToken: string; password: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string; identityVerificationSessionToken: string; totp: string }
    result: { verifiedAction: VerifyingAction }
    errorCode:
      | "invalid_auth_session_token"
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
      authSessionToken: string
      identityVerificationSessionToken: string
      recoveryCode: string
    }
    result: { verifiedAction: VerifyingAction }
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string }
    result: { twoFactorRegistrationSessionToken: string; identityVerificationSessionToken: string }
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "passkey_required"
      | "password_not_set"
      | "conflict"
  }
  cancel_two_factor_registration: {
    values: { authSessionToken: string; twoFactorRegistrationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_two_factor_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  issue_two_factor_registration_totp_key: {
    values: { authSessionToken: string; twoFactorRegistrationSessionToken: string }
    result: { totpKey: string; totpKeyURI: string }
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_two_factor_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  issue_two_factor_registration_email_code: {
    values: { authSessionToken: string; twoFactorRegistrationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_two_factor_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "email_address_not_set"
      | "rate_limited"
      | "conflict"
  }
  issue_two_factor_registration_phone_code: {
    values: { authSessionToken: string; twoFactorRegistrationSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_two_factor_registration_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "phone_number_not_set"
      | "rate_limited"
      | "conflict"
  }
  verify_two_factor_registration_totp: {
    values: { authSessionToken: string; twoFactorRegistrationSessionToken: string; totp: string }
    // Only when the user had no recovery codes left.
    result: { recoveryCodes?: string[] }
    errorCode:
      | "invalid_auth_session_token"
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
      authSessionToken: string
      twoFactorRegistrationSessionToken: string
      emailCode: string
    }
    result: { recoveryCodes?: string[] }
    errorCode:
      | "invalid_auth_session_token"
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
      authSessionToken: string
      twoFactorRegistrationSessionToken: string
      phoneCode: string
    }
    result: { recoveryCodes?: string[] }
    errorCode:
      | "invalid_auth_session_token"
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
    values: { authSessionToken: string; twoFactorMethod: TwoFactorMethod }
    result: { twoFactorDeletionSessionToken: string; identityVerificationSessionToken: string }
    errorCode: "invalid_auth_session_token" | "unexpected_error" | "two_factor_not_set" | "conflict"
  }
  cancel_two_factor_deletion: {
    values: {
      authSessionToken: string
      twoFactorDeletionSessionToken: string
      twoFactorDeletionSessionId: string
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_two_factor_deletion_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "conflict"
  }
  confirm_two_factor_deletion: {
    values: {
      authSessionToken: string
      twoFactorDeletionSessionToken: string
      twoFactorDeletionSessionId: string
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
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
  | "invalid_auth_session_token"
  | "session_mismatch"
  | "oauth_account_already_used"
  | "oauth_account_not_connected"
  | "passkey_required"
  | "two_factor_required"
  | "account_limit_reached"

export type ActionName = keyof Actions
export type ActionValues<A extends ActionName> = Actions[A]["values"]
export type ActionResultValues<A extends ActionName> = Actions[A]["result"]
export type ActionErrorCode<A extends ActionName = ActionName> = Actions[A]["errorCode"]

type KeyOfUnion<T> = T extends unknown ? keyof T : never
export type SessionTokenKey = Extract<
  KeyOfUnion<ActionValues<ActionName> | ActionResultValues<ActionName>>,
  `${string}SessionToken`
>

type OmitSessionTokens<T> = T extends unknown ? Omit<T, SessionTokenKey> : never

// {} would accept numbers, strings and objects with any property.
type EmptyInput<T> = T extends unknown
  ? [keyof T] extends [never]
    ? Record<string, never>
    : T
  : never

export type ActionInputKey<A extends ActionName> = Exclude<
  KeyOfUnion<ActionValues<A>>,
  SessionTokenKey
>
export type ActionInput<A extends ActionName> = EmptyInput<OmitSessionTokens<ActionValues<A>>>
export type ActionOutput<A extends ActionName> = OmitSessionTokens<ActionResultValues<A>>

export const sessionTokenCookieNames: Record<SessionTokenKey, string> = {
  authSessionToken: "auth_session_token",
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
  authSessionDeletionSessionToken: "auth_session_deletion_session_token",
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

export const verifyingActionSessionTokenKeys: Record<VerifyingAction, SessionTokenKey> = {
  email_address_update: "emailAddressUpdateSessionToken",
  phone_number_update: "phoneNumberUpdateSessionToken",
  passkey_registration: "passkeyRegistrationSessionToken",
  passkey_deletion: "passkeyDeletionSessionToken",
  auth_session_deletion: "authSessionDeletionSessionToken",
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

const actionAuthMethodsByName = {
  start_signup: ["password", "passkey", "signinCode"],
  cancel_signup: ["password", "passkey", "signinCode"],
  send_signup_email_address_verification_code: ["password", "passkey", "signinCode"],
  send_signup_phone_number_verification_code: ["password", "passkey", "signinCode"],
  verify_signup_email_address_verification_code: ["password", "passkey", "signinCode"],
  verify_signup_phone_number_verification_code: ["password", "passkey", "signinCode"],
  set_signup_password: ["password"],
  complete_signup_without_passkey_registration: ["signinCode"],
  set_signup_passkey_webauthn_credential: ["passkey"],
  set_signup_passkey_name: ["passkey"],
  sign_in: ["password"],
  sign_out: null,
  sign_out_all_devices: null,
  switch_account: null,
  sign_out_all_accounts: null,
  check_username_availability: null,
  set_username: null,
  start_username_update: null,
  cancel_username_update: null,
  verify_username_update_user_password: ["password"],
  set_username_update_new_username: null,
  start_email_code_signin: ["signinCode"],
  start_phone_code_signin: ["signinCode"],
  cancel_email_code_signin: ["signinCode"],
  cancel_phone_code_signin: ["signinCode"],
  verify_email_code_signin_email_code: ["signinCode"],
  verify_phone_code_signin_phone_code: ["signinCode"],
  start_passkey_signin: ["passkey"],
  cancel_passkey_signin: ["passkey"],
  verify_passkey_signin_webauthn_signature: ["passkey"],
  get_webauthn_credential_ids: ["passkey"],
  cancel_identity_verification: null,
  verify_identity_verification_passkey_webauthn_signature: ["passkey"],
  issue_identity_verification_email_code: null,
  issue_identity_verification_phone_code: null,
  revoke_identity_verification_email_code: null,
  revoke_identity_verification_phone_code: null,
  verify_identity_verification_email_code: null,
  verify_identity_verification_phone_code: null,
  issue_identity_verification_oauth_authorization_url: ["oauth"],
  start_email_address_update: null,
  start_phone_number_update: null,
  cancel_email_address_update: null,
  cancel_phone_number_update: null,
  verify_email_address_update_user_password: ["password"],
  verify_phone_number_update_user_password: ["password"],
  set_email_address_update_new_email_address: null,
  set_phone_number_update_new_phone_number: null,
  send_email_address_update_new_email_address_verification_code: null,
  send_phone_number_update_new_phone_number_verification_code: null,
  verify_email_address_update_new_email_address_verification_code: null,
  verify_phone_number_update_new_phone_number_verification_code: null,
  start_passkey_registration: ["passkey"],
  cancel_passkey_registration: ["passkey"],
  set_passkey_registration_passkey_webauthn_credential: ["passkey"],
  set_passkey_registration_passkey_name: ["passkey"],
  start_passkey_deletion: ["passkey"],
  cancel_passkey_deletion: ["passkey"],
  confirm_passkey_deletion: ["passkey"],
  rename_passkey: ["passkey"],
  start_passkey_only_update: ["passkey"],
  cancel_passkey_only_update: ["passkey"],
  confirm_passkey_only_update: ["passkey"],
  start_recovery_code_generation: null,
  cancel_recovery_code_generation: null,
  confirm_recovery_code_generation: null,
  start_account_recovery: ["passkey"],
  cancel_account_recovery: ["passkey"],
  set_account_recovery_passkey_webauthn_credential: ["passkey"],
  verify_account_recovery_passkey_webauthn_signature: ["passkey"],
  set_account_recovery_passkey_name: ["passkey"],
  start_auth_session_deletion: null,
  cancel_auth_session_deletion: null,
  verify_auth_session_deletion_user_password: ["password"],
  confirm_auth_session_deletion: null,
  cancel_application_action: null,
  verify_application_action_user_password: ["password"],
  start_account_deletion: null,
  cancel_account_deletion: null,
  verify_account_deletion_user_password: ["password"],
  confirm_account_deletion: null,
  start_password_update: ["password"],
  cancel_password_update: ["password"],
  verify_password_update_user_password: ["password"],
  set_password_update_new_password: ["password"],
  start_password_reset: ["password"],
  cancel_password_reset: ["password"],
  verify_password_reset_email_code: ["password"],
  verify_password_reset_phone_code: ["password"],
  set_password_reset_new_password: ["password"],
  start_oauth_signin: ["oauth"],
  cancel_oauth_signin: ["oauth"],
  start_oauth_account_connection: ["oauth"],
  cancel_oauth_account_connection: ["oauth"],
  issue_oauth_account_connection_authorization_url: ["oauth"],
  start_oauth_account_disconnection: ["oauth"],
  cancel_oauth_account_disconnection: ["oauth"],
  confirm_oauth_account_disconnection: ["oauth"],
  cancel_two_factor_verification: ["password"],
  issue_two_factor_verification_email_code: ["password"],
  issue_two_factor_verification_phone_code: ["password"],
  verify_two_factor_verification_email_code: ["password"],
  verify_two_factor_verification_phone_code: ["password"],
  verify_two_factor_verification_totp: ["password"],
  verify_two_factor_verification_recovery_code: ["password"],
  verify_identity_verification_user_password: null,
  verify_identity_verification_totp: null,
  verify_identity_verification_recovery_code: null,
  start_two_factor_registration: null,
  cancel_two_factor_registration: null,
  issue_two_factor_registration_totp_key: null,
  issue_two_factor_registration_email_code: null,
  issue_two_factor_registration_phone_code: null,
  verify_two_factor_registration_totp: null,
  verify_two_factor_registration_email_code: null,
  verify_two_factor_registration_phone_code: null,
  start_two_factor_deletion: null,
  cancel_two_factor_deletion: null,
  confirm_two_factor_deletion: null
} as const

export const actionAuthMethods: Record<ActionName, readonly AuthMethod[] | null> =
  actionAuthMethodsByName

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

// An action needs one of these to be on.
const actionOptionsByName = {
  start_signup: ["signupEmailAddress", "signupPhoneNumber"],
  cancel_signup: ["emailAddress", "phoneNumber"],
  send_signup_email_address_verification_code: ["emailAddress"],
  send_signup_phone_number_verification_code: ["phoneNumber"],
  verify_signup_email_address_verification_code: ["emailAddress"],
  verify_signup_phone_number_verification_code: ["phoneNumber"],
  set_signup_password: ["emailAddress", "phoneNumber"],
  complete_signup_without_passkey_registration: ["signinEmailCode", "signinPhoneCode"],
  set_signup_passkey_webauthn_credential: ["emailAddress", "phoneNumber"],
  set_signup_passkey_name: ["emailAddress", "phoneNumber"],
  sign_in: ["emailAddress", "phoneNumber"],
  switch_account: ["accountSwitching"],
  sign_out_all_accounts: ["accountSwitching"],
  check_username_availability: ["username"],
  set_username: ["username"],
  start_username_update: ["username"],
  cancel_username_update: ["username"],
  verify_username_update_user_password: ["username"],
  set_username_update_new_username: ["username"],
  start_email_code_signin: ["signinEmailCode"],
  start_phone_code_signin: ["signinPhoneCode"],
  cancel_email_code_signin: ["signinEmailCode"],
  cancel_phone_code_signin: ["signinPhoneCode"],
  verify_email_code_signin_email_code: ["signinEmailCode"],
  verify_phone_code_signin_phone_code: ["signinPhoneCode"],
  cancel_identity_verification: ["identityVerification"],
  issue_identity_verification_email_code: ["identityVerificationEmailCode"],
  issue_identity_verification_phone_code: ["identityVerificationPhoneCode"],
  revoke_identity_verification_email_code: ["identityVerificationEmailCode"],
  revoke_identity_verification_phone_code: ["identityVerificationPhoneCode"],
  verify_identity_verification_email_code: ["identityVerificationEmailCode"],
  verify_identity_verification_phone_code: ["identityVerificationPhoneCode"],
  start_email_address_update: ["emailAddress"],
  start_phone_number_update: ["phoneNumber"],
  cancel_email_address_update: ["emailAddress"],
  cancel_phone_number_update: ["phoneNumber"],
  verify_email_address_update_user_password: ["emailAddress"],
  verify_phone_number_update_user_password: ["phoneNumber"],
  set_email_address_update_new_email_address: ["emailAddress"],
  set_phone_number_update_new_phone_number: ["phoneNumber"],
  send_email_address_update_new_email_address_verification_code: ["emailAddress"],
  send_phone_number_update_new_phone_number_verification_code: ["phoneNumber"],
  verify_email_address_update_new_email_address_verification_code: ["emailAddress"],
  verify_phone_number_update_new_phone_number_verification_code: ["phoneNumber"],
  start_passkey_only_update: ["passkeyOnly"],
  cancel_passkey_only_update: ["passkeyOnly"],
  confirm_passkey_only_update: ["passkeyOnly"],
  start_recovery_code_generation: ["recoveryCodes"],
  cancel_recovery_code_generation: ["recoveryCodes"],
  confirm_recovery_code_generation: ["recoveryCodes"],
  start_account_recovery: ["passkeyOnly"],
  cancel_account_recovery: ["passkeyOnly"],
  set_account_recovery_passkey_webauthn_credential: ["passkeyOnly"],
  verify_account_recovery_passkey_webauthn_signature: ["passkeyOnly"],
  set_account_recovery_passkey_name: ["passkeyOnly"],
  cancel_application_action: ["applicationActions"],
  verify_application_action_user_password: ["applicationActions"],
  start_password_reset: ["passwordResetEmailCode", "passwordResetPhoneCode"],
  cancel_password_reset: ["passwordResetEmailCode", "passwordResetPhoneCode"],
  verify_password_reset_email_code: ["passwordResetEmailCode"],
  verify_password_reset_phone_code: ["passwordResetPhoneCode"],
  set_password_reset_new_password: ["passwordResetEmailCode", "passwordResetPhoneCode"],
  cancel_two_factor_verification: ["twoFactor"],
  issue_two_factor_verification_email_code: ["twoFactorEmailCode"],
  issue_two_factor_verification_phone_code: ["twoFactorPhoneCode"],
  verify_two_factor_verification_email_code: ["twoFactorEmailCode"],
  verify_two_factor_verification_phone_code: ["twoFactorPhoneCode"],
  verify_two_factor_verification_totp: ["twoFactorTOTP"],
  verify_two_factor_verification_recovery_code: ["twoFactor"],
  verify_identity_verification_user_password: ["twoFactor"],
  verify_identity_verification_totp: ["twoFactorTOTP"],
  verify_identity_verification_recovery_code: ["twoFactor"],
  start_two_factor_registration: ["twoFactorRegistration"],
  cancel_two_factor_registration: ["twoFactorRegistration"],
  issue_two_factor_registration_totp_key: ["twoFactorRegistrationTOTP"],
  issue_two_factor_registration_email_code: ["twoFactorRegistrationEmailCode"],
  issue_two_factor_registration_phone_code: ["twoFactorRegistrationPhoneCode"],
  verify_two_factor_registration_totp: ["twoFactorRegistrationTOTP"],
  verify_two_factor_registration_email_code: ["twoFactorRegistrationEmailCode"],
  verify_two_factor_registration_phone_code: ["twoFactorRegistrationPhoneCode"],
  start_two_factor_deletion: ["twoFactor"],
  cancel_two_factor_deletion: ["twoFactor"],
  confirm_two_factor_deletion: ["twoFactor"]
} as const

export const actionOptions: Partial<Record<ActionName, readonly ActionOption[]>> =
  actionOptionsByName

export const sessionsEndedBySuccess: Record<ActionName, readonly SessionTokenKey[]> = {
  start_signup: [],
  cancel_signup: ["signupSessionToken"],
  send_signup_email_address_verification_code: [],
  send_signup_phone_number_verification_code: [],
  verify_signup_email_address_verification_code: [],
  verify_signup_phone_number_verification_code: [],
  set_signup_password: ["signupSessionToken"],
  complete_signup_without_passkey_registration: ["signupSessionToken"],
  set_signup_passkey_webauthn_credential: [],
  set_signup_passkey_name: ["signupSessionToken"],
  sign_in: [],
  sign_out: ["authSessionToken"],
  sign_out_all_devices: ["authSessionToken"],
  switch_account: [],
  sign_out_all_accounts: [],
  check_username_availability: [],
  set_username: [],
  start_username_update: [],
  cancel_username_update: ["usernameUpdateSessionToken"],
  verify_username_update_user_password: ["identityVerificationSessionToken"],
  set_username_update_new_username: ["usernameUpdateSessionToken"],
  start_email_code_signin: [],
  start_phone_code_signin: [],
  cancel_email_code_signin: ["emailCodeSigninSessionToken"],
  cancel_phone_code_signin: ["phoneCodeSigninSessionToken"],
  verify_email_code_signin_email_code: ["emailCodeSigninSessionToken"],
  verify_phone_code_signin_phone_code: ["phoneCodeSigninSessionToken"],
  start_passkey_signin: [],
  cancel_passkey_signin: [],
  verify_passkey_signin_webauthn_signature: [],
  get_webauthn_credential_ids: [],
  cancel_identity_verification: ["identityVerificationSessionToken"],
  verify_identity_verification_passkey_webauthn_signature: ["identityVerificationSessionToken"],
  issue_identity_verification_email_code: [],
  issue_identity_verification_phone_code: [],
  revoke_identity_verification_email_code: [],
  revoke_identity_verification_phone_code: [],
  verify_identity_verification_email_code: ["identityVerificationSessionToken"],
  verify_identity_verification_phone_code: ["identityVerificationSessionToken"],
  issue_identity_verification_oauth_authorization_url: [],
  start_email_address_update: [],
  start_phone_number_update: [],
  cancel_email_address_update: ["emailAddressUpdateSessionToken"],
  cancel_phone_number_update: ["phoneNumberUpdateSessionToken"],
  verify_email_address_update_user_password: ["identityVerificationSessionToken"],
  verify_phone_number_update_user_password: ["identityVerificationSessionToken"],
  set_email_address_update_new_email_address: [],
  set_phone_number_update_new_phone_number: [],
  send_email_address_update_new_email_address_verification_code: [],
  send_phone_number_update_new_phone_number_verification_code: [],
  verify_email_address_update_new_email_address_verification_code: [
    "emailAddressUpdateSessionToken"
  ],
  verify_phone_number_update_new_phone_number_verification_code: ["phoneNumberUpdateSessionToken"],
  start_passkey_registration: [],
  cancel_passkey_registration: ["passkeyRegistrationSessionToken"],
  set_passkey_registration_passkey_webauthn_credential: [],
  set_passkey_registration_passkey_name: ["passkeyRegistrationSessionToken"],
  start_passkey_deletion: [],
  cancel_passkey_deletion: ["passkeyDeletionSessionToken"],
  confirm_passkey_deletion: ["passkeyDeletionSessionToken"],
  rename_passkey: [],
  start_passkey_only_update: [],
  cancel_passkey_only_update: ["passkeyOnlyUpdateSessionToken"],
  confirm_passkey_only_update: ["passkeyOnlyUpdateSessionToken"],
  start_recovery_code_generation: [],
  cancel_recovery_code_generation: ["recoveryCodeGenerationSessionToken"],
  confirm_recovery_code_generation: ["recoveryCodeGenerationSessionToken"],
  start_account_recovery: [],
  cancel_account_recovery: ["accountRecoverySessionToken"],
  set_account_recovery_passkey_webauthn_credential: [],
  verify_account_recovery_passkey_webauthn_signature: [],
  set_account_recovery_passkey_name: ["accountRecoverySessionToken"],
  start_auth_session_deletion: [],
  cancel_auth_session_deletion: ["authSessionDeletionSessionToken"],
  verify_auth_session_deletion_user_password: ["identityVerificationSessionToken"],
  confirm_auth_session_deletion: ["authSessionDeletionSessionToken"],
  cancel_application_action: ["applicationActionSessionToken"],
  verify_application_action_user_password: ["identityVerificationSessionToken"],
  start_account_deletion: [],
  cancel_account_deletion: ["accountDeletionSessionToken"],
  verify_account_deletion_user_password: ["identityVerificationSessionToken"],
  confirm_account_deletion: ["authSessionToken", "accountDeletionSessionToken"],
  start_password_update: [],
  cancel_password_update: ["passwordUpdateSessionToken"],
  verify_password_update_user_password: ["identityVerificationSessionToken"],
  set_password_update_new_password: ["passwordUpdateSessionToken"],
  start_password_reset: [],
  cancel_password_reset: ["passwordResetSessionToken"],
  verify_password_reset_email_code: [],
  verify_password_reset_phone_code: [],
  set_password_reset_new_password: ["passwordResetSessionToken"],
  start_oauth_signin: [],
  cancel_oauth_signin: ["oauthSigninSessionToken"],
  start_oauth_account_connection: [],
  cancel_oauth_account_connection: ["oauthAccountConnectionSessionToken"],
  issue_oauth_account_connection_authorization_url: [],
  start_oauth_account_disconnection: [],
  cancel_oauth_account_disconnection: ["oauthAccountDisconnectionSessionToken"],
  confirm_oauth_account_disconnection: ["oauthAccountDisconnectionSessionToken"],
  cancel_two_factor_verification: ["twoFactorVerificationSessionToken"],
  issue_two_factor_verification_email_code: [],
  issue_two_factor_verification_phone_code: [],
  verify_two_factor_verification_email_code: ["twoFactorVerificationSessionToken"],
  verify_two_factor_verification_phone_code: ["twoFactorVerificationSessionToken"],
  verify_two_factor_verification_totp: ["twoFactorVerificationSessionToken"],
  verify_two_factor_verification_recovery_code: ["twoFactorVerificationSessionToken"],
  verify_identity_verification_user_password: [],
  verify_identity_verification_totp: ["identityVerificationSessionToken"],
  verify_identity_verification_recovery_code: ["identityVerificationSessionToken"],
  start_two_factor_registration: [],
  cancel_two_factor_registration: ["twoFactorRegistrationSessionToken"],
  issue_two_factor_registration_totp_key: [],
  issue_two_factor_registration_email_code: [],
  issue_two_factor_registration_phone_code: [],
  verify_two_factor_registration_totp: ["twoFactorRegistrationSessionToken"],
  verify_two_factor_registration_email_code: ["twoFactorRegistrationSessionToken"],
  verify_two_factor_registration_phone_code: ["twoFactorRegistrationSessionToken"],
  start_two_factor_deletion: [],
  cancel_two_factor_deletion: ["twoFactorDeletionSessionToken"],
  confirm_two_factor_deletion: ["twoFactorDeletionSessionToken"]
}

export const sessionsEndedByError: {
  [A in ActionName]?: { [E in ActionErrorCode<A>]?: readonly SessionTokenKey[] }
} = {
  complete_signup_without_passkey_registration: {
    email_address_already_used: ["signupSessionToken"],
    phone_number_already_used: ["signupSessionToken"]
  },
  set_signup_passkey_name: {
    email_address_already_used: ["signupSessionToken"],
    phone_number_already_used: ["signupSessionToken"]
  },
  set_passkey_registration_passkey_name: {
    passkey_limit_reached: ["passkeyRegistrationSessionToken"]
  },
  confirm_passkey_deletion: { last_signin_method: ["passkeyDeletionSessionToken"] },
  set_email_address_update_new_email_address: {
    last_signin_method: ["emailAddressUpdateSessionToken"],
    used_for_two_factor: ["emailAddressUpdateSessionToken"]
  },
  set_phone_number_update_new_phone_number: {
    last_signin_method: ["phoneNumberUpdateSessionToken"],
    used_for_two_factor: ["phoneNumberUpdateSessionToken"]
  },
  set_username_update_new_username: { last_signin_method: ["usernameUpdateSessionToken"] },
  set_password_update_new_password: { last_signin_method: ["passwordUpdateSessionToken"] },
  confirm_oauth_account_disconnection: {
    last_signin_method: ["oauthAccountDisconnectionSessionToken"]
  }
}

// Keep autocomplete in sync with the endpoint's two gates.
type Methods = typeof actionAuthMethodsByName
type Options = typeof actionOptionsByName
type Matches<List, Available> = List extends readonly string[]
  ? Extract<List[number], Available> extends never
    ? false
    : true
  : true

export type AvailableActions<Available extends AuthMethod | ActionOption> = {
  [A in ActionName]: Matches<Methods[A], Available> extends true
    ? A extends keyof Options
      ? Matches<Options[A], Available> extends true
        ? A
        : never
      : A
    : never
}[ActionName]
