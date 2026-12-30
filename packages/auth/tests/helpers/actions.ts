import {
  type ActionName,
  type ActionOption,
  actionRules,
  type ActionValues,
  type AuthMethod,
  type SessionTokenKey
} from "../../src/action_definitions"
import { type Browser, getSessionId, newPassword, oauthURLs, password, type TestInput } from "./app"
import { decodeId } from "../../src/session_token"
import { createPasskey } from "./passkey"

export interface TestAction {
  name: ActionName
  authMethods: readonly AuthMethod[] | null
  options: readonly ActionOption[] | null
  sessions: SessionTokenKey[]
  // The browser sends the IDs of its cookies. These replace them, also with undefined.
  run: (browser: Browser, sessionIds?: Record<string, unknown>) => Promise<string>
  runWithPhoneNumber: (browser: Browser) => Promise<string>
}

// The one that the browser started, if any.
function getPasskeySigninAttemptId(
  browser: Browser
): { passkeySigninAttemptId: string } | undefined {
  const prefix = "__Host-passkey_signin_attempt_token_"
  const name = [...browser.cookies.keys()].find((name) => name.startsWith(prefix))
  return name === undefined
    ? undefined
    : { passkeySigninAttemptId: decodeId(name.slice(prefix.length))! }
}

type KeyOfUnion<T> = T extends unknown ? keyof T : never

// These have no ID of their own to send. The signed-in session is matched with getSessionId, and an
// application action has its operationId.
type OtherSessionKey = "sessionToken" | "applicationActionSessionToken"

type PendingSessionKey<A extends ActionName> = Exclude<
  Extract<KeyOfUnion<ActionValues<A>>, SessionTokenKey>,
  OtherSessionKey
>

type Case = {
  [A in ActionName]: {
    sessions: (OtherSessionKey | PendingSessionKey<A>)[]
    values: TestInput<A>
  }
}

const auth = "sessionToken"
const signup = "signupSessionToken"
const identity = "identityVerificationSessionToken"
const passkey = createPasskey()
const signature = { ...passkey.sign(new Uint8Array(32)), webauthnUserHandle: "YQ==" }
const { webauthnCredentialId: _, ...accountRecoverySignature } = signature
const emailAddress = "user@example.com"
const passkeyName = "Laptop"
const emailCode = "AAAAAAAA"
const phoneNumber = "+14155550123"
const phoneCode = "000000"
const verificationCode = "00000000"
const totp = "000000"
const recoveryCode = "A".repeat(24)
const twoFactorVerification = "twoFactorVerificationSessionToken"
const twoFactorRegistration = "twoFactorRegistrationSessionToken"
const twoFactorDeletion = "twoFactorDeletionSessionToken"
const none = { sessions: [], values: {} }

// The other values of each action, and the sessions it checks, in order. Each needs the ID of its session
// too, which the browser adds.
const casesByName = {
  start_signup: { sessions: [], values: { emailAddress } },
  cancel_signup: { sessions: [signup], values: {} },
  send_signup_email_address_verification_code: { sessions: [signup], values: {} },
  verify_signup_email_address_verification_code: {
    sessions: [signup],
    values: { verificationCode }
  },
  set_signup_password: { sessions: [signup], values: { password } },
  complete_code_signup: { sessions: [signup], values: {} },
  set_signup_passkey_webauthn_credential: {
    sessions: [signup],
    values: passkey.createCredential()
  },
  set_signup_passkey_name: { sessions: [signup], values: { passkeyName } },
  sign_in: { sessions: [], values: { emailAddress, password } },
  sign_out: { sessions: [auth], values: {} },
  sign_out_all_devices: { sessions: [auth], values: {} },
  switch_account: { sessions: [], values: { sessionId: "a" } },
  sign_out_all_accounts: none,
  check_username_availability: { sessions: [], values: { username: "New_Name" } },
  set_username: { sessions: [auth], values: { username: "New_Name" } },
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
  start_session_deletion: { sessions: [auth], values: { sessionId: "a" } },
  cancel_session_deletion: {
    sessions: [auth, "sessionDeletionSessionToken"],
    values: {}
  },
  verify_session_deletion_user_password: {
    sessions: [auth, "sessionDeletionSessionToken"],
    values: { password }
  },
  confirm_session_deletion: {
    sessions: [auth, "sessionDeletionSessionToken"],
    values: {}
  },
  cancel_application_action: {
    sessions: [auth, "applicationActionSessionToken"],
    values: { operationId: "a" }
  },
  verify_application_action_user_password: {
    sessions: [auth, "applicationActionSessionToken"],
    values: { operationId: "a", password }
  },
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
  },
  send_signup_phone_number_verification_code: { sessions: [signup], values: {} },
  verify_signup_phone_number_verification_code: {
    sessions: [signup],
    values: { verificationCode }
  },
  start_phone_code_signin: { sessions: [], values: { phoneNumber } },
  cancel_phone_code_signin: { sessions: ["phoneCodeSigninSessionToken"], values: {} },
  verify_phone_code_signin_phone_code: {
    sessions: ["phoneCodeSigninSessionToken"],
    values: { phoneCode }
  },
  issue_identity_verification_phone_code: { sessions: [auth, identity], values: {} },
  revoke_identity_verification_phone_code: { sessions: [auth, identity], values: {} },
  verify_identity_verification_phone_code: {
    sessions: [auth, identity],
    values: { phoneCode }
  },
  start_phone_number_update: { sessions: [auth], values: {} },
  cancel_phone_number_update: {
    sessions: [auth, "phoneNumberUpdateSessionToken"],
    values: {}
  },
  verify_phone_number_update_user_password: {
    sessions: [auth, "phoneNumberUpdateSessionToken"],
    values: { password }
  },
  set_phone_number_update_new_phone_number: {
    sessions: [auth, "phoneNumberUpdateSessionToken"],
    values: { newPhoneNumber: "+14155550199" }
  },
  send_phone_number_update_new_phone_number_verification_code: {
    sessions: [auth, "phoneNumberUpdateSessionToken"],
    values: {}
  },
  verify_phone_number_update_new_phone_number_verification_code: {
    sessions: [auth, "phoneNumberUpdateSessionToken"],
    values: { verificationCode }
  },
  verify_password_reset_phone_code: {
    sessions: ["passwordResetSessionToken"],
    values: { phoneCode }
  },
  rename_passkey: { sessions: [auth], values: { passkeyId: "a", passkeyName } },
  start_username_update: { sessions: [auth], values: {} },
  cancel_username_update: { sessions: [auth, "usernameUpdateSessionToken"], values: {} },
  verify_username_update_user_password: {
    sessions: [auth, "usernameUpdateSessionToken"],
    values: { password }
  },
  set_username_update_new_username: {
    sessions: [auth, "usernameUpdateSessionToken"],
    values: { newUsername: "New_Name" }
  },
  start_passkey_only_update: { sessions: [auth], values: { passkeyOnly: true } },
  cancel_passkey_only_update: { sessions: [auth, "passkeyOnlyUpdateSessionToken"], values: {} },
  confirm_passkey_only_update: { sessions: [auth, "passkeyOnlyUpdateSessionToken"], values: {} },
  start_recovery_code_generation: { sessions: [auth], values: {} },
  cancel_recovery_code_generation: {
    sessions: [auth, "recoveryCodeGenerationSessionToken"],
    values: {}
  },
  confirm_recovery_code_generation: {
    sessions: [auth, "recoveryCodeGenerationSessionToken"],
    values: {}
  },
  start_account_recovery: { sessions: [], values: { recoveryCode } },
  cancel_account_recovery: { sessions: ["accountRecoverySessionToken"], values: {} },
  set_account_recovery_passkey_webauthn_credential: {
    sessions: ["accountRecoverySessionToken"],
    values: passkey.createCredential()
  },
  verify_account_recovery_passkey_webauthn_signature: {
    sessions: ["accountRecoverySessionToken"],
    values: accountRecoverySignature
  },
  set_account_recovery_passkey_name: {
    sessions: ["accountRecoverySessionToken"],
    values: { passkeyName }
  },
  cancel_two_factor_verification: { sessions: [twoFactorVerification], values: {} },
  issue_two_factor_verification_email_code: { sessions: [twoFactorVerification], values: {} },
  issue_two_factor_verification_phone_code: { sessions: [twoFactorVerification], values: {} },
  verify_two_factor_verification_email_code: {
    sessions: [twoFactorVerification],
    values: { emailCode }
  },
  verify_two_factor_verification_phone_code: {
    sessions: [twoFactorVerification],
    values: { phoneCode }
  },
  verify_two_factor_verification_totp: { sessions: [twoFactorVerification], values: { totp } },
  verify_two_factor_verification_recovery_code: {
    sessions: [twoFactorVerification],
    values: { recoveryCode }
  },
  verify_identity_verification_user_password: { sessions: [auth, identity], values: { password } },
  verify_identity_verification_totp: { sessions: [auth, identity], values: { totp } },
  verify_identity_verification_recovery_code: {
    sessions: [auth, identity],
    values: { recoveryCode }
  },
  start_two_factor_registration: { sessions: [auth], values: {} },
  cancel_two_factor_registration: { sessions: [auth, twoFactorRegistration], values: {} },
  issue_two_factor_registration_totp_key: { sessions: [auth, twoFactorRegistration], values: {} },
  issue_two_factor_registration_email_code: { sessions: [auth, twoFactorRegistration], values: {} },
  issue_two_factor_registration_phone_code: { sessions: [auth, twoFactorRegistration], values: {} },
  verify_two_factor_registration_totp: {
    sessions: [auth, twoFactorRegistration],
    values: { totp }
  },
  verify_two_factor_registration_email_code: {
    sessions: [auth, twoFactorRegistration],
    values: { emailCode }
  },
  verify_two_factor_registration_phone_code: {
    sessions: [auth, twoFactorRegistration],
    values: { phoneCode }
  },
  start_two_factor_deletion: { sessions: [auth], values: { twoFactorMethod: "email_code" } },
  cancel_two_factor_deletion: {
    sessions: [auth, twoFactorDeletion],
    values: {}
  },
  confirm_two_factor_deletion: {
    sessions: [auth, twoFactorDeletion],
    values: {}
  }
} satisfies Case

// Fails to compile if a case leaves out a pending session that its action takes.
type AllSessions<Cases extends Case> = {
  [A in ActionName]: {
    sessions: PendingSessionKey<A> extends Cases[A]["sessions"][number] ? unknown : never
  }
}

const cases: Case = casesByName satisfies AllSessions<typeof casesByName>

export const actions: TestAction[] = Object.entries(cases).map(([key, { sessions, values }]) => {
  const name = key as ActionName

  return {
    name,
    authMethods: actionRules[name].methods,
    options: actionRules[name].options,
    sessions,
    run: (browser, sessionIds) =>
      browser.run(name, {
        ...values,
        ...sessionIds,
        ...(name === "switch_account" && { sessionId: getSessionId(browser) }),
        ...("passkeySigninAttemptId" in values && getPasskeySigninAttemptId(browser))
      } as never),
    runWithPhoneNumber: (browser) => {
      const { emailAddress: _, ...others } = values as { emailAddress?: string }
      return browser.run(name, { ...others, phoneNumber } as never)
    }
  }
})
