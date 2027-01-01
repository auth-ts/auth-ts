import type { CodeOptions } from "./code_delivery"
import type { Feature } from "./feature_options"
import type { TOTPAlgorithm } from "./totp"

export interface TOTPOptions {
  /** The name of your app, which authenticator apps show next to the account. */
  issuer: string
  /**
   * Encrypts the keys of authenticator apps. At least 32 characters, from `openssl rand -base64 32`.
   * To change it, pass a list with the new one first.
   */
  encryptionKey: string | string[]
  /**
   * How new authenticator apps make their codes. `SHA1` by default, which apps expect. Some
   * ignore `SHA256` and show codes that never work, so nobody can finish the setup with those. The ones
   * that people already set up keep theirs.
   */
  algorithm?: TOTPAlgorithm
}

// These aren't interfaces, because the declarations of an app can't name one that isn't exported.
type TwoFactorBaseOptions = {
  /** Set to false to stop new registrations. Accounts that have a second step still need it. */
  enabled?: boolean
  /** Lets people skip the second step of a password sign-in for 30 days in a browser they choose. */
  allowRememberDevice?: boolean
  /**
   * How people without a second step confirm it's them before a sensitive change, such as adding their
   * first one. They can use both `emailAddress` and `phoneNumber` if your app has them, and each request
   * sends one code to one of them. Only allow some with `{ emailAddress: true }`, or turn it off with
   * `false`.
   *
   * This never adds a second step or replaces one. The contacts you turn on as a second step can always
   * confirm it's the user, and with `signinCode`, `passkey` or `oauth` turned on, so can every contact.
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
