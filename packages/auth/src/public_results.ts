import type { AccountDeletionSession as StoredAccountDeletionSession } from "./account_deletion"
import type { AccountRecoverySession as StoredAccountRecoverySession } from "./account_recovery"
import type { ApplicationActionSession as StoredApplicationActionSession } from "./application_action"
import type { EmailAddressUpdateSession as StoredEmailAddressUpdateSession } from "./email_address_update"
import type { EmailCodeSigninSession as StoredEmailCodeSigninSession } from "./email_code_signin"
import type { IdentityVerificationSession as StoredIdentityVerificationSession } from "./identity_verification"
import type { OAuthAccountConnectionSession as StoredOAuthAccountConnectionSession } from "./oauth_account_connection"
import type { OAuthAccountDisconnectionSession as StoredOAuthAccountDisconnectionSession } from "./oauth_account_disconnection"
import type { OAuthSigninSession as StoredOAuthSigninSession } from "./oauth_signin"
import type { Passkey as StoredPasskey } from "./passkey"
import type { PasskeyDeletionSession as StoredPasskeyDeletionSession } from "./passkey_deletion"
import type { PasskeyOnlyUpdateSession as StoredPasskeyOnlyUpdateSession } from "./passkey_only_update"
import type { PasskeyRegistrationSession as StoredPasskeyRegistrationSession } from "./passkey_registration"
import type { PasswordResetSession as StoredPasswordResetSession } from "./password_reset"
import type { PasswordUpdateSession as StoredPasswordUpdateSession } from "./password_update"
import type { PhoneCodeSigninSession as StoredPhoneCodeSigninSession } from "./phone_code_signin"
import type { PhoneNumberUpdateSession as StoredPhoneNumberUpdateSession } from "./phone_number_update"
import type { RecoveryCodeGenerationSession as StoredRecoveryCodeGenerationSession } from "./recovery_code_generation"
import type { Session as StoredSession } from "./session"
import type { SessionDeletionSession as StoredSessionDeletionSession } from "./session_deletion"
import type { SignupSession as StoredSignupSession } from "./signup"
import type { TwoFactorDeletionSession as StoredTwoFactorDeletionSession } from "./two_factor_deletion"
import type { TwoFactorRegistrationSession as StoredTwoFactorRegistrationSession } from "./two_factor_registration"
import type { TwoFactorVerificationSession as StoredTwoFactorVerificationSession } from "./two_factor_verification"
import type { User as StoredUser } from "./user"
import type { UsernameUpdateSession as StoredUsernameUpdateSession } from "./username_update"

// A new field in an internal record stays private until it is listed here.
// Actions and OAuth callbacks still work with the full records.
export const fields = {
  accountDeletionSession: ["id", "sessionId", "identityVerified", "createdAt"],
  accountRecoverySession: [
    "id",
    "userId",
    "createdAt",
    "passkeyRegistrationChallenge",
    "passkeyWebauthnCredentialId",
    "passkeyWebauthnAuthenticatorId",
    "passkeyVerificationChallenge",
    "passkeyVerified"
  ],
  applicationActionSession: [
    "id",
    "sessionId",
    "identityVerified",
    "createdAt",
    "action",
    "operationId"
  ],
  emailAddressUpdateSession: [
    "id",
    "sessionId",
    "identityVerified",
    "createdAt",
    "newEmailAddress"
  ],
  emailCodeSigninSession: ["id", "userId", "createdAt"],
  identityVerificationSession: [
    "id",
    "sessionId",
    "verifyingAction",
    "verifyingActionId",
    "passkeyVerificationChallenge",
    "userPasswordVerified",
    "twoFactorMethods",
    "createdAt"
  ],
  oauthAccountConnectionSession: [
    "id",
    "sessionId",
    "identityVerified",
    "createdAt",
    "provider",
    "redirectURL",
    "errorURL"
  ],
  oauthAccountDisconnectionSession: [
    "id",
    "sessionId",
    "identityVerified",
    "createdAt",
    "oauthAccountId"
  ],
  oauthSigninSession: ["id", "provider", "redirectURL", "errorURL", "createdAt"],
  passkey: ["id", "userId", "createdAt", "name"],
  passkeyDeletionSession: ["id", "sessionId", "identityVerified", "createdAt", "passkeyId"],
  passkeyOnlyUpdateSession: ["id", "sessionId", "identityVerified", "createdAt", "passkeyOnly"],
  passkeyRegistrationSession: [
    "id",
    "sessionId",
    "identityVerified",
    "createdAt",
    "passkeyRegistrationChallenge",
    "passkeyWebauthnCredentialId",
    "passkeyWebauthnAuthenticatorId"
  ],
  passwordResetSession: [
    "id",
    "userId",
    "createdAt",
    "startedWithUsername",
    "identityVerified",
    "twoFactorVerified"
  ],
  passwordUpdateSession: ["id", "sessionId", "identityVerified", "createdAt", "initialPassword"],
  phoneCodeSigninSession: ["id", "userId", "createdAt"],
  phoneNumberUpdateSession: ["id", "sessionId", "identityVerified", "createdAt", "newPhoneNumber"],
  recoveryCodeGenerationSession: ["id", "sessionId", "identityVerified", "createdAt"],
  session: [
    "id",
    "userId",
    "createdAt",
    "updatedAt",
    "expiresAt",
    "ipAddress",
    "ipCountry",
    "userAgent"
  ],
  sessionDeletionSession: [
    "id",
    "sessionId",
    "identityVerified",
    "createdAt",
    "targetSessionId",
    "allOtherDevices"
  ],
  signupSession: [
    "id",
    "targetUserId",
    "emailAddress",
    "emailAddressVerified",
    "phoneNumber",
    "phoneNumberVerified",
    "passkeyRegistrationChallenge",
    "passkeyWebauthnCredentialId",
    "passkeyWebauthnAuthenticatorId",
    "createdAt"
  ],
  twoFactorDeletionSession: [
    "id",
    "sessionId",
    "identityVerified",
    "createdAt",
    "twoFactorMethod",
    "lastTwoFactorMethod"
  ],
  twoFactorRegistrationSession: [
    "id",
    "sessionId",
    "identityVerified",
    "createdAt",
    "totpKeyIssued"
  ],
  twoFactorVerificationSession: [
    "id",
    "userId",
    "createdAt",
    "verifyingAction",
    "passwordResetSessionId",
    "twoFactorMethods",
    "recoveryCodeRequired"
  ],
  user: [
    "id",
    "emailAddress",
    "phoneNumber",
    "username",
    "displayUsername",
    "name",
    "picture",
    "passkeyOnly",
    "twoFactorEnabled",
    "createdAt",
    "updatedAt"
  ],
  usernameUpdateSession: ["id", "sessionId", "identityVerified", "createdAt"]
} as const

export type FieldOf<K extends keyof typeof fields> = (typeof fields)[K][number]

export function select<T, K extends keyof T>(record: T, keys: readonly K[]): Pick<T, K> {
  const result = {} as Pick<T, K>

  for (const key of keys) {
    result[key] = record[key]
  }

  return result
}

// These indicate that a code was issued. The sender can still fail to deliver it.
interface CodeStatus {
  emailCodeSent: boolean
  phoneCodeSent: boolean
}

export function codeStatus(record: {
  emailCodeHash: Uint8Array | null
  phoneCodeHash: Uint8Array | null
}): CodeStatus {
  return {
    emailCodeSent: record.emailCodeHash !== null,
    phoneCodeSent: record.phoneCodeHash !== null
  }
}

export type AccountDeletionSession = Pick<
  StoredAccountDeletionSession,
  FieldOf<"accountDeletionSession">
>
export type AccountRecoverySession = Pick<
  StoredAccountRecoverySession,
  FieldOf<"accountRecoverySession">
>
export type ApplicationActionSession<TApplicationAction extends string = string> = Pick<
  StoredApplicationActionSession<TApplicationAction>,
  FieldOf<"applicationActionSession">
>
export type EmailAddressUpdateSession = Pick<
  StoredEmailAddressUpdateSession,
  FieldOf<"emailAddressUpdateSession">
>
export type EmailCodeSigninSession = Pick<
  StoredEmailCodeSigninSession,
  FieldOf<"emailCodeSigninSession">
>
export type IdentityVerificationSession = Pick<
  StoredIdentityVerificationSession,
  FieldOf<"identityVerificationSession">
> &
  CodeStatus
export type OAuthAccountConnectionSession = Pick<
  StoredOAuthAccountConnectionSession,
  FieldOf<"oauthAccountConnectionSession">
>
export type OAuthAccountDisconnectionSession = Pick<
  StoredOAuthAccountDisconnectionSession,
  FieldOf<"oauthAccountDisconnectionSession">
>
export type OAuthSigninSession = Pick<StoredOAuthSigninSession, FieldOf<"oauthSigninSession">>
export type Passkey = Pick<StoredPasskey, FieldOf<"passkey">>
export type PasskeyDeletionSession = Pick<
  StoredPasskeyDeletionSession,
  FieldOf<"passkeyDeletionSession">
>
export type PasskeyOnlyUpdateSession = Pick<
  StoredPasskeyOnlyUpdateSession,
  FieldOf<"passkeyOnlyUpdateSession">
>
export type PasskeyRegistrationSession = Pick<
  StoredPasskeyRegistrationSession,
  FieldOf<"passkeyRegistrationSession">
>
export type PasswordResetSession = Pick<
  StoredPasswordResetSession,
  FieldOf<"passwordResetSession">
> &
  CodeStatus
export type PasswordUpdateSession = Pick<
  StoredPasswordUpdateSession,
  FieldOf<"passwordUpdateSession">
>
export type PhoneCodeSigninSession = Pick<
  StoredPhoneCodeSigninSession,
  FieldOf<"phoneCodeSigninSession">
>
export type PhoneNumberUpdateSession = Pick<
  StoredPhoneNumberUpdateSession,
  FieldOf<"phoneNumberUpdateSession">
>
export type RecoveryCodeGenerationSession = Pick<
  StoredRecoveryCodeGenerationSession,
  FieldOf<"recoveryCodeGenerationSession">
>
export type Session = Pick<StoredSession, FieldOf<"session">>
export type SessionDeletionSession = Pick<
  StoredSessionDeletionSession,
  FieldOf<"sessionDeletionSession">
>
export type SignupSession = Pick<StoredSignupSession, FieldOf<"signupSession">>
export type TwoFactorDeletionSession = Pick<
  StoredTwoFactorDeletionSession,
  FieldOf<"twoFactorDeletionSession">
>
export type TwoFactorRegistrationSession = Pick<
  StoredTwoFactorRegistrationSession,
  FieldOf<"twoFactorRegistrationSession">
> &
  CodeStatus
export type TwoFactorVerificationSession = Pick<
  StoredTwoFactorVerificationSession,
  FieldOf<"twoFactorVerificationSession">
> &
  CodeStatus
export type User = Pick<StoredUser, FieldOf<"user">> & { hasPassword: boolean }
export type UsernameUpdateSession = Pick<
  StoredUsernameUpdateSession,
  FieldOf<"usernameUpdateSession">
>
