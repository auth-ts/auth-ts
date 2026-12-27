import {
  type FieldOf,
  fields,
  select,
  codeStatus,
  type AccountDeletionSession,
  type AccountRecoverySession,
  type ApplicationActionSession,
  type EmailAddressUpdateSession,
  type EmailCodeSigninSession,
  type IdentityVerificationSession,
  type OAuthAccountConnectionSession,
  type OAuthAccountDisconnectionSession,
  type OAuthSigninSession,
  type Passkey,
  type PasskeyDeletionSession,
  type PasskeyOnlyUpdateSession,
  type PasskeyRegistrationSession,
  type PasswordResetSession,
  type PasswordUpdateSession,
  type PhoneCodeSigninSession,
  type PhoneNumberUpdateSession,
  type RecoveryCodeGenerationSession,
  type Session,
  type SessionDeletionSession,
  type SignupSession,
  type TwoFactorDeletionSession,
  type TwoFactorRegistrationSession,
  type TwoFactorVerificationSession,
  type User,
  type UsernameUpdateSession
} from "./public_results"
import type {
  CheckConfiguration,
  ClientCapabilities,
  ConfigurationProblem,
  Field,
  IfTypeParameter,
  OnlyTypeParameter,
  OptionsParameter,
  UnknownOption
} from "./client_types"
import type { MethodName, PickMethods } from "./method_types"
import {
  InvalidAccountDeletionSessionTokenError,
  validateRequestAccountDeletionSessionToken
} from "./account_deletion"
import {
  type ApplicationAction,
  type ApplicationActionResult,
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
  InvalidSessionDeletionSessionTokenError,
  validateRequestSessionDeletionSessionToken
} from "./session_deletion"
import {
  InvalidEmailAddressUpdateSessionTokenError,
  validateRequestEmailAddressUpdateSessionToken
} from "./email_address_update"
import {
  InvalidEmailCodeSigninSessionTokenError,
  validateRequestEmailCodeSigninSessionToken,
  getEmailCodeSigninSessionUserEmailAddress
} from "./email_code_signin"
import type { EmailAddressOptions, IdentityVerificationEmailOptions } from "./emails"
import { ItemNotFoundError } from "./errors"
import {
  InvalidIdentityVerificationSessionTokenError,
  validateRequestIdentityVerificationSessionToken,
  getIdentityVerificationSessionUserEmailAddress
} from "./identity_verification"
import { getIdentityVerificationSessionUserPhoneNumber } from "./identity_verification_phone"
import { logRouteInternalError } from "./logging"
import { getPasskey, getUserPasskeyCount, getUserPasskeys } from "./passkey"
import {
  InvalidPasskeyDeletionSessionTokenError,
  validateRequestPasskeyDeletionSessionToken
} from "./passkey_deletion"
import {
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
  InvalidOAuthAccountConnectionSessionTokenError,
  validateRequestOAuthAccountConnectionSessionToken
} from "./oauth_account_connection"
import {
  InvalidOAuthAccountDisconnectionSessionTokenError,
  validateRequestOAuthAccountDisconnectionSessionToken
} from "./oauth_account_disconnection"
import {
  InvalidOAuthSigninSessionTokenError,
  validateRequestOAuthSigninSessionToken
} from "./oauth_signin"
import {
  InvalidPasswordResetTokenError,
  validateRequestPasswordResetToken,
  getPasswordResetUserEmailAddress,
  getPasswordResetUserPhoneNumber
} from "./password_reset"
import {
  InvalidPasswordUpdateSessionTokenError,
  validateRequestPasswordUpdateSessionToken
} from "./password_update"
import type { OAuthProvider, OAuthUser } from "./oauth"
import {
  InvalidPhoneCodeSigninSessionTokenError,
  validateRequestPhoneCodeSigninSessionToken,
  getPhoneCodeSigninSessionUserPhoneNumber
} from "./phone_code_signin"
import {
  InvalidPhoneNumberUpdateSessionTokenError,
  validateRequestPhoneNumberUpdateSessionToken
} from "./phone_number_update"
import type { IdentityVerificationPhoneOptions, PhoneNumberOptions } from "./phone_messages"
import {
  InvalidAccountRecoverySessionTokenError,
  validateRequestAccountRecoverySessionToken
} from "./account_recovery"
import {
  InvalidUsernameUpdateSessionTokenError,
  validateRequestUsernameUpdateSessionToken
} from "./username_update"
import {
  InvalidPasskeyOnlyUpdateSessionTokenError,
  validateRequestPasskeyOnlyUpdateSessionToken
} from "./passkey_only_update"
import {
  InvalidRecoveryCodeGenerationSessionTokenError,
  validateRequestRecoveryCodeGenerationSessionToken
} from "./recovery_code_generation"
import {
  InvalidTwoFactorVerificationSessionTokenError,
  validateRequestTwoFactorVerificationSessionToken
} from "./two_factor_verification"
import {
  InvalidTwoFactorRegistrationSessionTokenError,
  validateRequestTwoFactorRegistrationSessionToken
} from "./two_factor_registration"
import {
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
import { InvalidSignupSessionTokenError, validateRequestSignupSessionToken } from "./signup"
import { getUser } from "./user"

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
export type { PasskeySigninAttempt } from "./passkey_signin"
export type { RateLimitConfig } from "./ratelimit"
export type { TOTPOptions, TwoFactorMethod } from "./two_factor_options"
export type { PasswordValidationInfo, ValidatePassword } from "./user"
export { ItemNotFoundError } from "./errors"
export { InvalidAccountDeletionSessionTokenError } from "./account_deletion"
export {
  type ApplicationAction,
  type ApplicationActionResult,
  type ApplicationActionStart,
  type ApplicationActionStartResult,
  IdentityNotVerifiedError,
  InvalidApplicationActionSessionTokenError
} from "./application_action"
export { type SessionInfo, InvalidSessionTokenError, type SessionOptions } from "./session"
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
export { InvalidSessionDeletionSessionTokenError } from "./session_deletion"
export { InvalidEmailAddressUpdateSessionTokenError } from "./email_address_update"
export { InvalidEmailCodeSigninSessionTokenError } from "./email_code_signin"
export { InvalidIdentityVerificationSessionTokenError } from "./identity_verification"
export { InvalidOAuthAccountConnectionSessionTokenError } from "./oauth_account_connection"
export { InvalidOAuthAccountDisconnectionSessionTokenError } from "./oauth_account_disconnection"
export { InvalidOAuthSigninSessionTokenError } from "./oauth_signin"
export { InvalidPasskeyDeletionSessionTokenError } from "./passkey_deletion"
export { InvalidPasskeyRegistrationSessionTokenError } from "./passkey_registration"
export { InvalidPasswordResetTokenError } from "./password_reset"
export { InvalidPasswordUpdateSessionTokenError } from "./password_update"
export { InvalidPhoneCodeSigninSessionTokenError } from "./phone_code_signin"
export { InvalidPhoneNumberUpdateSessionTokenError } from "./phone_number_update"
export { InvalidAccountRecoverySessionTokenError } from "./account_recovery"
export { InvalidUsernameUpdateSessionTokenError } from "./username_update"
export { InvalidPasskeyOnlyUpdateSessionTokenError } from "./passkey_only_update"
export { InvalidRecoveryCodeGenerationSessionTokenError } from "./recovery_code_generation"
export { InvalidTwoFactorVerificationSessionTokenError } from "./two_factor_verification"
export { InvalidTwoFactorRegistrationSessionTokenError } from "./two_factor_registration"
export { InvalidTwoFactorDeletionSessionTokenError } from "./two_factor_deletion"
export { type SignupInfo, InvalidSignupSessionTokenError } from "./signup"

export type {
  AccountDeletionSession,
  AccountRecoverySession,
  ApplicationActionSession,
  EmailAddressUpdateSession,
  EmailCodeSigninSession,
  IdentityVerificationSession,
  OAuthAccountConnectionSession,
  OAuthAccountDisconnectionSession,
  OAuthSigninSession,
  Passkey,
  PasskeyDeletionSession,
  PasskeyOnlyUpdateSession,
  PasskeyRegistrationSession,
  PasswordResetSession,
  PasswordUpdateSession,
  PhoneCodeSigninSession,
  PhoneNumberUpdateSession,
  RecoveryCodeGenerationSession,
  Session,
  SessionDeletionSession,
  SignupSession,
  TwoFactorDeletionSession,
  TwoFactorRegistrationSession,
  TwoFactorVerificationSession,
  User,
  UsernameUpdateSession
} from "./public_results"

type ApplicationActionName<Config> = Config extends {
  applicationActions?: infer Names extends readonly string[] | undefined
}
  ? NonNullable<Names>[number]
  : never

export interface Auth<
  TOAuthUser extends OAuthUser = OAuthUser,
  TApplicationAction extends string = string
> {
  /**
   * Answers every request to `/api/auth`, or your `basePath`: the actions that `sendAction` calls
   * and the redirects from OAuth providers. Mount it for every method on a catch-all route, such as
   * `ANY: auth.handleRequest` in TanStack Start.
   */
  handleRequest(context: { request: Request }): Promise<Response>
  /**
   * Deletes expired sessions, verifications and rate limits. Nothing calls it for you, so run it
   * once a day from a scheduler. It rejects if it fails, so the scheduler can report it.
   */
  cleanDatabase(): Promise<void>

  /**
   * The account deletion that `start_account_deletion` began, for the pages where the user enters
   * their password and confirms. Check that `sessionId` is the current session's. Ask them to
   * confirm once `identityVerified` is true. Throws `InvalidAccountDeletionSessionTokenError` if
   * there is none.
   */
  validateRequestAccountDeletionSessionToken(request: Request): Promise<{
    accountDeletionSession: AccountDeletionSession
    accountDeletionSessionToken: string
  }>
  /** Read the operation the user is verifying their identity for. Works during page loads. Check that sessionId is the current session's. */
  validateRequestApplicationActionSessionToken(request: Request): Promise<{
    applicationActionSession: ApplicationActionSession<TApplicationAction>
    applicationActionSessionToken: string
  }>
  /**
   * The sign-out of other devices that `start_session_deletion` began, for the pages where the user
   * enters their password and confirms. It isn't the user's own session, which is
   * `validateRequestSessionToken`. `targetSessionId` is the device to sign out, or null with
   * `allOtherDevices`. Check that `sessionId` is the current session's. Once `identityVerified` is
   * true, pass its `id` to `confirm_session_deletion`. Throws
   * `InvalidSessionDeletionSessionTokenError` if there is none.
   */
  validateRequestSessionDeletionSessionToken(request: Request): Promise<{
    sessionDeletionSession: SessionDeletionSession
    sessionDeletionSessionToken: string
  }>
  /**
   * The session of the user who sent the request. Call it first in every loader and server function
   * that needs a signed-in user, with the current request, such as `getRequest()` in TanStack
   * Start. Then pass `session.userId` to `getUser`. Throws `InvalidSessionTokenError` if nobody is
   * signed in, so send them to your sign-in page. Keep `sessionToken` on the server.
   */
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
  /**
   * The change that `start_email_address_update` began, for the pages where the user enters their
   * password, the new email address and its code. `newEmailAddress` is null until they enter one.
   * Check that `sessionId` is the current session's. Throws
   * `InvalidEmailAddressUpdateSessionTokenError` if there is none.
   */
  validateRequestEmailAddressUpdateSessionToken(request: Request): Promise<{
    emailAddressUpdateSession: EmailAddressUpdateSession
    emailAddressUpdateSessionToken: string
  }>
  /**
   * The sign-in that `start_email_code_signin` began, for the page where the user enters the code.
   * They aren't signed in yet. To show where the code went, pass its `id` to
   * `getEmailCodeSigninSessionUserEmailAddress`. Throws `InvalidEmailCodeSigninSessionTokenError`
   * if there is none.
   */
  validateRequestEmailCodeSigninSessionToken(request: Request): Promise<{
    emailCodeSigninSession: EmailCodeSigninSession
    emailCodeSigninSessionToken: string
  }>
  /**
   * The change that `start_phone_number_update` began, for the pages where the user enters their
   * password, the new phone number and its code. `newPhoneNumber` is null until they enter one.
   * Check that `sessionId` is the current session's. Throws
   * `InvalidPhoneNumberUpdateSessionTokenError` if there is none.
   */
  validateRequestPhoneNumberUpdateSessionToken(request: Request): Promise<{
    phoneNumberUpdateSession: PhoneNumberUpdateSession
    phoneNumberUpdateSessionToken: string
  }>
  /**
   * The sign-in that `start_phone_code_signin` began, for the page where the user enters the code.
   * They aren't signed in yet. To show where the code went, pass its `id` to
   * `getPhoneCodeSigninSessionUserPhoneNumber`. Throws `InvalidPhoneCodeSigninSessionTokenError` if
   * there is none.
   */
  validateRequestPhoneCodeSigninSessionToken(request: Request): Promise<{
    phoneCodeSigninSession: PhoneCodeSigninSession
    phoneCodeSigninSessionToken: string
  }>
  /**
   * The identity check before a sensitive change, for the page where the user confirms it's them.
   * `verifyingAction` is the change to continue with afterwards. With two-step verification,
   * `userPasswordVerified` and `twoFactorMethods` say which step is next. Check that `sessionId` is
   * the current session's. Throws `InvalidIdentityVerificationSessionTokenError` if there is none.
   */
  validateRequestIdentityVerificationSessionToken(request: Request): Promise<{
    identityVerificationSession: IdentityVerificationSession
    identityVerificationSessionToken: string
  }>
  /**
   * The connection that `start_oauth_account_connection` began, for the page that sends the user to
   * the `provider`. Check that `sessionId` is the current session's. Once `identityVerified` is
   * true, call `issue_oauth_account_connection_authorization_url`. Throws
   * `InvalidOAuthAccountConnectionSessionTokenError` if there is none.
   */
  validateRequestOAuthAccountConnectionSessionToken(request: Request): Promise<{
    oauthAccountConnectionSession: OAuthAccountConnectionSession
    oauthAccountConnectionSessionToken: string
  }>
  /**
   * The disconnection that `start_oauth_account_disconnection` began, for the page where the user
   * confirms. To show the account, pass `oauthAccountId` to `getOAuthAccount`. Check that
   * `sessionId` is the current session's. Ask them to confirm once `identityVerified` is true.
   * Throws `InvalidOAuthAccountDisconnectionSessionTokenError` if there is none.
   */
  validateRequestOAuthAccountDisconnectionSessionToken(request: Request): Promise<{
    oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession
    oauthAccountDisconnectionSessionToken: string
  }>
  /**
   * The sign-in that `start_oauth_signin` began, while the user is at the provider. `handleRequest`
   * finishes it when they come back, so most apps don't need this. Throws
   * `InvalidOAuthSigninSessionTokenError` if there is none.
   */
  validateRequestOAuthSigninSessionToken(
    request: Request
  ): Promise<{ oauthSigninSession: OAuthSigninSession; oauthSigninSessionToken: string }>
  /**
   * The deletion that `start_passkey_deletion` began, for the page where the user confirms. To show
   * the passkey's name, pass `passkeyId` to `getPasskey`. Check that `sessionId` is the current
   * session's. Ask them to confirm once `identityVerified` is true. Throws
   * `InvalidPasskeyDeletionSessionTokenError` if there is none.
   */
  validateRequestPasskeyDeletionSessionToken(request: Request): Promise<{
    passkeyDeletionSession: PasskeyDeletionSession
    passkeyDeletionSessionToken: string
  }>
  /**
   * The registration that `start_passkey_registration` began, for the pages where a signed-in user
   * creates a passkey and names it. The browser prompt needs `passkeyRegistrationChallenge`. Check
   * that `sessionId` is the current session's. Continue once `identityVerified` is true. Throws
   * `InvalidPasskeyRegistrationSessionTokenError` if there is none.
   */
  validateRequestPasskeyRegistrationSessionToken(request: Request): Promise<{
    passkeyRegistrationSession: PasskeyRegistrationSession
    passkeyRegistrationSessionToken: string
  }>
  /**
   * The reset that `start_password_reset` began, for the pages where the user enters the code and a
   * new password. They aren't signed in. Ask for the new password once `identityVerified` is true,
   * and also `twoFactorVerified` if the user has two-step verification. If `startedWithUsername` is
   * true, don't show where the code went. Throws `InvalidPasswordResetTokenError` if there is none.
   */
  validateRequestPasswordResetToken(
    request: Request
  ): Promise<{ passwordResetSession: PasswordResetSession; passwordResetSessionToken: string }>
  /**
   * The change that `start_password_update` began, for the pages where a signed-in user enters
   * their current password and a new one. `initialPassword` is true if they had none. Check that
   * `sessionId` is the current session's. Ask for the new one once `identityVerified` is true.
   * Throws `InvalidPasswordUpdateSessionTokenError` if there is none.
   */
  validateRequestPasswordUpdateSessionToken(
    request: Request
  ): Promise<{ passwordUpdateSession: PasswordUpdateSession; passwordUpdateSessionToken: string }>
  /**
   * The sign-up that `start_signup` began, for the pages where someone enters the code and then
   * sets a password or passkey, if your app has them. There's no user yet. It has an `emailAddress`
   * or a `phoneNumber`, and `emailAddressVerified` or `phoneNumberVerified` says whether the code
   * was right. Throws `InvalidSignupSessionTokenError` if there is none.
   */
  validateRequestSignupSessionToken(
    request: Request
  ): Promise<{ signupSession: SignupSession; signupSessionToken: string }>
  /**
   * The recovery that `start_account_recovery` began with a recovery code, for the pages where the
   * user creates a new passkey and names it. They aren't signed in yet. Ask for the name once
   * `passkeyVerified` is true. Throws `InvalidAccountRecoverySessionTokenError` if there is none.
   */
  validateRequestAccountRecoverySessionToken(request: Request): Promise<{
    accountRecoverySession: AccountRecoverySession
    accountRecoverySessionToken: string
  }>
  /**
   * The change that `start_username_update` began, for the pages where the user enters their
   * password and a new username. Check that `sessionId` is the current session's. Ask for the
   * username once `identityVerified` is true. Throws `InvalidUsernameUpdateSessionTokenError` if
   * there is none.
   */
  validateRequestUsernameUpdateSessionToken(request: Request): Promise<{
    usernameUpdateSession: UsernameUpdateSession
    usernameUpdateSessionToken: string
  }>
  /**
   * The change that `start_passkey_only_update` began, for the page where the user confirms.
   * `passkeyOnly` says whether it turns passkey-only sign-in on or off. Check that `sessionId` is
   * the current session's. Ask them to confirm once `identityVerified` is true. Throws
   * `InvalidPasskeyOnlyUpdateSessionTokenError` if there is none.
   */
  validateRequestPasskeyOnlyUpdateSessionToken(request: Request): Promise<{
    passkeyOnlyUpdateSession: PasskeyOnlyUpdateSession
    passkeyOnlyUpdateSessionToken: string
  }>
  /**
   * What `start_recovery_code_generation` began, for the page where the user makes new recovery
   * codes. Check that `sessionId` is the current session's. Offer it once `identityVerified` is
   * true. Throws `InvalidRecoveryCodeGenerationSessionTokenError` if there is none.
   */
  validateRequestRecoveryCodeGenerationSessionToken(request: Request): Promise<{
    recoveryCodeGenerationSession: RecoveryCodeGenerationSession
    recoveryCodeGenerationSessionToken: string
  }>
  /**
   * The second step after a password sign-in or a password reset code, for the page where the user
   * enters it. `verifyingAction` says which of the two. Offer the `twoFactorMethods`, or only a
   * recovery code if there are none. They aren't signed in yet. Throws
   * `InvalidTwoFactorVerificationSessionTokenError` if there is none.
   */
  validateRequestTwoFactorVerificationSessionToken(request: Request): Promise<{
    twoFactorVerificationSession: TwoFactorVerificationSession
    twoFactorVerificationSessionToken: string
  }>
  /**
   * The setup that `start_two_factor_registration` began, for the pages where the user adds an
   * authenticator app, email codes or text codes. Check that `sessionId` is the current session's.
   * Continue once `identityVerified` is true. Throws
   * `InvalidTwoFactorRegistrationSessionTokenError` if there is none.
   */
  validateRequestTwoFactorRegistrationSessionToken(request: Request): Promise<{
    twoFactorRegistrationSession: TwoFactorRegistrationSession
    twoFactorRegistrationSessionToken: string
  }>
  /**
   * The removal that `start_two_factor_deletion` began, for the page where the user confirms. It
   * removes `twoFactorMethod`, and turns off two-step verification if `lastTwoFactorMethod` is
   * true. Check that `sessionId` is the current session's. Ask them to confirm once
   * `identityVerified` is true. Throws `InvalidTwoFactorDeletionSessionTokenError` if there is
   * none.
   */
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

  /**
   * Reads a user by ID, such as `session.userId` from `validateRequestSessionToken`. Only return
   * the fields your page needs. `hasPassword` says whether they have a password. `emailAddress`,
   * `phoneNumber`, `username`, `name` and `picture` can be null. Throws `ItemNotFoundError` if
   * there's no such user.
   */
  getUser(userId: string): Promise<User>
  /**
   * Where a user is signed in, last used first, to list their devices. Pass `session.userId` from
   * `validateRequestSessionToken`. It has no secrets. The list includes the current session, so
   * compare each `id` with `session.id`. Sign out the current one with `sign_out`, and only the
   * others with `start_session_deletion`, which refuses the current one.
   */
  getUserSessions(userId: string): Promise<SessionInfo[]>
  /** The accounts signed in on this browser, the active one first. */
  getDeviceSessions(request: Request): Promise<DeviceSession[]>
  /** Signs a user out everywhere. Check that the caller is allowed to first. */
  deleteUserSessions(userId: string): Promise<void>
  /** Signs every user out everywhere. Check that the caller is allowed to first. */
  deleteAllSessions(): Promise<void>
  /** Empty without the `passkey` option. */
  getUserPasskeys(userId: string): Promise<Passkey[]>
  /**
   * How many passkeys a user has, to decide whether to offer adding one or verifying with one. 0
   * without the `passkey` option.
   */
  getUserPasskeyCount(userId: string): Promise<number>
  /**
   * Reads a passkey by ID, to show its name before the user renames or deletes it. Check that its
   * `userId` is the current user's. Throws `ItemNotFoundError` if there's no such passkey.
   */
  getPasskey(passkeyId: string): Promise<Passkey>
  /** 0 without `passkey.allowPasskeyOnly` and `password.twoFactor`. */
  getUserRecoveryCodeCount(userId: string): Promise<number>
  /** What the user set up for two-step verification, even if you no longer offer it. Empty when it's off. */
  getUserTwoFactorMethods(userId: string): Promise<TwoFactorMethod[]>
  /** Empty without the `oauth` option. */
  getUserOAuthAccounts(userId: string): Promise<OAuthAccount[]>
  /**
   * Reads a connected account by ID, to show its `provider` and `label` before the user disconnects
   * it. Check that its `userId` is the current user's. Throws `ItemNotFoundError` if there's no
   * such account.
   */
  getOAuthAccount(oauthAccountId: string): Promise<OAuthAccount>
  /**
   * An access token to call the provider's API for a user. Takes an ID from `getUserOAuthAccounts`,
   * and refreshes the token when it's about to expire. Keep it on the server. Throws
   * `InvalidOAuthAccessTokenError` if the user has to sign in with the provider again.
   */
  getOAuthAccessToken(oauthAccountId: string): Promise<string>
  /**
   * Asks the provider for the user's current details, with an ID from `getUserOAuthAccounts`. Saves
   * the new label, and the name and picture if the user has none. Fields you added in the
   * provider's `getUser` are returned, but never saved. Throws `InvalidOAuthAccessTokenError` if
   * the user has to sign in with the provider again.
   */
  getOAuthUser(oauthAccountId: string): Promise<TOAuthUser>
  /**
   * Where the code of an email sign-in went, to show it on the page that asks for the code. Pass
   * the `id` from `validateRequestEmailCodeSigninSessionToken`. Throws `ItemNotFoundError` if it's
   * gone.
   */
  getEmailCodeSigninSessionUserEmailAddress(emailCodeSigninSessionId: string): Promise<string>
  /**
   * Where the emailed code of an identity check goes, to show it on the page that asks for the
   * code. Pass the `id` from `validateRequestIdentityVerificationSessionToken`. Throws
   * `ItemNotFoundError` if the check is gone or the user has no email address.
   */
  getIdentityVerificationSessionUserEmailAddress(
    identityVerificationSessionId: string
  ): Promise<string>
  /**
   * Where the code of a password reset by email went, to show it on the page that asks for the
   * code. Pass the `id` from `validateRequestPasswordResetToken`. Don't show it if
   * `startedWithUsername` is true. Throws `ItemNotFoundError` if it's gone.
   */
  getPasswordResetUserEmailAddress(passwordResetSessionId: string): Promise<string>
  /**
   * Where the code of a text message sign-in went, to show it on the page that asks for the code.
   * Pass the `id` from `validateRequestPhoneCodeSigninSessionToken`. Throws `ItemNotFoundError` if
   * it's gone.
   */
  getPhoneCodeSigninSessionUserPhoneNumber(phoneCodeSigninSessionId: string): Promise<string>
  /**
   * Where the texted code of an identity check goes, to show it on the page that asks for the code.
   * Pass the `id` from `validateRequestIdentityVerificationSessionToken`. Throws
   * `ItemNotFoundError` if the check is gone or the user has no phone number.
   */
  getIdentityVerificationSessionUserPhoneNumber(
    identityVerificationSessionId: string
  ): Promise<string>
  /**
   * Where the code of a password reset by text went, to show it on the page that asks for the code.
   * Pass the `id` from `validateRequestPasswordResetToken`. Don't show it if `startedWithUsername`
   * is true. Throws `ItemNotFoundError` if it's gone.
   */
  getPasswordResetUserPhoneNumber(passwordResetSessionId: string): Promise<string>
  /**
   * Suggests a name for a new passkey, such as the password manager that made it. Pass
   * `passkeyWebauthnAuthenticatorId` from the sign-up, passkey registration or account recovery
   * session. Null if it isn't a known one.
   */
  getWebauthnAuthenticatorName(authenticatorId: Uint8Array): string | null
  /** Needs the `passkey` option. */
  createPasskeySigninAttempt(): Promise<PasskeySigninAttempt>
}

type ConfiguredUser<Config> = ProviderUser<Extract<Field<Config, "oauth">, InferredProviders>>
// A function whose own type parameter is the options can name any action.
type ConfiguredAction<Config> = IfTypeParameter<Config, string, ApplicationActionName<Config>>

/** The methods of `Auth` for what these options can turn on. Without `TOAuthUser`, it's from the options. */
export type ConfiguredAuth<Config, TOAuthUser extends OAuthUser = never> = PickMethods<
  Auth<
    [TOAuthUser] extends [never] ? ConfiguredUser<Config> : TOAuthUser,
    ConfiguredAction<Config>
  >,
  MethodName<Config>
> &
  ClientCapabilities<Config>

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

// Without this, TypeScript can't infer the options when sendIdentityVerificationEmailCode or
// sendIdentityVerificationPhoneCode is missing, so ConfigurationProblem couldn't say so.
type InferredSenders<Senders> = Senders extends IdentityVerificationEmailOptions
  ? EmailAddressOptions & Partial<IdentityVerificationEmailOptions>
  : Senders extends IdentityVerificationPhoneOptions
    ? PhoneNumberOptions & Partial<IdentityVerificationPhoneOptions>
    : Senders

// TypeScript adds the keys of the other side to flag ? { google } : { github }, as undefined.
type InferredProviders = Record<string, OAuthProvider | undefined>
type InferredOptions<Options = AuthOptions> = Options extends unknown
  ? {
      [K in keyof Options]: K extends "oauth"
        ? InferredProviders | undefined
        : InferredSenders<Options[K]>
    }
  : never

type ProviderUser<Providers extends InferredProviders> = Providers extends unknown
  ? Awaited<ReturnType<NonNullable<Providers[keyof Providers]>["getUser"]>>
  : never

// For a function whose own type parameter is the options, so its caller gets the methods for theirs. It
// only has Config, so a call that names the providers never gets here. It has to be the first, because
// the next one takes these calls too with exactOptionalPropertyTypes, without the provider's user.
export function createAuth<Config extends AuthOptions>(
  options: Config & OnlyTypeParameter<Config>
): ConfiguredAuth<Config>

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
    CheckConfiguration<ConfigurationProblem<Config, InferredOptions>>
): ConfiguredAuth<Config, ProviderUser<TOAuthProviders>>

// Keep accepting widened options objects and callers that specify the providers explicitly.
export function createAuth<
  TOAuthProviders extends InferredProviders = Record<string, OAuthProvider>,
  Config extends InferredOptions = AuthOptions,
  InferredKeys extends keyof AuthOptions = never
>(
  // Config is only in the branch for an error, so options it doesn't know are still refused.
  options: unknown extends CheckConfiguration<ConfigurationProblem<Config, InferredOptions>>
    ? OptionsParameter<Config, TOAuthProviders, InferredKeys, {}>
    : Config & ConfigurationProblem<Config, InferredOptions>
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

  // Each validator returns the original token alongside the session for the app.
  type SessionResult<K extends string, S> = Record<K, S> & Record<`${K}Token`, string>

  function validateSessionRequest<
    K extends keyof typeof fields,
    T extends SessionResult<K, Record<FieldOf<K>, unknown>>,
    Extra extends object = {}
  >(
    name: string,
    validate: (server: Server, request: Request) => Promise<T>,
    key: K,
    extra?: (record: T[K]) => Extra
  ) {
    return validateRequest(name, async (server, request) => {
      const result = await validate(server, request)
      const token = `${key}Token` as const
      const record = result[key]
      const session = select<T[K], FieldOf<K>>(record, fields[key])
      return {
        [key]: extra ? { ...session, ...extra(record) } : session,
        [token]: result[token]
      } as SessionResult<K, typeof session & Extra>
    })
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
    validateRequestAccountDeletionSessionToken: validateSessionRequest(
      "validateRequestAccountDeletionSessionToken",
      validateRequestAccountDeletionSessionToken,
      "accountDeletionSession"
    ),
    validateRequestApplicationActionSessionToken: validateSessionRequest(
      "validateRequestApplicationActionSessionToken",
      validateRequestApplicationActionSessionToken,
      "applicationActionSession"
    ),
    validateRequestSessionDeletionSessionToken: validateSessionRequest(
      "validateRequestSessionDeletionSessionToken",
      validateRequestSessionDeletionSessionToken,
      "sessionDeletionSession"
    ),
    validateRequestSessionToken: validateSessionRequest(
      "validateRequestSessionToken",
      validateRequestSessionToken,
      "session"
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
    validateRequestEmailAddressUpdateSessionToken: validateSessionRequest(
      "validateRequestEmailAddressUpdateSessionToken",
      validateRequestEmailAddressUpdateSessionToken,
      "emailAddressUpdateSession"
    ),
    validateRequestEmailCodeSigninSessionToken: validateSessionRequest(
      "validateRequestEmailCodeSigninSessionToken",
      validateRequestEmailCodeSigninSessionToken,
      "emailCodeSigninSession"
    ),
    validateRequestPhoneNumberUpdateSessionToken: validateSessionRequest(
      "validateRequestPhoneNumberUpdateSessionToken",
      validateRequestPhoneNumberUpdateSessionToken,
      "phoneNumberUpdateSession"
    ),
    validateRequestPhoneCodeSigninSessionToken: validateSessionRequest(
      "validateRequestPhoneCodeSigninSessionToken",
      validateRequestPhoneCodeSigninSessionToken,
      "phoneCodeSigninSession"
    ),
    validateRequestIdentityVerificationSessionToken: validateSessionRequest(
      "validateRequestIdentityVerificationSessionToken",
      validateRequestIdentityVerificationSessionToken,
      "identityVerificationSession",
      codeStatus
    ),
    validateRequestOAuthAccountConnectionSessionToken: validateSessionRequest(
      "validateRequestOAuthAccountConnectionSessionToken",
      validateRequestOAuthAccountConnectionSessionToken,
      "oauthAccountConnectionSession"
    ),
    validateRequestOAuthAccountDisconnectionSessionToken: validateSessionRequest(
      "validateRequestOAuthAccountDisconnectionSessionToken",
      validateRequestOAuthAccountDisconnectionSessionToken,
      "oauthAccountDisconnectionSession"
    ),
    validateRequestOAuthSigninSessionToken: validateSessionRequest(
      "validateRequestOAuthSigninSessionToken",
      validateRequestOAuthSigninSessionToken,
      "oauthSigninSession"
    ),
    validateRequestPasskeyDeletionSessionToken: validateSessionRequest(
      "validateRequestPasskeyDeletionSessionToken",
      validateRequestPasskeyDeletionSessionToken,
      "passkeyDeletionSession"
    ),
    validateRequestPasskeyRegistrationSessionToken: validateSessionRequest(
      "validateRequestPasskeyRegistrationSessionToken",
      validateRequestPasskeyRegistrationSessionToken,
      "passkeyRegistrationSession"
    ),
    validateRequestPasswordResetToken: validateSessionRequest(
      "validateRequestPasswordResetToken",
      validateRequestPasswordResetToken,
      "passwordResetSession",
      codeStatus
    ),
    validateRequestPasswordUpdateSessionToken: validateSessionRequest(
      "validateRequestPasswordUpdateSessionToken",
      validateRequestPasswordUpdateSessionToken,
      "passwordUpdateSession"
    ),
    validateRequestSignupSessionToken: validateSessionRequest(
      "validateRequestSignupSessionToken",
      validateRequestSignupSessionToken,
      "signupSession"
    ),
    validateRequestAccountRecoverySessionToken: validateSessionRequest(
      "validateRequestAccountRecoverySessionToken",
      validateRequestAccountRecoverySessionToken,
      "accountRecoverySession"
    ),
    validateRequestUsernameUpdateSessionToken: validateSessionRequest(
      "validateRequestUsernameUpdateSessionToken",
      validateRequestUsernameUpdateSessionToken,
      "usernameUpdateSession"
    ),
    validateRequestPasskeyOnlyUpdateSessionToken: validateSessionRequest(
      "validateRequestPasskeyOnlyUpdateSessionToken",
      validateRequestPasskeyOnlyUpdateSessionToken,
      "passkeyOnlyUpdateSession"
    ),
    validateRequestRecoveryCodeGenerationSessionToken: validateSessionRequest(
      "validateRequestRecoveryCodeGenerationSessionToken",
      validateRequestRecoveryCodeGenerationSessionToken,
      "recoveryCodeGenerationSession"
    ),
    validateRequestTwoFactorVerificationSessionToken: validateSessionRequest(
      "validateRequestTwoFactorVerificationSessionToken",
      validateRequestTwoFactorVerificationSessionToken,
      "twoFactorVerificationSession",
      codeStatus
    ),
    validateRequestTwoFactorRegistrationSessionToken: validateSessionRequest(
      "validateRequestTwoFactorRegistrationSessionToken",
      validateRequestTwoFactorRegistrationSessionToken,
      "twoFactorRegistrationSession",
      codeStatus
    ),
    validateRequestTwoFactorDeletionSessionToken: validateSessionRequest(
      "validateRequestTwoFactorDeletionSessionToken",
      validateRequestTwoFactorDeletionSessionToken,
      "twoFactorDeletionSession"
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
    getUser: (userId) =>
      run(
        "getUser",
        getUser(shared, userId).then((user) => ({
          ...select(user, fields.user),
          hasPassword: user.passwordHash !== null
        }))
      ),
    getUserSessions: (userId) => run("getUserSessions", getUserSessions(shared, userId)),
    getDeviceSessions: validateRequest("getDeviceSessions", getDeviceSessions),
    deleteUserSessions: (userId) => run("deleteUserSessions", deleteUserSessions(shared, userId)),
    deleteAllSessions: () => run("deleteAllSessions", deleteAllSessions(shared)),
    getUserPasskeys: (userId) =>
      run(
        "getUserPasskeys",
        getUserPasskeys(shared, userId).then((passkeys) =>
          passkeys.map((passkey) => select(passkey, fields.passkey))
        )
      ),
    getUserPasskeyCount: (userId) =>
      run("getUserPasskeyCount", getUserPasskeyCount(shared, userId)),
    getPasskey: (passkeyId) =>
      run(
        "getPasskey",
        getPasskey(shared, passkeyId).then((passkey) => select(passkey, fields.passkey))
      ),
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
