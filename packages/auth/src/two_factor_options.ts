import type { CodeOptions } from "./code_delivery"
import type { Feature } from "./feature_options"

export interface TOTPOptions {
  /** The name of your app, which authenticator apps show next to the account. */
  issuer: string
  /**
   * Encrypts the keys of authenticator apps. At least 32 characters, from `openssl rand -base64 32`.
   * To change it, pass a list with the new one first.
   */
  encryptionKey: string | string[]
}

// These aren't interfaces, because the declarations of an app can't name one that isn't exported.
type TwoFactorBaseOptions = {
  /** Set to false to stop new registrations. Accounts that have a second step still need it. */
  enabled?: boolean
  /** Lets people skip the second step of a password sign-in for 30 days in a browser they choose. */
  allowRememberDevice?: boolean
  /**
   * Also lets people confirm it's them with a code by email or text before a sensitive change. The
   * codes of a second step can always do that, so you only need this if `totp` is your only method.
   * `signinCode`, `passkey` and `oauth` turn on these codes without it.
   */
  identityVerification?: Feature<CodeOptions>
}

type EmailCodeMethod = {
  /** Set to true to send the code of the second step by email, with `emailAddress.sendCode`. */
  emailAddress: boolean
}

type PhoneCodeMethod = {
  /** Set to true to send the code of the second step by text, with `phoneNumber.sendCode`. */
  phoneNumber: boolean
}

type TOTPMethod = {
  totp: TOTPOptions
}

export type TwoFactorMethod = "email_code" | "phone_code" | "totp"

export type TwoFactorNotifications = {
  sendTwoFactorRegisteredNotificationEmail?: (
    emailAddress: string,
    twoFactorMethod: TwoFactorMethod
  ) => Promise<void>
  /** `twoFactorEnabled` is false when that was the last method, so two-step verification is off. */
  sendTwoFactorDeletedNotificationEmail?: (
    emailAddress: string,
    twoFactorMethod: TwoFactorMethod,
    twoFactorEnabled: boolean
  ) => Promise<void>
  sendRecoveryCodeUsedNotificationEmail?: (
    emailAddress: string,
    remainingRecoveryCodeCount: number
  ) => Promise<void>
}

// Each method has to be chosen, because adding one changes who can get into an account.
type TwoFactorMethods =
  | (EmailCodeMethod & Partial<PhoneCodeMethod & TOTPMethod>)
  | (PhoneCodeMethod & Partial<EmailCodeMethod & TOTPMethod>)
  | (TOTPMethod & Partial<EmailCodeMethod & PhoneCodeMethod>)

export type TwoFactorPhoneOptions = TwoFactorBaseOptions & TwoFactorMethods
export type TwoFactorOptions = TwoFactorPhoneOptions & TwoFactorNotifications
