import type { ActionOption, AuthMethod } from "./action_definitions"
import type { ArgumentsFor, ResultFor } from "./client_types"

export interface ActionHints<Available extends AuthMethod | ActionOption> {
  /** Check whether a username is available, ignoring case. This public check does not reserve the name. */
  check_username_availability(
    ...args: ArgumentsFor<"check_username_availability">
  ): ResultFor<"check_username_availability">

  /** Set the signed-in user's first username, or change its capitalization. To change it, call start_username_update. */
  set_username(...args: ArgumentsFor<"set_username">): ResultFor<"set_username">

  /** Start sign-up with one configured email address or phone number. Enter the verification code before choosing a credential. Pass rememberMe: false for cookies that usually end when the browser closes. */
  start_signup(...args: ArgumentsFor<"start_signup", Available>): ResultFor<"start_signup">

  /** End this sign-up. Start again with start_signup. */
  cancel_signup(...args: ArgumentsFor<"cancel_signup">): ResultFor<"cancel_signup">

  /** Send a new sign-up code by email. The last one stops working. Next, call verify_signup_email_address_verification_code. */
  send_signup_email_address_verification_code(
    ...args: ArgumentsFor<"send_signup_email_address_verification_code">
  ): ResultFor<"send_signup_email_address_verification_code">

  /** Verify the sign-up email address. Next, set a password, register a passkey or finish with code sign-in. */
  verify_signup_email_address_verification_code(
    ...args: ArgumentsFor<"verify_signup_email_address_verification_code">
  ): ResultFor<"verify_signup_email_address_verification_code">

  /** Send a new sign-up code by text. The last one stops working. Next, call verify_signup_phone_number_verification_code. */
  send_signup_phone_number_verification_code(
    ...args: ArgumentsFor<"send_signup_phone_number_verification_code">
  ): ResultFor<"send_signup_phone_number_verification_code">

  /** Verify the sign-up phone number. Next, set a password, register a passkey or finish with code sign-in. */
  verify_signup_phone_number_verification_code(
    ...args: ArgumentsFor<"verify_signup_phone_number_verification_code">
  ): ResultFor<"verify_signup_phone_number_verification_code">

  /** Create the account and sign in with a password after verifying the address or number. */
  set_signup_password(
    ...args: ArgumentsFor<"set_signup_password">
  ): ResultFor<"set_signup_password">

  /** Finish a verified sign-up and sign in. Requires code sign-in for this identifier. */
  complete_signup_without_passkey_registration(
    ...args: ArgumentsFor<"complete_signup_without_passkey_registration">
  ): ResultFor<"complete_signup_without_passkey_registration">

  /** Save the registration response (authenticator data and clientDataJSON for passkeyRegistrationChallenge) for this sign-up. Next, call set_signup_passkey_name. */
  set_signup_passkey_webauthn_credential(
    ...args: ArgumentsFor<"set_signup_passkey_webauthn_credential">
  ): ResultFor<"set_signup_passkey_webauthn_credential">

  /** Name the new passkey, create the user and sign in. */
  set_signup_passkey_name(
    ...args: ArgumentsFor<"set_signup_passkey_name">
  ): ResultFor<"set_signup_passkey_name">

  /** Sign in with a password and one identifier. Use a configured email address, phone number or username. Pass rememberMe: false for cookies that usually end when the browser closes. */
  sign_in(...args: ArgumentsFor<"sign_in", Available>): ResultFor<"sign_in">

  /** End the current session and its unfinished account changes. With account switching, pass authSessionId to sign out one account on this browser. With allowRememberDevice, pass forgetDevice to ask for the second step at the next sign-in. */
  sign_out(...args: ArgumentsFor<"sign_out", Available>): ResultFor<"sign_out">

  /** Make another account that is signed in on this browser the active one. Reload the page afterwards. */
  switch_account(...args: ArgumentsFor<"switch_account">): ResultFor<"switch_account">

  /** Sign out of every account on this browser. The accounts stay signed in on other devices. */
  sign_out_all_accounts(
    ...args: ArgumentsFor<"sign_out_all_accounts">
  ): ResultFor<"sign_out_all_accounts">

  /** End all sessions for the signed-in user, including this one. */
  sign_out_all_devices(
    ...args: ArgumentsFor<"sign_out_all_devices">
  ): ResultFor<"sign_out_all_devices">

  /** Send a sign-in code by email. It lasts one hour. Next, call verify_email_code_signin_email_code. Pass rememberMe: false for cookies that usually end when the browser closes. */
  start_email_code_signin(
    ...args: ArgumentsFor<"start_email_code_signin">
  ): ResultFor<"start_email_code_signin">

  /** End the current email sign-in attempt. Start again with start_email_code_signin. */
  cancel_email_code_signin(
    ...args: ArgumentsFor<"cancel_email_code_signin">
  ): ResultFor<"cancel_email_code_signin">

  /** Check the code sent by email and sign in. The server sets the session cookie. */
  verify_email_code_signin_email_code(
    ...args: ArgumentsFor<"verify_email_code_signin_email_code">
  ): ResultFor<"verify_email_code_signin_email_code">

  /** Send a sign-in code by text. It lasts 10 minutes. Next, call verify_phone_code_signin_phone_code. Pass rememberMe: false for cookies that usually end when the browser closes. */
  start_phone_code_signin(
    ...args: ArgumentsFor<"start_phone_code_signin">
  ): ResultFor<"start_phone_code_signin">

  /** End the current text sign-in attempt. Start again with start_phone_code_signin. */
  cancel_phone_code_signin(
    ...args: ArgumentsFor<"cancel_phone_code_signin">
  ): ResultFor<"cancel_phone_code_signin">

  /** Check the code sent by text and sign in. The server sets the session cookie. */
  verify_phone_code_signin_phone_code(
    ...args: ArgumentsFor<"verify_phone_code_signin_phone_code">
  ): ResultFor<"verify_phone_code_signin_phone_code">

  /** Request a challenge and attempt ID. Call navigator.credentials.get, then verify_passkey_signin_webauthn_signature. */
  start_passkey_signin(
    ...args: ArgumentsFor<"start_passkey_signin">
  ): ResultFor<"start_passkey_signin">

  /** Discard the unused passkey attempt by ID. */
  cancel_passkey_signin(
    ...args: ArgumentsFor<"cancel_passkey_signin">
  ): ResultFor<"cancel_passkey_signin">

  /** Finish sign-in using the attempt ID and the authenticator’s assertion. Pass rememberMe: false for cookies that usually end when the browser closes. */
  verify_passkey_signin_webauthn_signature(
    ...args: ArgumentsFor<"verify_passkey_signin_webauthn_signature">
  ): ResultFor<"verify_passkey_signin_webauthn_signature">

  /** List the signed-in user’s credential IDs for WebAuthn allowCredentials or excludeCredentials. */
  get_webauthn_credential_ids(
    ...args: ArgumentsFor<"get_webauthn_credential_ids">
  ): ResultFor<"get_webauthn_credential_ids">

  /** Cancel the identity check and its pending change. cancelledAction identifies that change. For an application action, use cancel_application_action. */
  cancel_identity_verification(
    ...args: ArgumentsFor<"cancel_identity_verification">
  ): ResultFor<"cancel_identity_verification">

  /** Confirm the pending change with an existing passkey. Continue according to verifiedAction. */
  verify_identity_verification_passkey_webauthn_signature(
    ...args: ArgumentsFor<"verify_identity_verification_passkey_webauthn_signature">
  ): ResultFor<"verify_identity_verification_passkey_webauthn_signature">

  /** Send a code by email for the pending change. Next, call verify_identity_verification_email_code. */
  issue_identity_verification_email_code(
    ...args: ArgumentsFor<"issue_identity_verification_email_code">
  ): ResultFor<"issue_identity_verification_email_code">

  /** Withdraw the email code and keep the pending change so the user can choose another method. */
  revoke_identity_verification_email_code(
    ...args: ArgumentsFor<"revoke_identity_verification_email_code">
  ): ResultFor<"revoke_identity_verification_email_code">

  /** Confirm the pending change with the email code. Continue according to verifiedAction. */
  verify_identity_verification_email_code(
    ...args: ArgumentsFor<"verify_identity_verification_email_code">
  ): ResultFor<"verify_identity_verification_email_code">

  /** Send a code by text for the pending change. Next, call verify_identity_verification_phone_code. */
  issue_identity_verification_phone_code(
    ...args: ArgumentsFor<"issue_identity_verification_phone_code">
  ): ResultFor<"issue_identity_verification_phone_code">

  /** Withdraw the text code and keep the pending change so the user can choose another method. */
  revoke_identity_verification_phone_code(
    ...args: ArgumentsFor<"revoke_identity_verification_phone_code">
  ): ResultFor<"revoke_identity_verification_phone_code">

  /** Confirm the pending change with the text code. Continue according to verifiedAction. */
  verify_identity_verification_phone_code(
    ...args: ArgumentsFor<"verify_identity_verification_phone_code">
  ): ResultFor<"verify_identity_verification_phone_code">

  /** Confirm with a connected account. Navigate to authorizationURL. Resume the pending change on redirectURL, or show the ?error= on errorURL. Both default to /. */
  issue_identity_verification_oauth_authorization_url(
    ...args: ArgumentsFor<"issue_identity_verification_oauth_authorization_url">
  ): ResultFor<"issue_identity_verification_oauth_authorization_url">

  /** Begin changing or removing the email address. Verify identity before continuing. */
  start_email_address_update(
    ...args: ArgumentsFor<"start_email_address_update">
  ): ResultFor<"start_email_address_update">

  /** Cancel the email address change. While still confirming identity, use cancel_identity_verification. */
  cancel_email_address_update(
    ...args: ArgumentsFor<"cancel_email_address_update">
  ): ResultFor<"cancel_email_address_update">

  /** Confirm the email address change with the current password. Next, call set_email_address_update_new_email_address. */
  verify_email_address_update_user_password(
    ...args: ArgumentsFor<"verify_email_address_update_user_password">
  ): ResultFor<"verify_email_address_update_user_password">

  /** Send a verification code to the new email address, or remove the current one with null. After a new one, call verify_email_address_update_new_email_address_verification_code. */
  set_email_address_update_new_email_address(
    ...args: ArgumentsFor<"set_email_address_update_new_email_address">
  ): ResultFor<"set_email_address_update_new_email_address">

  /** Send a new code to the proposed email address. The last one stops working. The existing identifier is unchanged. */
  send_email_address_update_new_email_address_verification_code(
    ...args: ArgumentsFor<"send_email_address_update_new_email_address_verification_code">
  ): ResultFor<"send_email_address_update_new_email_address_verification_code">

  /** Check the code and save the new email address. */
  verify_email_address_update_new_email_address_verification_code(
    ...args: ArgumentsFor<"verify_email_address_update_new_email_address_verification_code">
  ): ResultFor<"verify_email_address_update_new_email_address_verification_code">

  /** Begin changing or removing the phone number. Verify identity before continuing. */
  start_phone_number_update(
    ...args: ArgumentsFor<"start_phone_number_update">
  ): ResultFor<"start_phone_number_update">

  /** Cancel the phone number change. While still confirming identity, use cancel_identity_verification. */
  cancel_phone_number_update(
    ...args: ArgumentsFor<"cancel_phone_number_update">
  ): ResultFor<"cancel_phone_number_update">

  /** Confirm the phone number change with the current password. Next, call set_phone_number_update_new_phone_number. */
  verify_phone_number_update_user_password(
    ...args: ArgumentsFor<"verify_phone_number_update_user_password">
  ): ResultFor<"verify_phone_number_update_user_password">

  /** Send a verification code to the new phone number, or remove the current one with null. After a new one, call verify_phone_number_update_new_phone_number_verification_code. */
  set_phone_number_update_new_phone_number(
    ...args: ArgumentsFor<"set_phone_number_update_new_phone_number">
  ): ResultFor<"set_phone_number_update_new_phone_number">

  /** Send a new code to the proposed phone number. The last one stops working. The existing identifier is unchanged. */
  send_phone_number_update_new_phone_number_verification_code(
    ...args: ArgumentsFor<"send_phone_number_update_new_phone_number_verification_code">
  ): ResultFor<"send_phone_number_update_new_phone_number_verification_code">

  /** Check the code and save the new phone number. */
  verify_phone_number_update_new_phone_number_verification_code(
    ...args: ArgumentsFor<"verify_phone_number_update_new_phone_number_verification_code">
  ): ResultFor<"verify_phone_number_update_new_phone_number_verification_code">

  /** Begin adding a passkey. Verify identity before continuing. */
  start_passkey_registration(
    ...args: ArgumentsFor<"start_passkey_registration">
  ): ResultFor<"start_passkey_registration">

  /** Stop adding a passkey. While still confirming identity, use cancel_identity_verification. */
  cancel_passkey_registration(
    ...args: ArgumentsFor<"cancel_passkey_registration">
  ): ResultFor<"cancel_passkey_registration">

  /** Store the new credential (authenticator data and clientDataJSON for passkeyRegistrationChallenge) after identity verification. Next, call set_passkey_registration_passkey_name. */
  set_passkey_registration_passkey_webauthn_credential(
    ...args: ArgumentsFor<"set_passkey_registration_passkey_webauthn_credential">
  ): ResultFor<"set_passkey_registration_passkey_webauthn_credential">

  /** Finish registering a passkey by giving it a name. */
  set_passkey_registration_passkey_name(
    ...args: ArgumentsFor<"set_passkey_registration_passkey_name">
  ): ResultFor<"set_passkey_registration_passkey_name">

  /** Begin removing a passkey. Verify identity before continuing. */
  start_passkey_deletion(
    ...args: ArgumentsFor<"start_passkey_deletion">
  ): ResultFor<"start_passkey_deletion">

  /** Stop removing a passkey. While still confirming identity, use cancel_identity_verification. */
  cancel_passkey_deletion(
    ...args: ArgumentsFor<"cancel_passkey_deletion">
  ): ResultFor<"cancel_passkey_deletion">

  /** Remove the selected passkey. Another sign-in method must remain available. */
  confirm_passkey_deletion(
    ...args: ArgumentsFor<"confirm_passkey_deletion">
  ): ResultFor<"confirm_passkey_deletion">

  /** Begin signing out one other session, or all of them. Verify identity before continuing. Use sign_out for the current session. */
  start_auth_session_deletion(
    ...args: ArgumentsFor<"start_auth_session_deletion">
  ): ResultFor<"start_auth_session_deletion">

  /** Stop signing out the chosen sessions. Pass the ID from validateRequestAuthSessionDeletionSessionToken. While still confirming identity, use cancel_identity_verification. */
  cancel_auth_session_deletion(
    ...args: ArgumentsFor<"cancel_auth_session_deletion">
  ): ResultFor<"cancel_auth_session_deletion">

  /** Verify identity with the current password. Next, call confirm_auth_session_deletion. */
  verify_auth_session_deletion_user_password(
    ...args: ArgumentsFor<"verify_auth_session_deletion_user_password">
  ): ResultFor<"verify_auth_session_deletion_user_password">

  /** Sign out the sessions chosen at the start. Pass the ID from validateRequestAuthSessionDeletionSessionToken, so it is what the user was shown. The current session stays signed in. */
  confirm_auth_session_deletion(
    ...args: ArgumentsFor<"confirm_auth_session_deletion">
  ): ResultFor<"confirm_auth_session_deletion">

  /** Stop the operation your server began with startApplicationAction, before or after verifying identity. Pass the operationId the page shows. */
  cancel_application_action(
    ...args: ArgumentsFor<"cancel_application_action">
  ): ResultFor<"cancel_application_action">

  /** Verify identity with the current password. Pass the operationId the page shows. Next, your server calls completeApplicationAction. */
  verify_application_action_user_password(
    ...args: ArgumentsFor<"verify_application_action_user_password">
  ): ResultFor<"verify_application_action_user_password">

  /** Begin deleting the account. Verify identity before continuing. */
  start_account_deletion(
    ...args: ArgumentsFor<"start_account_deletion">
  ): ResultFor<"start_account_deletion">

  /** Stop deleting the account. While still confirming identity, use cancel_identity_verification. */
  cancel_account_deletion(
    ...args: ArgumentsFor<"cancel_account_deletion">
  ): ResultFor<"cancel_account_deletion">

  /** Verify identity with the current password. Ask for confirmation before confirm_account_deletion. */
  verify_account_deletion_user_password(
    ...args: ArgumentsFor<"verify_account_deletion_user_password">
  ): ResultFor<"verify_account_deletion_user_password">

  /** Permanently delete the verified account and end its sessions. Require an explicit confirmation. */
  confirm_account_deletion(
    ...args: ArgumentsFor<"confirm_account_deletion">
  ): ResultFor<"confirm_account_deletion">

  /** Begin changing or removing the password, or setting a first one. A first password needs identity verification. */
  start_password_update(
    ...args: ArgumentsFor<"start_password_update">
  ): ResultFor<"start_password_update">

  /** End the password change without updating the password. */
  cancel_password_update(
    ...args: ArgumentsFor<"cancel_password_update">
  ): ResultFor<"cancel_password_update">

  /** Check the current password. Next, call set_password_update_new_password. */
  verify_password_update_user_password(
    ...args: ArgumentsFor<"verify_password_update_user_password">
  ): ResultFor<"verify_password_update_user_password">

  /** Save the new password, or remove the current one with null. Offer to sign out of all devices. */
  set_password_update_new_password(
    ...args: ArgumentsFor<"set_password_update_new_password">
  ): ResultFor<"set_password_update_new_password">

  /** Request a reset code by configured email address, phone number or username. Hide the destination for username resets. Pass rememberMe: false for cookies that usually end when the browser closes. */
  start_password_reset(
    ...args: ArgumentsFor<"start_password_reset", Available>
  ): ResultFor<"start_password_reset">

  /** Discard the current password reset attempt. */
  cancel_password_reset(
    ...args: ArgumentsFor<"cancel_password_reset">
  ): ResultFor<"cancel_password_reset">

  /** Check the reset code sent by email. Next, call set_password_reset_new_password. */
  verify_password_reset_email_code(
    ...args: ArgumentsFor<"verify_password_reset_email_code">
  ): ResultFor<"verify_password_reset_email_code">

  /** Check the reset code sent by text. Next, call set_password_reset_new_password. */
  verify_password_reset_phone_code(
    ...args: ArgumentsFor<"verify_password_reset_phone_code">
  ): ResultFor<"verify_password_reset_phone_code">

  /** Set a password after verifying a reset code and sign in. Offer to sign out of all devices. */
  set_password_reset_new_password(
    ...args: ArgumentsFor<"set_password_reset_new_password">
  ): ResultFor<"set_password_reset_new_password">

  /** Get authorizationURL for a provider. Navigate there to sign in or create an account. The user comes back to redirectURL, or to errorURL with ?error=. Both default to /. Pass rememberMe: false for cookies that usually end when the browser closes. */
  start_oauth_signin(...args: ArgumentsFor<"start_oauth_signin">): ResultFor<"start_oauth_signin">

  /** End the current OAuth sign-in attempt. */
  cancel_oauth_signin(
    ...args: ArgumentsFor<"cancel_oauth_signin">
  ): ResultFor<"cancel_oauth_signin">

  /** Begin connecting a provider account. Verify identity before continuing. The user comes back from the provider to redirectURL, or to errorURL with ?error=. Both default to /. */
  start_oauth_account_connection(
    ...args: ArgumentsFor<"start_oauth_account_connection">
  ): ResultFor<"start_oauth_account_connection">

  /** Stop connecting a provider account. While still confirming identity, use cancel_identity_verification. */
  cancel_oauth_account_connection(
    ...args: ArgumentsFor<"cancel_oauth_account_connection">
  ): ResultFor<"cancel_oauth_account_connection">

  /** After identity verification, open authorizationURL to connect the chosen provider. */
  issue_oauth_account_connection_authorization_url(
    ...args: ArgumentsFor<"issue_oauth_account_connection_authorization_url">
  ): ResultFor<"issue_oauth_account_connection_authorization_url">

  /** Begin disconnecting a provider account. Verify identity before continuing. */
  start_oauth_account_disconnection(
    ...args: ArgumentsFor<"start_oauth_account_disconnection">
  ): ResultFor<"start_oauth_account_disconnection">

  /** Stop disconnecting a provider account. While still confirming identity, use cancel_identity_verification. */
  cancel_oauth_account_disconnection(
    ...args: ArgumentsFor<"cancel_oauth_account_disconnection">
  ): ResultFor<"cancel_oauth_account_disconnection">

  /** Disconnect the selected account after verification. Another sign-in method must remain available. */
  confirm_oauth_account_disconnection(
    ...args: ArgumentsFor<"confirm_oauth_account_disconnection">
  ): ResultFor<"confirm_oauth_account_disconnection">

  /** Change the name of a passkey. The passkey itself stays the same. */
  rename_passkey(...args: ArgumentsFor<"rename_passkey">): ResultFor<"rename_passkey">

  /** Begin changing or removing the username. Verify identity before continuing. */
  start_username_update(
    ...args: ArgumentsFor<"start_username_update">
  ): ResultFor<"start_username_update">

  /** Stop changing the username. While still confirming identity, use cancel_identity_verification. */
  cancel_username_update(
    ...args: ArgumentsFor<"cancel_username_update">
  ): ResultFor<"cancel_username_update">

  /** Verify identity with the password. Next, call set_username_update_new_username. */
  verify_username_update_user_password(
    ...args: ArgumentsFor<"verify_username_update_user_password">
  ): ResultFor<"verify_username_update_user_password">

  /** Change the username after verification, or remove it with null. Handle username_already_used even after a successful check. */
  set_username_update_new_username(
    ...args: ArgumentsFor<"set_username_update_new_username">
  ): ResultFor<"set_username_update_new_username">

  /** Begin turning passkey-only sign-in on or off. Turning it on needs a passkey and recovery codes. */
  start_passkey_only_update(
    ...args: ArgumentsFor<"start_passkey_only_update">
  ): ResultFor<"start_passkey_only_update">

  /** Stop changing passkey-only sign-in. While still confirming identity, use cancel_identity_verification. */
  cancel_passkey_only_update(
    ...args: ArgumentsFor<"cancel_passkey_only_update">
  ): ResultFor<"cancel_passkey_only_update">

  /** Apply the change after verifying a passkey. Turning it on signs out every other device. */
  confirm_passkey_only_update(
    ...args: ArgumentsFor<"confirm_passkey_only_update">
  ): ResultFor<"confirm_passkey_only_update">

  /** Begin generating recovery codes. Verify identity before continuing. */
  start_recovery_code_generation(
    ...args: ArgumentsFor<"start_recovery_code_generation">
  ): ResultFor<"start_recovery_code_generation">

  /** Stop generating recovery codes. While still confirming identity, use cancel_identity_verification. */
  cancel_recovery_code_generation(
    ...args: ArgumentsFor<"cancel_recovery_code_generation">
  ): ResultFor<"cancel_recovery_code_generation">

  /** Replace the recovery codes and get the new ones. Show them now, since they cannot be read again. */
  confirm_recovery_code_generation(
    ...args: ArgumentsFor<"confirm_recovery_code_generation">
  ): ResultFor<"confirm_recovery_code_generation">

  /** Use a recovery code when every passkey is lost. Only for accounts that need a passkey. Next, register a new one. Pass rememberMe: false for cookies that usually end when the browser closes. */
  start_account_recovery(
    ...args: ArgumentsFor<"start_account_recovery">
  ): ResultFor<"start_account_recovery">

  /** End the recovery. The recovery code stays used. */
  cancel_account_recovery(
    ...args: ArgumentsFor<"cancel_account_recovery">
  ): ResultFor<"cancel_account_recovery">

  /** Save the registration response (authenticator data and clientDataJSON for passkeyRegistrationChallenge) for the new passkey. Reload the rotated passkeyVerificationChallenge before calling verify_account_recovery_passkey_webauthn_signature. */
  set_account_recovery_passkey_webauthn_credential(
    ...args: ArgumentsFor<"set_account_recovery_passkey_webauthn_credential">
  ): ResultFor<"set_account_recovery_passkey_webauthn_credential">

  /** Check that the new passkey works. Next, call set_account_recovery_passkey_name. */
  verify_account_recovery_passkey_webauthn_signature(
    ...args: ArgumentsFor<"verify_account_recovery_passkey_webauthn_signature">
  ): ResultFor<"verify_account_recovery_passkey_webauthn_signature">

  /** Name the new passkey and sign in. Removes the old passkeys, signs out every device and returns new recovery codes. */
  set_account_recovery_passkey_name(
    ...args: ArgumentsFor<"set_account_recovery_passkey_name">
  ): ResultFor<"set_account_recovery_passkey_name">

  /** Stop signing in or resetting the password at the second step. */
  cancel_two_factor_verification(
    ...args: ArgumentsFor<"cancel_two_factor_verification">
  ): ResultFor<"cancel_two_factor_verification">

  /** Send or resend the second step by email. Next, call verify_two_factor_verification_email_code. */
  issue_two_factor_verification_email_code(
    ...args: ArgumentsFor<"issue_two_factor_verification_email_code">
  ): ResultFor<"issue_two_factor_verification_email_code">

  /** Send or resend the second step by text. Next, call verify_two_factor_verification_phone_code. */
  issue_two_factor_verification_phone_code(
    ...args: ArgumentsFor<"issue_two_factor_verification_phone_code">
  ): ResultFor<"issue_two_factor_verification_phone_code">

  /** Finish the second step with the emailed code. With allowRememberDevice, pass rememberDevice to skip it in this browser for 30 days. When resetting a password, next call set_password_reset_new_password. */
  verify_two_factor_verification_email_code(
    ...args: ArgumentsFor<"verify_two_factor_verification_email_code", Available>
  ): ResultFor<"verify_two_factor_verification_email_code">

  /** Finish the second step with the texted code. With allowRememberDevice, pass rememberDevice to skip it in this browser for 30 days. When resetting a password, next call set_password_reset_new_password. */
  verify_two_factor_verification_phone_code(
    ...args: ArgumentsFor<"verify_two_factor_verification_phone_code", Available>
  ): ResultFor<"verify_two_factor_verification_phone_code">

  /** Finish the second step with a code from the authenticator app. With allowRememberDevice, pass rememberDevice to skip it in this browser for 30 days. When resetting a password, next call set_password_reset_new_password. */
  verify_two_factor_verification_totp(
    ...args: ArgumentsFor<"verify_two_factor_verification_totp", Available>
  ): ResultFor<"verify_two_factor_verification_totp">

  /** Finish the second step with a recovery code, which then stops working. Two-step verification stays on. */
  verify_two_factor_verification_recovery_code(
    ...args: ArgumentsFor<"verify_two_factor_verification_recovery_code">
  ): ResultFor<"verify_two_factor_verification_recovery_code">

  /** Verify the password of a user with two-step verification. Next, verify any of their methods or a recovery code. */
  verify_identity_verification_user_password(
    ...args: ArgumentsFor<"verify_identity_verification_user_password">
  ): ResultFor<"verify_identity_verification_user_password">

  /** Verify identity with a code from the authenticator app, after the password. */
  verify_identity_verification_totp(
    ...args: ArgumentsFor<"verify_identity_verification_totp">
  ): ResultFor<"verify_identity_verification_totp">

  /** Verify identity with a recovery code instead of the second step, after the password. The code then stops working. */
  verify_identity_verification_recovery_code(
    ...args: ArgumentsFor<"verify_identity_verification_recovery_code">
  ): ResultFor<"verify_identity_verification_recovery_code">

  /** Begin adding a method for two-step verification, or replacing one. The others stay. Verify identity before continuing. */
  start_two_factor_registration(
    ...args: ArgumentsFor<"start_two_factor_registration">
  ): ResultFor<"start_two_factor_registration">

  /** Stop adding the method. While still confirming identity, use cancel_identity_verification. */
  cancel_two_factor_registration(
    ...args: ArgumentsFor<"cancel_two_factor_registration">
  ): ResultFor<"cancel_two_factor_registration">

  /** Get a new key for an authenticator app. Show it as a QR code and as text. Next, call verify_two_factor_registration_totp. */
  issue_two_factor_registration_totp_key(
    ...args: ArgumentsFor<"issue_two_factor_registration_totp_key">
  ): ResultFor<"issue_two_factor_registration_totp_key">

  /** Send a code to the user's email address. Next, call verify_two_factor_registration_email_code. */
  issue_two_factor_registration_email_code(
    ...args: ArgumentsFor<"issue_two_factor_registration_email_code">
  ): ResultFor<"issue_two_factor_registration_email_code">

  /** Send a code to the user's phone number. Next, call verify_two_factor_registration_phone_code. */
  issue_two_factor_registration_phone_code(
    ...args: ArgumentsFor<"issue_two_factor_registration_phone_code">
  ): ResultFor<"issue_two_factor_registration_phone_code">

  /** Add an authenticator app to two-step verification, or turn it on. Show any recovery codes now, since they cannot be read again. */
  verify_two_factor_registration_totp(
    ...args: ArgumentsFor<"verify_two_factor_registration_totp">
  ): ResultFor<"verify_two_factor_registration_totp">

  /** Add emailed codes to two-step verification, or turn it on. Show any recovery codes now, since they cannot be read again. */
  verify_two_factor_registration_email_code(
    ...args: ArgumentsFor<"verify_two_factor_registration_email_code">
  ): ResultFor<"verify_two_factor_registration_email_code">

  /** Add texted codes to two-step verification, or turn it on. Show any recovery codes now, since they cannot be read again. */
  verify_two_factor_registration_phone_code(
    ...args: ArgumentsFor<"verify_two_factor_registration_phone_code">
  ): ResultFor<"verify_two_factor_registration_phone_code">

  /** Begin removing one method of two-step verification. Verify identity before continuing. */
  start_two_factor_deletion(
    ...args: ArgumentsFor<"start_two_factor_deletion">
  ): ResultFor<"start_two_factor_deletion">

  /** Keep the method. Pass the ID the page shows. While still confirming identity, use cancel_identity_verification. */
  cancel_two_factor_deletion(
    ...args: ArgumentsFor<"cancel_two_factor_deletion">
  ): ResultFor<"cancel_two_factor_deletion">

  /** Remove the method. Pass the ID from validateRequestTwoFactorDeletionSessionToken, so it is the method the user was shown. Two-step verification turns off when it was the last one. */
  confirm_two_factor_deletion(
    ...args: ArgumentsFor<"confirm_two_factor_deletion">
  ): ResultFor<"confirm_two_factor_deletion">
}
