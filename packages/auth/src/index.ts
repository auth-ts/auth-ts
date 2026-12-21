import { logStateInternalError } from "./logging"
import { handleRequest } from "./routes"
import {
  type AuthOptions,
  createServer,
  createSharedServer,
  getRequestContext,
  type Server
} from "./server"
import * as state from "./state"

export type { AuthOptions } from "./server"
export type { DatabaseAdapter, DatabaseStatement } from "./database"
export type { SendEmail } from "./email"
export type { LoggingOptions } from "./logging"
export type {
  AccountDeletionSessionState,
  AuthSessionState,
  EmailAddressUpdateSessionState,
  EmailCodeSigninSessionState,
  IdentityVerificationSessionState,
  PasskeyDeletionSessionState,
  PasskeyRegistrationSessionState,
  PasskeyState,
  PasswordResetSessionState,
  PasswordUpdateSessionState,
  SignupSessionState
} from "./state"

export interface Auth {
  handleRequest(request: Request): Promise<Response | null>
  getAuthSession(request: Request): Promise<state.AuthSessionState | null>
  getPasskeys(request: Request): Promise<state.PasskeyState[]>
  getSignupSession(request: Request): Promise<state.SignupSessionState | null>
  getEmailCodeSigninSession(request: Request): Promise<state.EmailCodeSigninSessionState | null>
  getIdentityVerificationSession(
    request: Request
  ): Promise<state.IdentityVerificationSessionState | null>
  getEmailAddressUpdateSession(
    request: Request
  ): Promise<state.EmailAddressUpdateSessionState | null>
  getPasskeyRegistrationSession(
    request: Request
  ): Promise<state.PasskeyRegistrationSessionState | null>
  getPasskeyDeletionSession(request: Request): Promise<state.PasskeyDeletionSessionState | null>
  getAccountDeletionSession(request: Request): Promise<state.AccountDeletionSessionState | null>
  getPasswordUpdateSession(request: Request): Promise<state.PasswordUpdateSessionState | null>
  getPasswordResetSession(request: Request): Promise<state.PasswordResetSessionState | null>
}

export function createAuth(options: AuthOptions): Auth {
  const shared = createSharedServer(options)

  function read<T>(
    name: string,
    getState: (server: Server, request: Request) => Promise<T>
  ): (request: Request) => Promise<T> {
    return async (request) => {
      try {
        return await getState(await createServer(shared, request), request)
      } catch (error) {
        const context = getRequestContext(shared, request)
        logStateInternalError(shared, context, name, String(error))
        throw new Error(`unexpected error (request ID: ${context.requestId})`)
      }
    }
  }

  return {
    handleRequest: (request) => handleRequest(shared, request),
    getAuthSession: read("get_auth_session", state.getAuthSessionState),
    getPasskeys: read("get_passkeys", state.getPasskeysState),
    getSignupSession: read("get_signup_session", state.getSignupSessionState),
    getEmailCodeSigninSession: read(
      "get_email_code_signin_session",
      state.getEmailCodeSigninSessionState
    ),
    getIdentityVerificationSession: read(
      "get_identity_verification_session",
      state.getIdentityVerificationSessionState
    ),
    getEmailAddressUpdateSession: read(
      "get_email_address_update_session",
      state.getEmailAddressUpdateSessionState
    ),
    getPasskeyRegistrationSession: read(
      "get_passkey_registration_session",
      state.getPasskeyRegistrationSessionState
    ),
    getPasskeyDeletionSession: read(
      "get_passkey_deletion_session",
      state.getPasskeyDeletionSessionState
    ),
    getAccountDeletionSession: read(
      "get_account_deletion_session",
      state.getAccountDeletionSessionState
    ),
    getPasswordUpdateSession: read(
      "get_password_update_session",
      state.getPasswordUpdateSessionState
    ),
    getPasswordResetSession: read("get_password_reset_session", state.getPasswordResetSessionState)
  }
}
