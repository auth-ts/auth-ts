import type {
  CheckConfiguration,
  ClientCapabilities,
  ConfigurationProblem,
  UnknownNestedOption
} from "./client_types"
import {
  type AccountDeletionSession,
  InvalidAccountDeletionSessionTokenError,
  validateRequestAccountDeletionSessionToken
} from "./account_deletion"
import {
  type ApplicationAction,
  type ApplicationActionResult,
  type ApplicationActionSession,
  type ApplicationActionStart,
  type ApplicationActionStartResult,
  checkApplicationActionRequest,
  completeApplicationAction,
  IdentityNotVerifiedError,
  InvalidApplicationActionSessionTokenError,
  startApplicationAction,
  validateRequestApplicationActionSessionToken
} from "./application_action"
import {
  type AuthSession,
  type AuthSessionInfo,
  deleteUserAuthSessions,
  getUserAuthSessions,
  InvalidAuthSessionTokenError,
  validateRequestAuthSessionToken
} from "./auth_session"
import { type DeviceAuthSession, getDeviceAuthSessions } from "./device_auth_session"
import {
  type AuthSessionDeletionSession,
  InvalidAuthSessionDeletionSessionTokenError,
  validateRequestAuthSessionDeletionSessionToken
} from "./auth_session_deletion"
import {
  type EmailAddressUpdateSession,
  InvalidEmailAddressUpdateSessionTokenError,
  validateRequestEmailAddressUpdateSessionToken
} from "./email_address_update"
import {
  type EmailCodeSigninSession,
  InvalidEmailCodeSigninSessionTokenError,
  validateRequestEmailCodeSigninSessionToken,
  getEmailCodeSigninSessionUserEmailAddress
} from "./email_code_signin"
import { ItemNotFoundError } from "./errors"
import {
  type IdentityVerificationSession,
  InvalidIdentityVerificationSessionTokenError,
  validateRequestIdentityVerificationSessionToken,
  getIdentityVerificationSessionUserEmailAddress
} from "./identity_verification"
import { getIdentityVerificationSessionUserPhoneNumber } from "./identity_verification_phone"
import { logRouteInternalError } from "./logging"
import { getPasskey, getUserPasskeyCount, getUserPasskeys, type Passkey } from "./passkey"
import {
  type PasskeyDeletionSession,
  InvalidPasskeyDeletionSessionTokenError,
  validateRequestPasskeyDeletionSessionToken
} from "./passkey_deletion"
import {
  type PasskeyRegistrationSession,
  InvalidPasskeyRegistrationSessionTokenError,
  validateRequestPasskeyRegistrationSessionToken
} from "./passkey_registration"
import { createPasskeySigninAttempt, type PasskeySigninAttempt } from "./passkey_signin"
import {
  getOAuthAccessToken,
  getOAuthAccount,
  getOAuthUser,
  getUserOAuthAccounts,
  InvalidOAuthAccessTokenError,
  type OAuthAccount
} from "./oauth_account"
import {
  type OAuthAccountConnectionSession,
  InvalidOAuthAccountConnectionSessionTokenError,
  validateRequestOAuthAccountConnectionSessionToken
} from "./oauth_account_connection"
import {
  type OAuthAccountDisconnectionSession,
  InvalidOAuthAccountDisconnectionSessionTokenError,
  validateRequestOAuthAccountDisconnectionSessionToken
} from "./oauth_account_disconnection"
import {
  type OAuthSigninSession,
  InvalidOAuthSigninSessionTokenError,
  validateRequestOAuthSigninSessionToken
} from "./oauth_signin"
import {
  type PasswordResetSession,
  InvalidPasswordResetTokenError,
  validateRequestPasswordResetToken,
  getPasswordResetUserEmailAddress,
  getPasswordResetUserPhoneNumber
} from "./password_reset"
import {
  type PasswordUpdateSession,
  InvalidPasswordUpdateSessionTokenError,
  validateRequestPasswordUpdateSessionToken
} from "./password_update"
import type { OAuthProvider, OAuthUser } from "./oauth"
import {
  type PhoneCodeSigninSession,
  InvalidPhoneCodeSigninSessionTokenError,
  validateRequestPhoneCodeSigninSessionToken,
  getPhoneCodeSigninSessionUserPhoneNumber
} from "./phone_code_signin"
import {
  type PhoneNumberUpdateSession,
  InvalidPhoneNumberUpdateSessionTokenError,
  validateRequestPhoneNumberUpdateSessionToken
} from "./phone_number_update"
import {
  type AccountRecoverySession,
  InvalidAccountRecoverySessionTokenError,
  validateRequestAccountRecoverySessionToken
} from "./account_recovery"
import {
  type UsernameUpdateSession,
  InvalidUsernameUpdateSessionTokenError,
  validateRequestUsernameUpdateSessionToken
} from "./username_update"
import {
  type PasskeyOnlyUpdateSession,
  InvalidPasskeyOnlyUpdateSessionTokenError,
  validateRequestPasskeyOnlyUpdateSessionToken
} from "./passkey_only_update"
import {
  type RecoveryCodeGenerationSession,
  InvalidRecoveryCodeGenerationSessionTokenError,
  validateRequestRecoveryCodeGenerationSessionToken
} from "./recovery_code_generation"
import {
  type TwoFactorVerificationSession,
  InvalidTwoFactorVerificationSessionTokenError,
  validateRequestTwoFactorVerificationSessionToken
} from "./two_factor_verification"
import {
  type TwoFactorRegistrationSession,
  InvalidTwoFactorRegistrationSessionTokenError,
  validateRequestTwoFactorRegistrationSessionToken
} from "./two_factor_registration"
import {
  type TwoFactorDeletionSession,
  InvalidTwoFactorDeletionSessionTokenError,
  validateRequestTwoFactorDeletionSessionToken
} from "./two_factor_deletion"
import { generateItemId, generateLongItemId } from "./random"
import { getUserRecoveryCodeCount } from "./recovery_code"
import { getUserTwoFactorMethods } from "./two_factor"
import type { TwoFactorMethod } from "./two_factor_options"
import { handleRequest } from "./routes"
import {
  type AuthOptions,
  clearDataBackgroundJob,
  createServer,
  createSharedServer,
  getClientIPAddress,
  getWebauthnAuthenticatorName,
  type Server
} from "./server"
import {
  type SignupSession,
  InvalidSignupSessionTokenError,
  validateRequestSignupSessionToken
} from "./signup"
import { getUser, type User } from "./user"

export type { OAuthCallbackErrorCode } from "./action_definitions"
export type { ClientCapabilities } from "./client_types"
export type {
  AuthOptions,
  PasswordEmailAndPhoneOptions,
  PasswordOptions,
  PasswordPhoneOptions
} from "./server"
export type { CookieOptions, SetCookie } from "./cookies"
export {
  type AuthDatabase,
  type AuthDatabaseDriver,
  type AuthDatabaseOptions,
  createAuthDatabase
} from "./database"
export * from "./database_adapter"
export type { DatabaseStatement } from "./database_statements"
export type { DrizzleDatabaseOptions } from "./drizzle"
export type {
  EmailAddressOptions,
  IdentityVerificationEmailOptions,
  PasskeyOptions,
  SigninCodeOptions
} from "./emails"
export type {
  IdentityVerificationPhoneOptions,
  PhoneNumberOptions,
  SigninPhoneCodeOptions
} from "./phone_messages"
export type {
  AccountDeletedInfo,
  SigninCompletedInfo,
  SigninInfo,
  SignupCompletedInfo
} from "./lifecycle"
export type { LoggingOptions } from "./logging"
export type { OAuthProvider, OAuthUser } from "./oauth"
export { InvalidOAuthAccessTokenError, type OAuthAccount } from "./oauth_account"
export type { Passkey } from "./passkey"
export type { PasskeySigninAttempt } from "./passkey_signin"
export type { RateLimitConfig } from "./ratelimit"
export type { TOTPOptions, TwoFactorMethod } from "./two_factor_options"
export type { User } from "./user"
export { ItemNotFoundError } from "./errors"
export {
  type AccountDeletionSession,
  InvalidAccountDeletionSessionTokenError
} from "./account_deletion"
export {
  type ApplicationAction,
  type ApplicationActionResult,
  type ApplicationActionSession,
  type ApplicationActionStart,
  type ApplicationActionStartResult,
  IdentityNotVerifiedError,
  InvalidApplicationActionSessionTokenError
} from "./application_action"
export {
  type AuthSession,
  type AuthSessionInfo,
  InvalidAuthSessionTokenError,
  type SessionOptions
} from "./auth_session"
export type { DeviceAuthSession } from "./device_auth_session"
export {
  type AuthSessionDeletionSession,
  InvalidAuthSessionDeletionSessionTokenError
} from "./auth_session_deletion"
export {
  type EmailAddressUpdateSession,
  InvalidEmailAddressUpdateSessionTokenError
} from "./email_address_update"
export {
  type EmailCodeSigninSession,
  InvalidEmailCodeSigninSessionTokenError
} from "./email_code_signin"
export {
  type IdentityVerificationSession,
  InvalidIdentityVerificationSessionTokenError
} from "./identity_verification"
export {
  type OAuthAccountConnectionSession,
  InvalidOAuthAccountConnectionSessionTokenError
} from "./oauth_account_connection"
export {
  type OAuthAccountDisconnectionSession,
  InvalidOAuthAccountDisconnectionSessionTokenError
} from "./oauth_account_disconnection"
export { type OAuthSigninSession, InvalidOAuthSigninSessionTokenError } from "./oauth_signin"
export {
  type PasskeyDeletionSession,
  InvalidPasskeyDeletionSessionTokenError
} from "./passkey_deletion"
export {
  type PasskeyRegistrationSession,
  InvalidPasskeyRegistrationSessionTokenError
} from "./passkey_registration"
export { type PasswordResetSession, InvalidPasswordResetTokenError } from "./password_reset"
export {
  type PasswordUpdateSession,
  InvalidPasswordUpdateSessionTokenError
} from "./password_update"
export {
  type PhoneCodeSigninSession,
  InvalidPhoneCodeSigninSessionTokenError
} from "./phone_code_signin"
export {
  type PhoneNumberUpdateSession,
  InvalidPhoneNumberUpdateSessionTokenError
} from "./phone_number_update"
export {
  type AccountRecoverySession,
  InvalidAccountRecoverySessionTokenError
} from "./account_recovery"
export {
  type UsernameUpdateSession,
  InvalidUsernameUpdateSessionTokenError
} from "./username_update"
export {
  type PasskeyOnlyUpdateSession,
  InvalidPasskeyOnlyUpdateSessionTokenError
} from "./passkey_only_update"
export {
  type RecoveryCodeGenerationSession,
  InvalidRecoveryCodeGenerationSessionTokenError
} from "./recovery_code_generation"
export {
  type TwoFactorVerificationSession,
  InvalidTwoFactorVerificationSessionTokenError
} from "./two_factor_verification"
export {
  type TwoFactorRegistrationSession,
  InvalidTwoFactorRegistrationSessionTokenError
} from "./two_factor_registration"
export {
  type TwoFactorDeletionSession,
  InvalidTwoFactorDeletionSessionTokenError
} from "./two_factor_deletion"
export { type SignupInfo, type SignupSession, InvalidSignupSessionTokenError } from "./signup"

type ApplicationActionName<Config> = Config extends { applicationActions?: infer Names }
  ? Exclude<Names, undefined> extends readonly (infer Name extends string)[]
    ? Name
    : never
  : never

export interface Auth<
  TOAuthUser extends OAuthUser = OAuthUser,
  TApplicationAction extends string = string
> {
  handleRequest(context: { request: Request }): Promise<Response>
  cleanDatabase(): Promise<void>

  validateRequestAccountDeletionSessionToken(request: Request): Promise<{
    accountDeletionSession: AccountDeletionSession
    accountDeletionSessionToken: string
  }>
  /** Read the operation the user is verifying their identity for. Works during page loads. Check that authSessionId is the current session's. */
  validateRequestApplicationActionSessionToken(request: Request): Promise<{
    applicationActionSession: ApplicationActionSession<TApplicationAction>
    applicationActionSessionToken: string
  }>
  validateRequestAuthSessionDeletionSessionToken(request: Request): Promise<{
    authSessionDeletionSession: AuthSessionDeletionSession
    authSessionDeletionSessionToken: string
  }>
  validateRequestAuthSessionToken(
    request: Request
  ): Promise<{ authSession: AuthSession; authSessionToken: string }>
  validateRequestEmailAddressUpdateSessionToken(request: Request): Promise<{
    emailAddressUpdateSession: EmailAddressUpdateSession
    emailAddressUpdateSessionToken: string
  }>
  validateRequestEmailCodeSigninSessionToken(request: Request): Promise<{
    emailCodeSigninSession: EmailCodeSigninSession
    emailCodeSigninSessionToken: string
  }>
  validateRequestPhoneNumberUpdateSessionToken(request: Request): Promise<{
    phoneNumberUpdateSession: PhoneNumberUpdateSession
    phoneNumberUpdateSessionToken: string
  }>
  validateRequestPhoneCodeSigninSessionToken(request: Request): Promise<{
    phoneCodeSigninSession: PhoneCodeSigninSession
    phoneCodeSigninSessionToken: string
  }>
  validateRequestIdentityVerificationSessionToken(request: Request): Promise<{
    identityVerificationSession: IdentityVerificationSession
    identityVerificationSessionToken: string
  }>
  validateRequestOAuthAccountConnectionSessionToken(request: Request): Promise<{
    oauthAccountConnectionSession: OAuthAccountConnectionSession
    oauthAccountConnectionSessionToken: string
  }>
  validateRequestOAuthAccountDisconnectionSessionToken(request: Request): Promise<{
    oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession
    oauthAccountDisconnectionSessionToken: string
  }>
  validateRequestOAuthSigninSessionToken(
    request: Request
  ): Promise<{ oauthSigninSession: OAuthSigninSession; oauthSigninSessionToken: string }>
  validateRequestPasskeyDeletionSessionToken(request: Request): Promise<{
    passkeyDeletionSession: PasskeyDeletionSession
    passkeyDeletionSessionToken: string
  }>
  validateRequestPasskeyRegistrationSessionToken(request: Request): Promise<{
    passkeyRegistrationSession: PasskeyRegistrationSession
    passkeyRegistrationSessionToken: string
  }>
  validateRequestPasswordResetToken(
    request: Request
  ): Promise<{ passwordResetSession: PasswordResetSession; passwordResetSessionToken: string }>
  validateRequestPasswordUpdateSessionToken(
    request: Request
  ): Promise<{ passwordUpdateSession: PasswordUpdateSession; passwordUpdateSessionToken: string }>
  validateRequestSignupSessionToken(
    request: Request
  ): Promise<{ signupSession: SignupSession; signupSessionToken: string }>
  validateRequestAccountRecoverySessionToken(request: Request): Promise<{
    accountRecoverySession: AccountRecoverySession
    accountRecoverySessionToken: string
  }>
  validateRequestUsernameUpdateSessionToken(request: Request): Promise<{
    usernameUpdateSession: UsernameUpdateSession
    usernameUpdateSessionToken: string
  }>
  validateRequestPasskeyOnlyUpdateSessionToken(request: Request): Promise<{
    passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession
    passkeyOnlyUpdateSessionToken: string
  }>
  validateRequestRecoveryCodeGenerationSessionToken(request: Request): Promise<{
    recoveryCodeGenerationSession: RecoveryCodeGenerationSession
    recoveryCodeGenerationSessionToken: string
  }>
  validateRequestTwoFactorVerificationSessionToken(request: Request): Promise<{
    twoFactorVerificationSession: TwoFactorVerificationSession
    twoFactorVerificationSessionToken: string
  }>
  validateRequestTwoFactorRegistrationSessionToken(request: Request): Promise<{
    twoFactorRegistrationSession: TwoFactorRegistrationSession
    twoFactorRegistrationSessionToken: string
  }>
  validateRequestTwoFactorDeletionSessionToken(request: Request): Promise<{
    twoFactorDeletionSession: TwoFactorDeletionSession
    twoFactorDeletionSessionToken: string
  }>

  /** Begin an identity check for one operation of your own. Only in POST requests. Next, send the user to your identity verification page. */
  startApplicationAction(
    request: Request,
    operation: ApplicationActionStart<TApplicationAction>
  ): Promise<ApplicationActionStartResult>
  /** Use up the identity check for this exact operation. Only in POST requests. Check that the user is allowed to do it first, then do it once this resolves. */
  completeApplicationAction(
    request: Request,
    operation: ApplicationAction<TApplicationAction>
  ): Promise<ApplicationActionResult>

  getUser(userId: string): Promise<User>
  getUserAuthSessions(userId: string): Promise<AuthSessionInfo[]>
  /** The accounts signed in on this browser, the active one first. */
  getDeviceAuthSessions(request: Request): Promise<DeviceAuthSession[]>
  /** Signs a user out everywhere. Check that the caller is allowed to first. */
  deleteUserAuthSessions(userId: string): Promise<void>
  /** Empty without the `passkey` option. */
  getUserPasskeys(userId: string): Promise<Passkey[]>
  getUserPasskeyCount(userId: string): Promise<number>
  getPasskey(passkeyId: string): Promise<Passkey>
  /** 0 without `passkey.allowPasskeyOnly` and `password.twoFactor`. */
  getUserRecoveryCodeCount(userId: string): Promise<number>
  /** What the user set up for two-step verification, even if you no longer offer it. Empty when it's off. */
  getUserTwoFactorMethods(userId: string): Promise<TwoFactorMethod[]>
  /** Empty without the `oauth` option. */
  getUserOAuthAccounts(userId: string): Promise<OAuthAccount[]>
  getOAuthAccount(oauthAccountId: string): Promise<OAuthAccount>
  getOAuthAccessToken(oauthAccountId: string): Promise<string>
  getOAuthUser(oauthAccountId: string): Promise<TOAuthUser>
  getEmailCodeSigninSessionUserEmailAddress(emailCodeSigninSessionId: string): Promise<string>
  getIdentityVerificationSessionUserEmailAddress(
    identityVerificationSessionId: string
  ): Promise<string>
  getPasswordResetUserEmailAddress(passwordResetSessionId: string): Promise<string>
  getPhoneCodeSigninSessionUserPhoneNumber(phoneCodeSigninSessionId: string): Promise<string>
  getIdentityVerificationSessionUserPhoneNumber(
    identityVerificationSessionId: string
  ): Promise<string>
  getPasswordResetUserPhoneNumber(passwordResetSessionId: string): Promise<string>
  getWebauthnAuthenticatorName(authenticatorId: Uint8Array): string | null
  /** Needs the `passkey` option. */
  createPasskeySigninAttempt(): Promise<PasskeySigninAttempt>
}

const expectedErrors = [
  ItemNotFoundError,
  IdentityNotVerifiedError,
  InvalidAccountDeletionSessionTokenError,
  InvalidApplicationActionSessionTokenError,
  InvalidAuthSessionDeletionSessionTokenError,
  InvalidAuthSessionTokenError,
  InvalidEmailAddressUpdateSessionTokenError,
  InvalidEmailCodeSigninSessionTokenError,
  InvalidIdentityVerificationSessionTokenError,
  InvalidOAuthAccessTokenError,
  InvalidOAuthAccountConnectionSessionTokenError,
  InvalidOAuthAccountDisconnectionSessionTokenError,
  InvalidOAuthSigninSessionTokenError,
  InvalidPasskeyDeletionSessionTokenError,
  InvalidPasskeyRegistrationSessionTokenError,
  InvalidPasswordResetTokenError,
  InvalidPasswordUpdateSessionTokenError,
  InvalidPhoneCodeSigninSessionTokenError,
  InvalidPhoneNumberUpdateSessionTokenError,
  InvalidAccountRecoverySessionTokenError,
  InvalidUsernameUpdateSessionTokenError,
  InvalidPasskeyOnlyUpdateSessionTokenError,
  InvalidRecoveryCodeGenerationSessionTokenError,
  InvalidTwoFactorVerificationSessionTokenError,
  InvalidTwoFactorRegistrationSessionTokenError,
  InvalidTwoFactorDeletionSessionTokenError,
  InvalidSignupSessionTokenError
]

// TypeScript adds the keys of the other side to flag ? { google } : { github }, as undefined.
type InferredProviders = Record<string, OAuthProvider | undefined> | undefined
type InferredOptions<Options = AuthOptions> = Options extends unknown
  ? { [K in keyof Options]: K extends "oauth" ? InferredProviders : Options[K] }
  : never

// TypeScript misses a misspelled option in flag ? { google } : { github } when the parameter includes
// the inferred type, so these infer from the options but leave checking a provider to OAuthProvider.
type ProvidersParameter<Providers> = [Providers] extends [never]
  ? object | { oauth: Providers }
  : { oauth?: { [K in keyof Providers]: ProviderParameter<NonNullable<Providers[K]>> } | undefined }
type ProviderParameter<Provider> = OAuthProvider & Pick<Provider, "getUser" & keyof Provider>
type ConfigParameter<Config> = [Config] extends [never]
  ? Config
  : { [K in keyof Config]: K extends "oauth" ? unknown : Config[K] }

type ProviderUser<Providers extends InferredProviders> = [Providers] extends [undefined]
  ? OAuthUser
  : Providers extends object
    ? Awaited<ReturnType<NonNullable<Providers[keyof Providers]>["getUser"]>>
    : never

/** Configure authentication. Pass `typeof auth` to createAuthClient to narrow action suggestions. */
export function createAuth<
  TOAuthProviders extends InferredProviders = Record<string, OAuthProvider>,
  const Config extends InferredOptions = AuthOptions
>(
  options: AuthOptions &
    ConfigParameter<Config> &
    Record<Exclude<keyof Config, keyof AuthOptions>, never> &
    ProvidersParameter<TOAuthProviders> &
    CheckConfiguration<ConfigurationProblem<Config> | UnknownNestedOption<Config>>
): Auth<ProviderUser<TOAuthProviders>, ApplicationActionName<Config>> & ClientCapabilities<Config>

// Keep accepting widened options objects and callers that specify the providers explicitly.
export function createAuth<
  TOAuthProviders extends InferredProviders = Record<string, OAuthProvider>,
  Config extends InferredOptions = AuthOptions
>(
  // Config is only in the branch for an error, so options it doesn't know are still refused.
  options: unknown extends CheckConfiguration<ConfigurationProblem<Config>>
    ? AuthOptions & ProvidersParameter<TOAuthProviders>
    : Config & ConfigurationProblem<Config>
): Auth<ProviderUser<TOAuthProviders>>

export function createAuth(options: AuthOptions): Auth {
  const shared = createSharedServer(options)

  async function run<T>(name: string, promise: Promise<T>, request?: Request): Promise<T> {
    try {
      return await promise
    } catch (error) {
      if (expectedErrors.some((expectedError) => error instanceof expectedError)) {
        throw error
      }

      const requestId = generateLongItemId()
      const clientIPAddress = request === undefined ? "" : getClientIPAddress(shared, request)
      logRouteInternalError(shared, requestId, clientIPAddress, name, String(error))
      throw new Error(`unexpected error (request ID: ${requestId})`)
    }
  }

  function validateRequest<T>(
    name: string,
    validate: (server: Server, request: Request) => Promise<T>
  ): (request: Request) => Promise<T> {
    return (request) =>
      run(
        name,
        createServer(shared, request).then((server) => validate(server, request)),
        request
      )
  }

  async function runApplicationAction<T>(
    name: string,
    request: Request,
    operation: ApplicationAction,
    handle: (server: Server, request: Request, operation: ApplicationAction) => Promise<T>
  ): Promise<T> {
    const server = await createServer(shared, request)
    // Outside of run, so the message reaches whoever is writing the call.
    checkApplicationActionRequest(server, request, operation)
    return await run(name, handle(server, request, operation), request)
  }

  return {
    handleRequest: ({ request }) => handleRequest(shared, request),
    cleanDatabase: () => clearDataBackgroundJob(shared),
    validateRequestAccountDeletionSessionToken: validateRequest(
      "validateRequestAccountDeletionSessionToken",
      validateRequestAccountDeletionSessionToken
    ),
    validateRequestApplicationActionSessionToken: validateRequest(
      "validateRequestApplicationActionSessionToken",
      validateRequestApplicationActionSessionToken
    ),
    validateRequestAuthSessionDeletionSessionToken: validateRequest(
      "validateRequestAuthSessionDeletionSessionToken",
      validateRequestAuthSessionDeletionSessionToken
    ),
    validateRequestAuthSessionToken: validateRequest(
      "validateRequestAuthSessionToken",
      validateRequestAuthSessionToken
    ),
    validateRequestEmailAddressUpdateSessionToken: validateRequest(
      "validateRequestEmailAddressUpdateSessionToken",
      validateRequestEmailAddressUpdateSessionToken
    ),
    validateRequestEmailCodeSigninSessionToken: validateRequest(
      "validateRequestEmailCodeSigninSessionToken",
      validateRequestEmailCodeSigninSessionToken
    ),
    validateRequestPhoneNumberUpdateSessionToken: validateRequest(
      "validateRequestPhoneNumberUpdateSessionToken",
      validateRequestPhoneNumberUpdateSessionToken
    ),
    validateRequestPhoneCodeSigninSessionToken: validateRequest(
      "validateRequestPhoneCodeSigninSessionToken",
      validateRequestPhoneCodeSigninSessionToken
    ),
    validateRequestIdentityVerificationSessionToken: validateRequest(
      "validateRequestIdentityVerificationSessionToken",
      validateRequestIdentityVerificationSessionToken
    ),
    validateRequestOAuthAccountConnectionSessionToken: validateRequest(
      "validateRequestOAuthAccountConnectionSessionToken",
      validateRequestOAuthAccountConnectionSessionToken
    ),
    validateRequestOAuthAccountDisconnectionSessionToken: validateRequest(
      "validateRequestOAuthAccountDisconnectionSessionToken",
      validateRequestOAuthAccountDisconnectionSessionToken
    ),
    validateRequestOAuthSigninSessionToken: validateRequest(
      "validateRequestOAuthSigninSessionToken",
      validateRequestOAuthSigninSessionToken
    ),
    validateRequestPasskeyDeletionSessionToken: validateRequest(
      "validateRequestPasskeyDeletionSessionToken",
      validateRequestPasskeyDeletionSessionToken
    ),
    validateRequestPasskeyRegistrationSessionToken: validateRequest(
      "validateRequestPasskeyRegistrationSessionToken",
      validateRequestPasskeyRegistrationSessionToken
    ),
    validateRequestPasswordResetToken: validateRequest(
      "validateRequestPasswordResetToken",
      validateRequestPasswordResetToken
    ),
    validateRequestPasswordUpdateSessionToken: validateRequest(
      "validateRequestPasswordUpdateSessionToken",
      validateRequestPasswordUpdateSessionToken
    ),
    validateRequestSignupSessionToken: validateRequest(
      "validateRequestSignupSessionToken",
      validateRequestSignupSessionToken
    ),
    validateRequestAccountRecoverySessionToken: validateRequest(
      "validateRequestAccountRecoverySessionToken",
      validateRequestAccountRecoverySessionToken
    ),
    validateRequestUsernameUpdateSessionToken: validateRequest(
      "validateRequestUsernameUpdateSessionToken",
      validateRequestUsernameUpdateSessionToken
    ),
    validateRequestPasskeyOnlyUpdateSessionToken: validateRequest(
      "validateRequestPasskeyOnlyUpdateSessionToken",
      validateRequestPasskeyOnlyUpdateSessionToken
    ),
    validateRequestRecoveryCodeGenerationSessionToken: validateRequest(
      "validateRequestRecoveryCodeGenerationSessionToken",
      validateRequestRecoveryCodeGenerationSessionToken
    ),
    validateRequestTwoFactorVerificationSessionToken: validateRequest(
      "validateRequestTwoFactorVerificationSessionToken",
      validateRequestTwoFactorVerificationSessionToken
    ),
    validateRequestTwoFactorRegistrationSessionToken: validateRequest(
      "validateRequestTwoFactorRegistrationSessionToken",
      validateRequestTwoFactorRegistrationSessionToken
    ),
    validateRequestTwoFactorDeletionSessionToken: validateRequest(
      "validateRequestTwoFactorDeletionSessionToken",
      validateRequestTwoFactorDeletionSessionToken
    ),
    startApplicationAction: async (request, { action, operationId = generateItemId() }) =>
      await runApplicationAction(
        "startApplicationAction",
        request,
        { action, operationId },
        startApplicationAction
      ),
    completeApplicationAction: (request, operation) =>
      runApplicationAction(
        "completeApplicationAction",
        request,
        operation,
        completeApplicationAction
      ),
    getUser: (userId) => run("getUser", getUser(shared, userId)),
    getUserAuthSessions: (userId) =>
      run("getUserAuthSessions", getUserAuthSessions(shared, userId)),
    getDeviceAuthSessions: validateRequest("getDeviceAuthSessions", getDeviceAuthSessions),
    deleteUserAuthSessions: (userId) =>
      run("deleteUserAuthSessions", deleteUserAuthSessions(shared, userId)),
    getUserPasskeys: (userId) => run("getUserPasskeys", getUserPasskeys(shared, userId)),
    getUserPasskeyCount: (userId) =>
      run("getUserPasskeyCount", getUserPasskeyCount(shared, userId)),
    getPasskey: (passkeyId) => run("getPasskey", getPasskey(shared, passkeyId)),
    getUserRecoveryCodeCount: (userId) =>
      run("getUserRecoveryCodeCount", getUserRecoveryCodeCount(shared, userId)),
    getUserTwoFactorMethods: (userId) =>
      run("getUserTwoFactorMethods", getUserTwoFactorMethods(shared, userId)),
    getUserOAuthAccounts: (userId) =>
      run("getUserOAuthAccounts", getUserOAuthAccounts(shared, userId)),
    getOAuthAccount: (oauthAccountId) =>
      run("getOAuthAccount", getOAuthAccount(shared, oauthAccountId)),
    getOAuthAccessToken: (oauthAccountId) =>
      run("getOAuthAccessToken", getOAuthAccessToken(shared, oauthAccountId)),
    getOAuthUser: (oauthAccountId) => run("getOAuthUser", getOAuthUser(shared, oauthAccountId)),
    getEmailCodeSigninSessionUserEmailAddress: (emailCodeSigninSessionId) =>
      run(
        "getEmailCodeSigninSessionUserEmailAddress",
        getEmailCodeSigninSessionUserEmailAddress(shared, emailCodeSigninSessionId)
      ),
    getIdentityVerificationSessionUserEmailAddress: (identityVerificationSessionId) =>
      run(
        "getIdentityVerificationSessionUserEmailAddress",
        getIdentityVerificationSessionUserEmailAddress(shared, identityVerificationSessionId)
      ),
    getPasswordResetUserEmailAddress: (passwordResetSessionId) =>
      run(
        "getPasswordResetUserEmailAddress",
        getPasswordResetUserEmailAddress(shared, passwordResetSessionId)
      ),
    getPhoneCodeSigninSessionUserPhoneNumber: (phoneCodeSigninSessionId) =>
      run(
        "getPhoneCodeSigninSessionUserPhoneNumber",
        getPhoneCodeSigninSessionUserPhoneNumber(shared, phoneCodeSigninSessionId)
      ),
    getIdentityVerificationSessionUserPhoneNumber: (identityVerificationSessionId) =>
      run(
        "getIdentityVerificationSessionUserPhoneNumber",
        getIdentityVerificationSessionUserPhoneNumber(shared, identityVerificationSessionId)
      ),
    getPasswordResetUserPhoneNumber: (passwordResetSessionId) =>
      run(
        "getPasswordResetUserPhoneNumber",
        getPasswordResetUserPhoneNumber(shared, passwordResetSessionId)
      ),
    getWebauthnAuthenticatorName,
    async createPasskeySigninAttempt() {
      // Outside of run, so the message reaches whoever is writing the call.
      if (!shared.authMethods.passkey) {
        throw new Error("createPasskeySigninAttempt needs the passkey option")
      }

      return await run("createPasskeySigninAttempt", createPasskeySigninAttempt(shared))
    }
  }
}
