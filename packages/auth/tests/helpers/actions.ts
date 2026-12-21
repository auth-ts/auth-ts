import {
  type ActionInput,
  type ActionName,
  actionAuthMethods,
  type AuthMethod,
  type SessionTokenKey
} from "../../src/action_definitions"
import { type Browser, newPassword, oauthURLs, password } from "./app"
import { createPasskey } from "./passkey"

export interface TestAction {
  name: ActionName
  authMethods: readonly AuthMethod[] | null
  sessions: SessionTokenKey[]
  run: (browser: Browser) => Promise<string>
}

type Case = { [A in ActionName]: { sessions: SessionTokenKey[]; values: ActionInput<A> } }

const auth = "authSessionToken"
const signup = "signupSessionToken"
const identity = "identityVerificationSessionToken"
const passkey = createPasskey()
const signature = passkey.sign(new Uint8Array(32))
const emailAddress = "user@example.com"
const passkeyName = "Laptop"
const emailCode = "AAAAAAAA"
const verificationCode = "00000000"
const none = { sessions: [], values: {} }

// Valid values for each action, and the sessions it checks, in order.
const cases: Case = {
  start_signup: { sessions: [], values: { emailAddress } },
  cancel_signup: { sessions: [signup], values: {} },
  send_signup_email_address_verification_code: { sessions: [signup], values: {} },
  verify_signup_email_address_verification_code: {
    sessions: [signup],
    values: { verificationCode }
  },
  set_signup_password: { sessions: [signup], values: { password } },
  complete_signup_without_passkey_registration: { sessions: [signup], values: {} },
  set_signup_passkey_webauthn_credential: {
    sessions: [signup],
    values: passkey.createCredential()
  },
  set_signup_passkey_name: { sessions: [signup], values: { passkeyName } },
  sign_in: { sessions: [], values: { emailAddress, password } },
  sign_out: { sessions: [auth], values: {} },
  sign_out_all_devices: { sessions: [auth], values: {} },
  start_email_code_signin: { sessions: [], values: { emailAddress } },
  cancel_email_code_signin: { sessions: ["emailCodeSigninSessionToken"], values: {} },
  verify_email_code_signin_email_code: {
    sessions: ["emailCodeSigninSessionToken"],
    values: { emailCode }
  },
  start_passkey_signin: none,
  cancel_passkey_signin: { sessions: [], values: { passkeySigninAttemptId: "a" } },
  verify_passkey_signin_webauthn_signature: {
    sessions: [],
    values: { passkeySigninAttemptId: "a", ...signature }
  },
  get_webauthn_credential_ids: { sessions: [auth], values: {} },
  cancel_identity_verification: { sessions: [auth, identity], values: {} },
  verify_identity_verification_passkey_webauthn_signature: {
    sessions: [auth, identity],
    values: signature
  },
  issue_identity_verification_email_code: { sessions: [auth, identity], values: {} },
  revoke_identity_verification_email_code: { sessions: [auth, identity], values: {} },
  verify_identity_verification_email_code: {
    sessions: [auth, identity],
    values: { emailCode }
  },
  issue_identity_verification_oauth_authorization_url: {
    sessions: [auth, identity],
    values: { provider: "acme", ...oauthURLs }
  },
  start_email_address_update: { sessions: [auth], values: {} },
  cancel_email_address_update: {
    sessions: [auth, "emailAddressUpdateSessionToken"],
    values: {}
  },
  verify_email_address_update_user_password: {
    sessions: [auth, "emailAddressUpdateSessionToken"],
    values: { password }
  },
  set_email_address_update_new_email_address: {
    sessions: [auth, "emailAddressUpdateSessionToken"],
    values: { newEmailAddress: "new@example.com" }
  },
  send_email_address_update_new_email_address_verification_code: {
    sessions: [auth, "emailAddressUpdateSessionToken"],
    values: {}
  },
  verify_email_address_update_new_email_address_verification_code: {
    sessions: [auth, "emailAddressUpdateSessionToken"],
    values: { verificationCode }
  },
  start_passkey_registration: { sessions: [auth], values: {} },
  cancel_passkey_registration: {
    sessions: [auth, "passkeyRegistrationSessionToken"],
    values: {}
  },
  set_passkey_registration_passkey_webauthn_credential: {
    sessions: [auth, "passkeyRegistrationSessionToken"],
    values: passkey.createCredential()
  },
  set_passkey_registration_passkey_name: {
    sessions: [auth, "passkeyRegistrationSessionToken"],
    values: { passkeyName }
  },
  start_passkey_deletion: { sessions: [auth], values: { passkeyId: "a" } },
  cancel_passkey_deletion: { sessions: [auth, "passkeyDeletionSessionToken"], values: {} },
  confirm_passkey_deletion: { sessions: [auth, "passkeyDeletionSessionToken"], values: {} },
  start_account_deletion: { sessions: [auth], values: {} },
  cancel_account_deletion: { sessions: [auth, "accountDeletionSessionToken"], values: {} },
  verify_account_deletion_user_password: {
    sessions: [auth, "accountDeletionSessionToken"],
    values: { password }
  },
  confirm_account_deletion: { sessions: [auth, "accountDeletionSessionToken"], values: {} },
  start_password_update: { sessions: [auth], values: {} },
  cancel_password_update: { sessions: [auth, "passwordUpdateSessionToken"], values: {} },
  verify_password_update_user_password: {
    sessions: [auth, "passwordUpdateSessionToken"],
    values: { password }
  },
  set_password_update_new_password: {
    sessions: [auth, "passwordUpdateSessionToken"],
    values: { newPassword }
  },
  start_password_reset: { sessions: [], values: { emailAddress } },
  cancel_password_reset: { sessions: ["passwordResetSessionToken"], values: {} },
  verify_password_reset_email_code: {
    sessions: ["passwordResetSessionToken"],
    values: { emailCode }
  },
  set_password_reset_new_password: {
    sessions: ["passwordResetSessionToken"],
    values: { newPassword }
  },
  start_oauth_signin: { sessions: [], values: { provider: "acme", ...oauthURLs } },
  cancel_oauth_signin: { sessions: ["oauthSigninSessionToken"], values: {} },
  start_oauth_account_connection: {
    sessions: [auth],
    values: { provider: "acme", ...oauthURLs }
  },
  cancel_oauth_account_connection: {
    sessions: [auth, "oauthAccountConnectionSessionToken"],
    values: {}
  },
  issue_oauth_account_connection_authorization_url: {
    sessions: [auth, "oauthAccountConnectionSessionToken"],
    values: {}
  },
  start_oauth_account_disconnection: { sessions: [auth], values: { oauthAccountId: "a" } },
  cancel_oauth_account_disconnection: {
    sessions: [auth, "oauthAccountDisconnectionSessionToken"],
    values: {}
  },
  confirm_oauth_account_disconnection: {
    sessions: [auth, "oauthAccountDisconnectionSessionToken"],
    values: {}
  }
}

export const actions: TestAction[] = Object.entries(cases).map(([key, { sessions, values }]) => {
  const name = key as ActionName

  return {
    name,
    authMethods: actionAuthMethods[name],
    sessions,
    run: (browser) => browser.run(name, values as never)
  }
})
