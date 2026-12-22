export type VerifyingAction =
  | "email_address_update"
  | "phone_number_update"
  | "passkey_registration"
  | "passkey_deletion"
  | "auth_session_deletion"
  | "account_deletion"
  | "oauth_account_connection"
  | "oauth_account_disconnection"

export type UserIdentifier =
  | { emailAddress: string; phoneNumber?: undefined }
  | { phoneNumber: string; emailAddress?: undefined }

export type AccountIdentifier =
  | (UserIdentifier & { username?: undefined })
  | { username: string; emailAddress?: undefined; phoneNumber?: undefined }

export interface Actions {
  start_signup: {
    values: UserIdentifier
    result: { signupSessionToken: string }
    errorCode:
      | "invalid_email_address"
      | "invalid_phone_number"
      | "unexpected_error"
      | "signup_not_allowed"
      | "email_address_already_used"
      | "phone_number_already_used"
      | "rate_limited"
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
  }
  set_signup_passkey_webauthn_credential: {
    values: { signupSessionToken: string; webauthnAuthenticatorData: string }
    result: {}
    errorCode:
      | "invalid_signup_session_token"
      | "unexpected_error"
      | "email_address_not_verified"
      | "phone_number_not_verified"
      | "passkey_webauthn_credential_already_set"
      | "invalid_or_unsupported_public_key"
      | "invalid_webauthn_authenticator_data"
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
  }
  sign_in: {
    values: AccountIdentifier & { password: string }
    result: { authSessionToken: string }
    errorCode:
      | "invalid_email_address"
      | "invalid_phone_number"
      | "invalid_username"
      | "user_not_found"
      | "unexpected_error"
      | "rate_limited"
      | "incorrect_password"
  }
  sign_out: {
    values: { authSessionToken: string }
    result: {}
    errorCode: "invalid_auth_session_token" | "unexpected_error" | "conflict"
  }
  sign_out_all_devices: {
    values: { authSessionToken: string }
    result: {}
    errorCode: "invalid_auth_session_token" | "unexpected_error" | "conflict"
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
      | "username_already_used"
      | "conflict"
  }
  start_email_code_signin: {
    values: { emailAddress: string }
    result: { emailCodeSigninSessionToken: string }
    errorCode:
      | "invalid_email_address"
      | "user_not_found"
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
      | "conflict"
      | "rate_limited"
      | "incorrect_email_code"
  }
  start_phone_code_signin: {
    values: { phoneNumber: string }
    result: { phoneCodeSigninSessionToken: string }
    errorCode:
      | "invalid_phone_number"
      | "user_not_found"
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
      | "conflict"
      | "rate_limited"
      | "incorrect_phone_code"
  }
  start_passkey_signin: {
    values: {}
    result: { passkeySigninAttemptId: string; webauthnChallenge: string }
    errorCode: "unexpected_error"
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
    }
    result: { authSessionToken: string }
    errorCode:
      | "passkey_signin_attempt_not_found"
      | "unexpected_error"
      | "passkey_not_found"
      | "invalid_webauthn_authenticator_data"
      | "invalid_webauthn_client_data_json"
      | "invalid_webauthn_signature"
      | "conflict"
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
      | "phone_code_not_issued"
      | "rate_limited"
      | "incorrect_phone_code"
  }
  issue_identity_verification_oauth_authorization_url: {
    values: {
      authSessionToken: string
      identityVerificationSessionToken: string
      provider: string
      redirectURL: string
      errorURL: string
    }
    result: { authorizationURL: string }
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_identity_verification_session_token"
      | "session_mismatch"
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
      | "conflict"
      | "rate_limited"
      | "incorrect_password"
  }
  set_email_address_update_new_email_address: {
    values: {
      authSessionToken: string
      newEmailAddress: string
      emailAddressUpdateSessionToken: string
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_email_address_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "new_email_address_already_set"
      | "invalid_email_address"
      | "email_address_already_used"
      | "rate_limited"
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
      | "conflict"
      | "rate_limited"
      | "incorrect_password"
  }
  set_phone_number_update_new_phone_number: {
    values: {
      authSessionToken: string
      newPhoneNumber: string
      phoneNumberUpdateSessionToken: string
    }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_phone_number_update_session_token"
      | "session_mismatch"
      | "identity_not_verified"
      | "new_phone_number_already_set"
      | "invalid_phone_number"
      | "phone_number_already_used"
      | "rate_limited"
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
    result: { passwordUpdateSessionToken: string }
    errorCode: "invalid_auth_session_token" | "unexpected_error"
  }
  cancel_password_update: {
    values: { authSessionToken: string; passwordUpdateSessionToken: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_password_update_session_token"
      | "session_mismatch"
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
      | "rate_limited"
      | "incorrect_password"
  }
  set_password_update_new_password: {
    values: { authSessionToken: string; passwordUpdateSessionToken: string; newPassword: string }
    result: {}
    errorCode:
      | "invalid_auth_session_token"
      | "unexpected_error"
      | "invalid_password_update_session_token"
      | "session_mismatch"
      | "user_identity_not_verified"
      | "invalid_password"
      | "weak_password"
      | "rate_limited"
      | "conflict"
  }
  start_password_reset: {
    values: AccountIdentifier
    result: { passwordResetSessionToken: string }
    errorCode:
      | "invalid_email_address"
      | "invalid_phone_number"
      | "invalid_username"
      | "user_not_found"
      | "unexpected_error"
      | "rate_limited"
  }
  cancel_password_reset: {
    values: { passwordResetSessionToken: string }
    result: {}
    errorCode: "invalid_password_reset_session_token" | "unexpected_error"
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
  }
  set_password_reset_new_password: {
    values: { passwordResetSessionToken: string; newPassword: string }
    result: { authSessionToken: string }
    errorCode:
      | "invalid_password_reset_session_token"
      | "unexpected_error"
      | "verification_code_not_verified"
      | "conflict"
      | "invalid_password"
      | "weak_password"
      | "rate_limited"
  }
  start_oauth_signin: {
    values: { provider: string; redirectURL: string; errorURL: string }
    result: { oauthSigninSessionToken: string; authorizationURL: string }
    errorCode:
      | "oauth_provider_not_found"
      | "invalid_redirect_url"
      | "invalid_error_url"
      | "unexpected_error"
  }
  cancel_oauth_signin: {
    values: { oauthSigninSessionToken: string }
    result: {}
    errorCode: "invalid_oauth_signin_session_token" | "unexpected_error" | "conflict"
  }
  start_oauth_account_connection: {
    values: { authSessionToken: string; provider: string; redirectURL: string; errorURL: string }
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
}

// The callback has no JSON response, so it adds one of these to the errorURL as ?error=.
export type OAuthCallbackErrorCode =
  | "access_denied"
  | "invalid_state"
  | "unexpected_error"
  | "conflict"
  | "email_address_already_used"
  | "signup_not_allowed"
  | "invalid_auth_session_token"
  | "session_mismatch"
  | "oauth_account_already_used"
  | "oauth_account_not_connected"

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

export type ActionInput<A extends ActionName> = OmitSessionTokens<ActionValues<A>>
export type ActionOutput<A extends ActionName> = Omit<ActionResultValues<A>, SessionTokenKey>

export const sessionTokenCookieNames: Record<SessionTokenKey, string> = {
  authSessionToken: "auth_session_token",
  signupSessionToken: "signup_session_token",
  emailCodeSigninSessionToken: "email_code_signin_session_token",
  phoneCodeSigninSessionToken: "phone_code_signin_session_token",
  identityVerificationSessionToken: "identity_verification_session_token",
  emailAddressUpdateSessionToken: "email_address_update_session_token",
  phoneNumberUpdateSessionToken: "phone_number_update_session_token",
  passkeyRegistrationSessionToken: "passkey_registration_session_token",
  passkeyDeletionSessionToken: "passkey_deletion_session_token",
  authSessionDeletionSessionToken: "auth_session_deletion_session_token",
  accountDeletionSessionToken: "account_deletion_session_token",
  passwordUpdateSessionToken: "password_update_session_token",
  passwordResetSessionToken: "password_reset_session_token",
  oauthSigninSessionToken: "oauth_signin_session_token",
  oauthAccountConnectionSessionToken: "oauth_account_connection_session_token",
  oauthAccountDisconnectionSessionToken: "oauth_account_disconnection_session_token"
}

export const verifyingActionSessionTokenKeys: Record<VerifyingAction, SessionTokenKey> = {
  email_address_update: "emailAddressUpdateSessionToken",
  phone_number_update: "phoneNumberUpdateSessionToken",
  passkey_registration: "passkeyRegistrationSessionToken",
  passkey_deletion: "passkeyDeletionSessionToken",
  auth_session_deletion: "authSessionDeletionSessionToken",
  account_deletion: "accountDeletionSessionToken",
  oauth_account_connection: "oauthAccountConnectionSessionToken",
  oauth_account_disconnection: "oauthAccountDisconnectionSessionToken"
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
  check_username_availability: null,
  set_username: null,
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
  cancel_identity_verification: ["passkey", "signinCode", "oauth"],
  verify_identity_verification_passkey_webauthn_signature: ["passkey"],
  issue_identity_verification_email_code: ["passkey", "signinCode", "oauth"],
  issue_identity_verification_phone_code: ["passkey", "signinCode", "oauth"],
  revoke_identity_verification_email_code: ["passkey", "signinCode", "oauth"],
  revoke_identity_verification_phone_code: ["passkey", "signinCode", "oauth"],
  verify_identity_verification_email_code: ["passkey", "signinCode", "oauth"],
  verify_identity_verification_phone_code: ["passkey", "signinCode", "oauth"],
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
  start_auth_session_deletion: null,
  cancel_auth_session_deletion: null,
  verify_auth_session_deletion_user_password: ["password"],
  confirm_auth_session_deletion: null,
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
  confirm_oauth_account_disconnection: ["oauth"]
} as const

export const actionAuthMethods: Record<ActionName, readonly AuthMethod[] | null> =
  actionAuthMethodsByName

export type ActionOption =
  | "emailAddress"
  | "phoneNumber"
  | "username"
  | "signupEmailAddress"
  | "signupPhoneNumber"
  | "signinEmailCode"
  | "signinPhoneCode"
  | "passwordResetEmailCode"
  | "passwordResetPhoneCode"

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
  check_username_availability: ["username"],
  set_username: ["username"],
  start_email_code_signin: ["signinEmailCode"],
  start_phone_code_signin: ["signinPhoneCode"],
  cancel_email_code_signin: ["signinEmailCode"],
  cancel_phone_code_signin: ["signinPhoneCode"],
  verify_email_code_signin_email_code: ["signinEmailCode"],
  verify_phone_code_signin_phone_code: ["signinPhoneCode"],
  issue_identity_verification_email_code: ["emailAddress"],
  issue_identity_verification_phone_code: ["phoneNumber"],
  revoke_identity_verification_email_code: ["emailAddress"],
  revoke_identity_verification_phone_code: ["phoneNumber"],
  verify_identity_verification_email_code: ["emailAddress"],
  verify_identity_verification_phone_code: ["phoneNumber"],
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
  start_password_reset: ["passwordResetEmailCode", "passwordResetPhoneCode"],
  cancel_password_reset: ["passwordResetEmailCode", "passwordResetPhoneCode"],
  verify_password_reset_email_code: ["passwordResetEmailCode"],
  verify_password_reset_phone_code: ["passwordResetPhoneCode"],
  set_password_reset_new_password: ["passwordResetEmailCode", "passwordResetPhoneCode"]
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
  check_username_availability: [],
  set_username: [],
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
  start_auth_session_deletion: [],
  cancel_auth_session_deletion: ["authSessionDeletionSessionToken"],
  verify_auth_session_deletion_user_password: ["identityVerificationSessionToken"],
  confirm_auth_session_deletion: ["authSessionDeletionSessionToken"],
  start_account_deletion: [],
  cancel_account_deletion: ["accountDeletionSessionToken"],
  verify_account_deletion_user_password: ["identityVerificationSessionToken"],
  confirm_account_deletion: ["authSessionToken", "accountDeletionSessionToken"],
  start_password_update: [],
  cancel_password_update: ["passwordUpdateSessionToken"],
  verify_password_update_user_password: [],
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
  confirm_oauth_account_disconnection: ["oauthAccountDisconnectionSessionToken"]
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
