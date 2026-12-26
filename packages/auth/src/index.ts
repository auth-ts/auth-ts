import type {
  CheckConfiguration,
  ClientCapabilities,
  ConfigurationProblem,
  OptionsParameter,
  UnknownOption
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
  type Session,
  type SessionInfo,
  deleteAllSessions,
  deleteUserSessions,
  getUserSessions,
  InvalidSessionTokenError,
  validateRequestSessionToken
} from "./session"
import {
  type JWKS,
  type SessionJWTInput,
  type SessionJWTValidation,
  checkJWKSOptions,
  resolveSessionJWTCall,
  checkSessionJWTOptions,
  createSessionJWT,
  getJWKS,
  InvalidSessionJWTError,
  validateSessionJWT,
  validateRequestSessionJWT,
  type ValidatedSession
} from "./session_jwt"
import { type DeviceSession, getDeviceSessions } from "./device_session"
import {
  type SessionDeletionSession,
  InvalidSessionDeletionSessionTokenError,
  validateRequestSessionDeletionSessionToken
} from "./session_deletion"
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
export type { CookieOptions, CookiesOptions, SetCookie } from "./cookies"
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
export type { PasswordValidationInfo, User, ValidatePassword } from "./user"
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
  type Session,
  type SessionInfo,
  InvalidSessionTokenError,
  type SessionOptions
} from "./session"
export {
  type JWKS,
  type PublicJWK,
  type SessionJWTInput,
  type SessionJWTValidation,
  InvalidSessionJWTError,
  type SessionJWTAlgorithm,
  type SessionJWTOptions,
  type ValidatedSession
} from "./session_jwt"
export type { DeviceSession } from "./device_session"
export {
  type SessionDeletionSession,
  InvalidSessionDeletionSessionTokenError
} from "./session_deletion"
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

type ApplicationActionName<Config> = Config extends {
  applicationActions?: infer Names extends readonly string[] | undefined
}
  ? NonNullable<Names>[number]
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
  /** Read the operation the user is verifying their identity for. Works during page loads. Check that sessionId is the current session's. */
  validateRequestApplicationActionSessionToken(request: Request): Promise<{
    applicationActionSession: ApplicationActionSession<TApplicationAction>
    applicationActionSessionToken: string
  }>
  validateRequestSessionDeletionSessionToken(request: Request): Promise<{
    sessionDeletionSession: SessionDeletionSession
    sessionDeletionSessionToken: string
  }>
  validateRequestSessionToken(request: Request): Promise<{ session: Session; sessionToken: string }>
  /**
   * The session of the user who sent the request. Doesn't read the database again until
   * `jwt.expirationTime` has passed, 5 minutes by default. Someone who was signed out from elsewhere
   * can pass for that long, so only use it to read data. Needs `jwt` and `setCookie`.
   */
  validateRequestSessionJWT(request: Request): Promise<ValidatedSession>
  /**
   * Creates a JWT with the session in it, for another service. The service accepts it until it ends,
   * even if the user signs out before that. Pass the session from `validateRequestSessionToken`. `jwt`
   * has the defaults, and every option can be replaced here.
   */
  createSessionJWT(session: Session, input?: SessionJWTInput): Promise<string>
  /**
   * Checks a JWT from `createSessionJWT` and returns the session, without reading the database.
   * `jwt` has the defaults, and every option can be replaced here.
   */
  validateSessionJWT(jwt: string, options?: SessionJWTValidation): Promise<ValidatedSession>
  /**
   * The public keys that `/api/auth/jwks.json` has, to serve them from somewhere else. Needs
   * `jwt` with `ES256`, `EdDSA` or `RS256`.
   */
  getJWKS(): Promise<JWKS>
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
  getUserSessions(userId: string): Promise<SessionInfo[]>
  /** The accounts signed in on this browser, the active one first. */
  getDeviceSessions(request: Request): Promise<DeviceSession[]>
  /** Signs a user out everywhere. Check that the caller is allowed to first. */
  deleteUserSessions(userId: string): Promise<void>
  /** Signs every user out everywhere. Check that the caller is allowed to first. */
  deleteAllSessions(): Promise<void>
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
  InvalidSessionDeletionSessionTokenError,
  InvalidSessionJWTError,
  InvalidSessionTokenError,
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
type InferredProviders = Record<string, OAuthProvider | undefined>
type InferredOptions<Options = AuthOptions> = Options extends unknown
  ? { [K in keyof Options]: K extends "oauth" ? InferredProviders | undefined : Options[K] }
  : never

type ProviderUser<Providers extends InferredProviders> = Providers extends unknown
  ? Awaited<ReturnType<NonNullable<Providers[keyof Providers]>["getUser"]>>
  : never

/** Configure authentication. Pass `typeof auth` to createAuthClient to narrow action suggestions. */
export function createAuth<
  TOAuthProviders extends InferredProviders = Record<string, OAuthProvider>,
  const Config extends InferredOptions = AuthOptions,
  InferredKeys extends keyof AuthOptions = never
>(
  // An option that auth.ts doesn't have is compared without Config, so a typo in a literal is refused. A
  // variable can have the app's own, and Config is still inferred from it for the return type.
  options: (unknown extends CheckConfiguration<
    [InferredKeys] extends [never] ? never : UnknownOption<Config>
  >
    ? OptionsParameter<Config, TOAuthProviders, InferredKeys>
    : OptionsParameter<Config, TOAuthProviders, InferredKeys, {}>) &
    CheckConfiguration<ConfigurationProblem<Config>>
): Auth<ProviderUser<TOAuthProviders>, ApplicationActionName<Config>> & ClientCapabilities<Config>

// Keep accepting widened options objects and callers that specify the providers explicitly.
export function createAuth<
  TOAuthProviders extends InferredProviders = Record<string, OAuthProvider>,
  Config extends InferredOptions = AuthOptions,
  InferredKeys extends keyof AuthOptions = never
>(
  // Config is only in the branch for an error, so options it doesn't know are still refused.
  options: unknown extends CheckConfiguration<ConfigurationProblem<Config>>
    ? OptionsParameter<Config, TOAuthProviders, InferredKeys, {}>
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
    validateRequestSessionDeletionSessionToken: validateRequest(
      "validateRequestSessionDeletionSessionToken",
      validateRequestSessionDeletionSessionToken
    ),
    validateRequestSessionToken: validateRequest(
      "validateRequestSessionToken",
      validateRequestSessionToken
    ),
    async validateRequestSessionJWT(request) {
      // Outside of run, so the message reaches whoever is writing the call.
      checkSessionJWTOptions(shared)
      return await validateRequest("validateRequestSessionJWT", validateRequestSessionJWT)(request)
    },
    async createSessionJWT(session, input) {
      const call = resolveSessionJWTCall("createSessionJWT", shared, input)
      return await run("createSessionJWT", createSessionJWT(call, session, input))
    },
    async validateSessionJWT(jwt, options) {
      const call = resolveSessionJWTCall("validateSessionJWT", shared, options)
      return await run("validateSessionJWT", validateSessionJWT(call, jwt))
    },
    async getJWKS() {
      checkJWKSOptions(shared)
      return await run("getJWKS", getJWKS(shared))
    },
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
    getUserSessions: (userId) => run("getUserSessions", getUserSessions(shared, userId)),
    getDeviceSessions: validateRequest("getDeviceSessions", getDeviceSessions),
    deleteUserSessions: (userId) => run("deleteUserSessions", deleteUserSessions(shared, userId)),
    deleteAllSessions: () => run("deleteAllSessions", deleteAllSessions(shared)),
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
