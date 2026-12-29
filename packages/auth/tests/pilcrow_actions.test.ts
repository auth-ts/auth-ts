import { expect, test } from "vitest"
import { actionRules, type AuthMethod } from "../src/action_definitions"

// The actions in his actions.go files.

const basicExampleActions = [
  "start_signup",
  "cancel_signup",
  "send_signup_email_address_verification_code",
  "verify_signup_email_address_verification_code",
  "set_signup_password",
  "sign_in",
  "sign_out",
  "sign_out_all_devices",
  "start_password_update",
  "cancel_password_update",
  "verify_password_update_user_password",
  "set_password_update_new_password",
  "start_email_address_update",
  "cancel_email_address_update",
  "verify_email_address_update_user_password",
  "set_email_address_update_new_email_address",
  "send_email_address_update_new_email_address_verification_code",
  "verify_email_address_update_new_email_address_verification_code",
  "start_account_deletion",
  "cancel_account_deletion",
  "verify_account_deletion_user_password",
  "confirm_account_deletion",
  "start_password_reset",
  "cancel_password_reset",
  "verify_password_reset_email_code",
  "set_password_reset_new_password"
]

const passwordlessExampleActions = [
  "start_signup",
  "cancel_signup",
  "send_signup_email_address_verification_code",
  "verify_signup_email_address_verification_code",
  "complete_signup_without_passkey_registration",
  "set_signup_passkey_webauthn_credential",
  "set_signup_passkey_name",
  "start_email_code_signin",
  "cancel_email_code_signin",
  "verify_email_code_signin_email_code",
  "start_passkey_signin",
  "cancel_passkey_signin",
  "verify_passkey_signin_webauthn_signature",
  "sign_out",
  "sign_out_all_devices",
  "get_webauthn_credential_ids",
  "cancel_identity_verification",
  "verify_identity_verification_passkey_webauthn_signature",
  "issue_identity_verification_email_code",
  "revoke_identity_verification_email_code",
  "verify_identity_verification_email_code",
  "start_email_address_update",
  "cancel_email_address_update",
  "set_email_address_update_new_email_address",
  "send_email_address_update_new_email_address_verification_code",
  "verify_email_address_update_new_email_address_verification_code",
  "start_passkey_registration",
  "cancel_passkey_registration",
  "set_passkey_registration_passkey_webauthn_credential",
  "set_passkey_registration_passkey_name",
  "start_passkey_deletion",
  "cancel_passkey_deletion",
  "confirm_passkey_deletion",
  "start_account_deletion",
  "cancel_account_deletion",
  "confirm_account_deletion"
]

// The actions that have another name here. PILCROW_DIFFERENCES.md says why.
const renamedActions = new Map([
  ["complete_signup_without_passkey_registration", "complete_code_signup"]
])

// OAuth is ours. The identity check actions it shares with his example aren't listed here.
const oauthActions = [
  "start_oauth_signin",
  "cancel_oauth_signin",
  "issue_identity_verification_oauth_authorization_url",
  "start_oauth_account_connection",
  "cancel_oauth_account_connection",
  "issue_oauth_account_connection_authorization_url",
  "start_oauth_account_disconnection",
  "cancel_oauth_account_disconnection",
  "confirm_oauth_account_disconnection"
]

// Phone numbers are ours too. Each action is a copy of one of his for email addresses.
const phoneNumberActions = [
  "send_signup_phone_number_verification_code",
  "verify_signup_phone_number_verification_code",
  "start_phone_code_signin",
  "cancel_phone_code_signin",
  "verify_phone_code_signin_phone_code",
  "issue_identity_verification_phone_code",
  "revoke_identity_verification_phone_code",
  "verify_identity_verification_phone_code",
  "start_phone_number_update",
  "cancel_phone_number_update",
  "verify_phone_number_update_user_password",
  "set_phone_number_update_new_phone_number",
  "send_phone_number_update_new_phone_number_verification_code",
  "verify_phone_number_update_new_phone_number_verification_code",
  "verify_password_reset_phone_code"
]

// So are usernames.
const usernameActions = ["check_username_availability", "set_username"]

// And ending the sessions of other devices, which copies his account deletion.
const sessionDeletionActions = [
  "start_session_deletion",
  "cancel_session_deletion",
  "verify_session_deletion_user_password",
  "confirm_session_deletion"
]

const credentialActions = [
  "rename_passkey",
  "start_username_update",
  "cancel_username_update",
  "verify_username_update_user_password",
  "set_username_update_new_username"
]

// His book recommends letting people require passkeys. The examples don't have it.
const passkeyOnlyActions = [
  "start_passkey_only_update",
  "cancel_passkey_only_update",
  "confirm_passkey_only_update",
  "start_recovery_code_generation",
  "cancel_recovery_code_generation",
  "confirm_recovery_code_generation",
  "start_account_recovery",
  "cancel_account_recovery",
  "set_account_recovery_passkey_webauthn_credential",
  "verify_account_recovery_passkey_webauthn_signature",
  "set_account_recovery_passkey_name"
]

// His book covers two-factor authentication. The examples don't have it.
const twoFactorActions = [
  "cancel_two_factor_verification",
  "issue_two_factor_verification_email_code",
  "issue_two_factor_verification_phone_code",
  "verify_two_factor_verification_email_code",
  "verify_two_factor_verification_phone_code",
  "verify_two_factor_verification_totp",
  "verify_two_factor_verification_recovery_code",
  "verify_identity_verification_user_password",
  "verify_identity_verification_totp",
  "verify_identity_verification_recovery_code",
  "start_two_factor_registration",
  "cancel_two_factor_registration",
  "issue_two_factor_registration_totp_key",
  "issue_two_factor_registration_email_code",
  "issue_two_factor_registration_phone_code",
  "verify_two_factor_registration_totp",
  "verify_two_factor_registration_email_code",
  "verify_two_factor_registration_phone_code",
  "start_two_factor_deletion",
  "cancel_two_factor_deletion",
  "confirm_two_factor_deletion"
]

// And confirming the operations of the app itself.
const applicationActions = ["cancel_application_action", "verify_application_action_user_password"]

// And using several accounts in one browser.
const accountSwitchingActions = ["switch_account", "sign_out_all_accounts"]

const otherActions = [
  ...phoneNumberActions,
  ...usernameActions,
  ...sessionDeletionActions,
  ...credentialActions,
  ...passkeyOnlyActions,
  ...twoFactorActions,
  ...applicationActions,
  ...accountSwitchingActions
]

function getActions(methods: AuthMethod[]): string[] {
  // Passwords only have identity checks together with two-step verification.
  const hasIdentityChecks = methods.some((method) => method !== "password")

  return Object.entries(actionRules)
    .filter(([action]) => !otherActions.includes(action))
    .filter(([action]) => hasIdentityChecks || !action.includes("_identity_verification"))
    .filter(([, { methods: needed }]) => needed?.some((method) => methods.includes(method)) ?? true)
    .map(([action]) => action)
    .sort()
}

function translate(actions: string[]): string[] {
  return actions.map((action) => renamedActions.get(action) ?? action).sort()
}

test("password has the actions of his basic example", () => {
  expect(getActions(["password"])).toEqual(translate(basicExampleActions))
})

test("passkey and signinCode have the actions of his passwordless example", () => {
  expect(getActions(["passkey", "signinCode"])).toEqual(translate(passwordlessExampleActions))
})

test("there are no other actions", () => {
  const actions = new Set(translate([...basicExampleActions, ...passwordlessExampleActions]))
  expect(getActions(["password", "passkey", "signinCode"])).toEqual([...actions].sort())

  expect(getActions(["password", "passkey", "signinCode", "oauth"])).toEqual(
    [...actions, ...oauthActions].sort()
  )

  expect(Object.keys(actionRules).sort()).toEqual(
    [...actions, ...oauthActions, ...otherActions].sort()
  )
})
