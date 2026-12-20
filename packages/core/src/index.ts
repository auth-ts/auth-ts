export type { AuthConfig } from "./core/auth-config"
export type {
  AdditionalFields,
  AdditionalFieldsInput,
  AdditionalFieldsSchema,
  AdditionalFieldType,
  AdditionalFieldValue,
  AuthCondition,
  AuthDatabase,
  AuthDatabaseOperator,
  AuthDeleteInput,
  AuthDirection,
  AuthIdentity,
  AuthInsert,
  AuthInsertInput,
  AuthOrderBy,
  AuthPasskey,
  AuthRateLimit,
  AuthRow,
  AuthSelectInput,
  AuthSession,
  AuthTable,
  AuthTables,
  AuthTimestampMode,
  AuthUpdateInput,
  AuthUser,
  AuthVerification,
  AuthWhere,
  AuthWrite,
  AuthWriteResult,
  CoreUserFields,
  UserType,
  VerifyingAction
} from "./core/auth-database"
export { authTables, defineAuthDatabase } from "./core/auth-database"
export type {
  AuthOptions,
  ChangedNotificationContext,
  CookieOptions,
  EmailChangedNotificationContext,
  EmailOptions,
  HashOptions,
  JwksOptions,
  JwtClaims,
  JwtOptions,
  PasskeyNotificationContext,
  PasskeyOptions,
  PasswordOptions,
  PasswordUpdatedNotificationContext,
  PhoneNumberChangedNotificationContext,
  ProviderCredentials,
  ProvidersOptions,
  RateLimitBucket,
  RateLimitOptions,
  RateLimitStorage,
  SendCodeContext,
  SessionOptions,
  SignedInNotificationContext,
  SmsOptions,
  UserOptions,
  VerificationCodeOptions
} from "./core/auth-options"
export type {
  Auth,
  AuthCallables,
  AuthHandlers
} from "./core/create-auth"
export { createAuth } from "./core/create-auth"
export type { CallbackProviderInput } from "./endpoints/callback/$provider"
export type { DeleteIdentityInput } from "./endpoints/identities/$id"
export type {
  GetProviderTokenInput,
  ProviderTokenResult
} from "./endpoints/identities/$id/token"
export type { ConnectProviderInput } from "./endpoints/identities/connect/$provider"
export type { CancelIdentityDeletionInput } from "./endpoints/identities/delete"
export type {
  PasswordResetInput,
  SetPasswordResetNewPasswordInput,
  StartPasswordResetInput,
  VerifyPasswordResetInput
} from "./endpoints/reset-password"
export type { RevokeSessionInput } from "./endpoints/sessions/$id"
export type { CancelSessionRevocationInput } from "./endpoints/sessions/revoke"
export type { CancelSignInInput } from "./endpoints/sign-in/cancel"
export type {
  PasswordRequiredResult,
  SignInWithCodeInput,
  SignInWithCodeResult
} from "./endpoints/sign-in/code"
export type { SignInAsGuestInput } from "./endpoints/sign-in/guest"
export type {
  CancelPasskeySignInInput,
  PasskeySignInAttempt,
  SignInWithPasskeyInput
} from "./endpoints/sign-in/passkey"
export type {
  SetSignupPasswordInput,
  SignInWithPasswordInput
} from "./endpoints/sign-in/password"
export type {
  AuthorizeURLResult,
  SignInWithProviderInput
} from "./endpoints/sign-in/provider/$provider"
export type { SendSignInCodeInput } from "./endpoints/sign-in/send-code"
export type {
  SignOutInput,
  SignOutScope
} from "./endpoints/sign-out"
export type { TokenInput, TokenResult } from "./endpoints/token"
export type { DeleteUserInput, UpdateUserInput } from "./endpoints/user"
export type {
  EmailUpdateInput,
  PhoneUpdateInput,
  SetNewEmailInput,
  SetNewPhoneNumberInput,
  VerifyEmailUpdateInput,
  VerifyPhoneUpdateInput
} from "./endpoints/user/identifier-update"
export type {
  DeletePasskeyInput,
  Passkey,
  PasskeyDeletionInput,
  PasskeyNameSuggestion,
  PasskeyRegistrationInput,
  SetPasskeyNameInput,
  SetPasskeyWebauthnCredentialInput,
  StartPasskeyDeletionInput
} from "./endpoints/user/passkeys"
export type {
  PasswordUpdateInput,
  SetPasswordUpdateNewPasswordInput
} from "./endpoints/user/update-password"
export type {
  SetNewUsernameInput,
  UsernameUpdateInput
} from "./endpoints/user/update-username"
export type {
  IdentityVerificationInput,
  IdentityVerificationResult,
  VerifyIdentityInput,
  VerifyIdentityWithPasskeyInput,
  VerifyIdentityWithPasswordInput
} from "./endpoints/user/verify"
export type { SwitchUserInput } from "./endpoints/users/switch"
export { AuthApiError } from "./http/auth-api-error"
export { AuthConfigError } from "./http/auth-config-error"
export type { AuthHandler } from "./http/create-handler"
export type { AuthErrorBody, AuthErrorCode } from "./http/error-response"
export type {
  LocaleMessages,
  LocalizationOptions
} from "./http/get-error-message"
export type { DecodedToken } from "./jwt/decode-token"
export type {
  JwtAlgorithm,
  SigningKeyMaterial
} from "./jwt/import-signing-key"
export { importSigningKey } from "./jwt/import-signing-key"
export type { SignTokenClaims } from "./jwt/sign-token"
export type { TokenClaims, UnverifiedClaims } from "./jwt/verify-token"
export { isIpAddress } from "./lib/ip-address"
export type { LeveledLogger, Logger, LogLevel } from "./lib/logger"
export type { Duration } from "./lib/parse-duration"
export type {
  OAuthProvider,
  ProviderIdentity
} from "./oauth/providers/oauth-provider"
export type { OAuthStatePayload, StateCookie } from "./oauth/state-cookie"
export type { OpenAPIDocument } from "./openapi/build-document"
export { buildOpenAPIDocument } from "./openapi/build-document"
export type {
  WebauthnAssertionInput,
  WebauthnRequestInput
} from "./passkey/webauthn"
export type { GuestConversion, GuestIdentity } from "./session/convert-guest"
export type {
  HeadersInput,
  ResolvedSession
} from "./session/resolve-session"
