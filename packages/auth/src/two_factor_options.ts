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
}

type TOTPMethod = {
  totp: TOTPOptions
}

type EmailCodeMethod = {
  sendTwoFactorEmailCode: (emailAddress: string, emailCode: string) => Promise<void>
}

type PhoneCodeMethod = {
  sendTwoFactorPhoneCode: (phoneNumber: string, phoneCode: string) => Promise<void>
}

export type TwoFactorMethod = "email_code" | "phone_code" | "totp"

type TwoFactorNotifications = {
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

export type TwoFactorEmailOptions = TwoFactorBaseOptions &
  TwoFactorNotifications &
  ((EmailCodeMethod & Partial<TOTPMethod>) | (Partial<EmailCodeMethod> & TOTPMethod)) & {
    sendTwoFactorPhoneCode?: undefined
  }

export type TwoFactorPhoneOptions = TwoFactorBaseOptions &
  ((PhoneCodeMethod & Partial<TOTPMethod>) | (Partial<PhoneCodeMethod> & TOTPMethod)) & {
    sendTwoFactorEmailCode?: undefined
  }

export type TwoFactorEmailAndPhoneOptions = TwoFactorBaseOptions &
  TwoFactorNotifications &
  (
    | (EmailCodeMethod & Partial<PhoneCodeMethod & TOTPMethod>)
    | (PhoneCodeMethod & Partial<EmailCodeMethod & TOTPMethod>)
    | (TOTPMethod & Partial<EmailCodeMethod & PhoneCodeMethod>)
  )

export type TwoFactorSenders = Partial<EmailCodeMethod & PhoneCodeMethod> & TwoFactorNotifications
