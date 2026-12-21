export type VerifyingAction =
  | "email_address_update"
  | "passkey_registration"
  | "passkey_deletion"
  | "account_deletion"

export interface Actions {
  start_signup: {
    values: { emailAddress: string }
    result: { signupSessionToken: string }
    errorCode:
      | "invalid_email_address"
      | "unexpected_error"
      | "email_address_already_used"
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
      | "email_address_already_verified"
      | "rate_limited"
  }
  verify_signup_email_address_verification_code: {
    values: { signupSessionToken: string; verificationCode: string }
    result: {}
    errorCode:
      | "invalid_signup_session_token"
      | "unexpected_error"
      | "email_address_already_verified"
      | "rate_limited"
      | "incorrect_verification_code"
  }
  set_signup_password: {
    values: { signupSessionToken: string; password: string }
    result: { authSessionToken: string }
    errorCode:
      | "invalid_signup_session_token"
      | "unexpected_error"
      | "email_address_not_verified"
      | "passkey_webauthn_credential_set"
      | "invalid_password"
      | "weak_password"
      | "rate_limited"
      | "email_address_already_used"
      | "conflict"
  }
  complete_signup_without_passkey_registration: {
    values: { signupSessionToken: string }
    result: { authSessionToken: string }
    errorCode:
      | "invalid_signup_session_token"
      | "unexpected_error"
      | "email_address_not_verified"
      | "passkey_webauthn_credential_set"
      | "email_address_already_used"
  }
  set_signup_passkey_webauthn_credential: {
    values: { signupSessionToken: string; webauthnAuthenticatorData: string }
    result: {}
    errorCode:
      | "invalid_signup_session_token"
      | "unexpected_error"
      | "email_address_not_verified"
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
      | "email_address_not_verified"
      | "passkey_webauthn_credential_not_set"
      | "invalid_passkey_name"
      | "email_address_already_used"
      | "webauthn_credential_id_already_used"
      | "conflict"
  }
  sign_in: {
    values: { emailAddress: string; password: string }
    result: { authSessionToken: string }
    errorCode:
      | "invalid_email_address"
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
    errorCode: "invalid_auth_session_token" | "unexpected_error" | "passkey_not_found" | "conflict"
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
    values: { emailAddress: string }
    result: { passwordResetSessionToken: string }
    errorCode: "invalid_email_address" | "user_not_found" | "unexpected_error" | "rate_limited"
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
      | "conflict"
      | "rate_limited"
      | "incorrect_email_code"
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
}

export type ActionName = keyof Actions
export type ActionValues<A extends ActionName> = Actions[A]["values"]
export type ActionResultValues<A extends ActionName> = Actions[A]["result"]
export type ActionErrorCode<A extends ActionName = ActionName> = Actions[A]["errorCode"]

type KeyOfUnion<T> = T extends unknown ? keyof T : never
export type SessionTokenKey = Extract<
  KeyOfUnion<ActionValues<ActionName> | ActionResultValues<ActionName>>,
  `${string}SessionToken`
>

export type ActionInput<A extends ActionName> = Omit<ActionValues<A>, SessionTokenKey>
export type ActionOutput<A extends ActionName> = Omit<ActionResultValues<A>, SessionTokenKey>

export const sessionTokenCookieNames: Record<SessionTokenKey, string> = {
  authSessionToken: "auth_session_token",
  signupSessionToken: "signup_session_token",
  emailCodeSigninSessionToken: "email_code_signin_session_token",
  identityVerificationSessionToken: "identity_verification_session_token",
  emailAddressUpdateSessionToken: "email_address_update_session_token",
  passkeyRegistrationSessionToken: "passkey_registration_session_token",
  passkeyDeletionSessionToken: "passkey_deletion_session_token",
  accountDeletionSessionToken: "account_deletion_session_token",
  passwordUpdateSessionToken: "password_update_session_token",
  passwordResetSessionToken: "password_reset_session_token"
}

export const verifyingActionSessionTokenKeys: Record<VerifyingAction, SessionTokenKey> = {
  email_address_update: "emailAddressUpdateSessionToken",
  passkey_registration: "passkeyRegistrationSessionToken",
  passkey_deletion: "passkeyDeletionSessionToken",
  account_deletion: "accountDeletionSessionToken"
}

export type AuthMethod = "password" | "passkey" | "signinCode"

export const actionAuthMethods: Record<ActionName, readonly AuthMethod[] | null> = {
  start_signup: null,
  cancel_signup: null,
  send_signup_email_address_verification_code: null,
  verify_signup_email_address_verification_code: null,
  set_signup_password: ["password"],
  complete_signup_without_passkey_registration: ["signinCode"],
  set_signup_passkey_webauthn_credential: ["passkey"],
  set_signup_passkey_name: ["passkey"],
  sign_in: ["password"],
  sign_out: null,
  sign_out_all_devices: null,
  start_email_code_signin: ["signinCode"],
  cancel_email_code_signin: ["signinCode"],
  verify_email_code_signin_email_code: ["signinCode"],
  start_passkey_signin: ["passkey"],
  cancel_passkey_signin: ["passkey"],
  verify_passkey_signin_webauthn_signature: ["passkey"],
  get_webauthn_credential_ids: ["passkey"],
  cancel_identity_verification: ["passkey", "signinCode"],
  verify_identity_verification_passkey_webauthn_signature: ["passkey"],
  issue_identity_verification_email_code: ["passkey", "signinCode"],
  revoke_identity_verification_email_code: ["passkey", "signinCode"],
  verify_identity_verification_email_code: ["passkey", "signinCode"],
  start_email_address_update: null,
  cancel_email_address_update: null,
  verify_email_address_update_user_password: ["password"],
  set_email_address_update_new_email_address: null,
  send_email_address_update_new_email_address_verification_code: null,
  verify_email_address_update_new_email_address_verification_code: null,
  start_passkey_registration: ["passkey"],
  cancel_passkey_registration: ["passkey"],
  set_passkey_registration_passkey_webauthn_credential: ["passkey"],
  set_passkey_registration_passkey_name: ["passkey"],
  start_passkey_deletion: ["passkey"],
  cancel_passkey_deletion: ["passkey"],
  confirm_passkey_deletion: ["passkey"],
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
  set_password_reset_new_password: ["password"]
}

export const sessionsEndedBySuccess: Record<ActionName, readonly SessionTokenKey[]> = {
  start_signup: [],
  cancel_signup: ["signupSessionToken"],
  send_signup_email_address_verification_code: [],
  verify_signup_email_address_verification_code: [],
  set_signup_password: ["signupSessionToken"],
  complete_signup_without_passkey_registration: ["signupSessionToken"],
  set_signup_passkey_webauthn_credential: [],
  set_signup_passkey_name: ["signupSessionToken"],
  sign_in: [],
  sign_out: ["authSessionToken"],
  sign_out_all_devices: ["authSessionToken"],
  start_email_code_signin: [],
  cancel_email_code_signin: ["emailCodeSigninSessionToken"],
  verify_email_code_signin_email_code: ["emailCodeSigninSessionToken"],
  start_passkey_signin: [],
  cancel_passkey_signin: [],
  verify_passkey_signin_webauthn_signature: [],
  get_webauthn_credential_ids: [],
  cancel_identity_verification: ["identityVerificationSessionToken"],
  verify_identity_verification_passkey_webauthn_signature: ["identityVerificationSessionToken"],
  issue_identity_verification_email_code: [],
  revoke_identity_verification_email_code: [],
  verify_identity_verification_email_code: ["identityVerificationSessionToken"],
  start_email_address_update: [],
  cancel_email_address_update: ["emailAddressUpdateSessionToken"],
  verify_email_address_update_user_password: ["identityVerificationSessionToken"],
  set_email_address_update_new_email_address: [],
  send_email_address_update_new_email_address_verification_code: [],
  verify_email_address_update_new_email_address_verification_code: [
    "emailAddressUpdateSessionToken"
  ],
  start_passkey_registration: [],
  cancel_passkey_registration: ["passkeyRegistrationSessionToken"],
  set_passkey_registration_passkey_webauthn_credential: [],
  set_passkey_registration_passkey_name: ["passkeyRegistrationSessionToken"],
  start_passkey_deletion: [],
  cancel_passkey_deletion: ["passkeyDeletionSessionToken"],
  confirm_passkey_deletion: ["passkeyDeletionSessionToken"],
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
  set_password_reset_new_password: ["passwordResetSessionToken"]
}

export const sessionsEndedByError: {
  [A in ActionName]?: { [E in ActionErrorCode<A>]?: readonly SessionTokenKey[] }
} = {
  complete_signup_without_passkey_registration: {
    email_address_already_used: ["signupSessionToken"]
  },
  set_signup_passkey_name: { email_address_already_used: ["signupSessionToken"] },
  set_passkey_registration_passkey_name: {
    passkey_limit_reached: ["passkeyRegistrationSessionToken"]
  }
}
