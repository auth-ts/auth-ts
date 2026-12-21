export type ActionResult<T> = { ok: true; values: T } | { ok: false; errorCode: string }

export interface AuthClient {
  sendAction<T extends object = {}>(action: string, values: object): Promise<ActionResult<T>>
}

export interface AuthClientOptions {
  baseURL?: string
  basePath?: string
}

const authSessionTokenCookieMaxAge = 60 * 60 * 24 * 30

const sessionTokenCookieNames: Record<string, string> = {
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

const signOutActions = ["sign_out", "sign_out_all_devices", "confirm_account_deletion"]

const sessionEndingActions = [
  "cancel_signup",
  "set_signup_password",
  "complete_signup_without_passkey_registration",
  "set_signup_passkey_name",
  "cancel_email_code_signin",
  "verify_email_code_signin_email_code",
  "cancel_identity_verification",
  "verify_identity_verification_passkey_webauthn_signature",
  "verify_identity_verification_email_code",
  "cancel_email_address_update",
  "verify_email_address_update_new_email_address_verification_code",
  "cancel_passkey_registration",
  "set_passkey_registration_passkey_name",
  "cancel_passkey_deletion",
  "confirm_passkey_deletion",
  "cancel_account_deletion",
  "confirm_account_deletion",
  "cancel_password_update",
  "set_password_update_new_password",
  "cancel_password_reset",
  "set_password_reset_new_password"
]

const sessionEndingErrors: Record<string, string[]> = {
  complete_signup_without_passkey_registration: ["email_address_already_used"],
  set_signup_passkey_name: ["email_address_already_used"],
  set_passkey_registration_passkey_name: ["passkey_limit_reached"]
}

export function createAuthClient(options: AuthClientOptions = {}): AuthClient {
  const { baseURL = "", basePath = "/auth" } = options
  if (typeof document !== "undefined") {
    renewAuthSessionTokenCookie()
    document.addEventListener("visibilitychange", renewAuthSessionTokenCookie)
  }

  const actionURL = `${baseURL.replace(/\/$/, "")}${basePath}/action`

  return {
    async sendAction<T extends object>(action: string, values: object): Promise<ActionResult<T>> {
      const response = await fetch(actionURL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, values })
      })
      if (!response.ok) {
        throw new Error(`Unexpected response status code ${response.status}`)
      }
      const result = (await response.json()) as ActionResult<T>
      updateSessionTokenCookies(action, values, result)
      return result
    }
  }
}

function updateSessionTokenCookies(
  action: string,
  values: object,
  result: ActionResult<object>
): void {
  if (!result.ok) {
    const authSessionEnded = result.errorCode === "invalid_auth_session_token"
    if (
      /^invalid_\w+_session_token$/.test(result.errorCode) ||
      result.errorCode === "session_mismatch" ||
      sessionEndingErrors[action]?.includes(result.errorCode)
    ) {
      deleteSessionTokenCookies(values, authSessionEnded)
    }
    return
  }

  if (signOutActions.includes(action) || sessionEndingActions.includes(action)) {
    deleteSessionTokenCookies(values, signOutActions.includes(action))
  }
  if (
    action === "verify_email_address_update_user_password" ||
    action === "verify_account_deletion_user_password"
  ) {
    setCookieWithExpiration("identity_verification_session_token", "", 0)
  }
  if ("cancelledAction" in result.values) {
    setCookieWithExpiration(`${result.values.cancelledAction}_session_token`, "", 0)
  }
  for (const [key, value] of Object.entries(result.values)) {
    const cookieName = sessionTokenCookieNames[key]
    if (cookieName !== undefined) {
      setCookieWithExpiration(
        cookieName,
        value,
        key === "authSessionToken" ? authSessionTokenCookieMaxAge : 60 * 60 * 24
      )
    }
  }
}

function deleteSessionTokenCookies(values: object, authSessionEnded: boolean): void {
  for (const key of Object.keys(values)) {
    const cookieName = sessionTokenCookieNames[key]
    if (cookieName !== undefined && (key !== "authSessionToken" || authSessionEnded)) {
      setCookieWithExpiration(cookieName, "", 0)
    }
  }
}

function renewAuthSessionTokenCookie(): void {
  const authSessionToken = /(?:^|; )auth_session_token=([^;]+)/.exec(document.cookie)?.[1]
  if (authSessionToken !== undefined) {
    setCookieWithExpiration("auth_session_token", authSessionToken, authSessionTokenCookieMaxAge)
  }
}

function setCookieWithExpiration(name: string, value: string, maxAge: number): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : ""
  document.cookie = `${name}=${value}; Max-Age=${maxAge}; SameSite=Lax; Path=/${secure}`
}
