import {
  type AuthDatabase,
  createAuth,
  type PasswordEmailAndPhoneOptions,
  type PasswordOptions,
  type PasswordPhoneOptions
} from "../../src/index"

// Only compiled, against the source here and the published package in declarations.test.ts.
declare const database: AuthDatabase

const send = async (): Promise<void> => {}

const emailAddress = {
  sendSignupEmailAddressVerificationCodeEmail: send,
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
  sendIdentityVerificationEmailCode: send
}

const phoneNumber = {
  sendSignupPhoneNumberVerificationCode: send,
  sendPhoneNumberUpdateNewPhoneNumberVerificationCode: send,
  sendIdentityVerificationPhoneCode: send
}

const totp = { issuer: "Example", encryptionKey: "a" }

const emailPassword = {
  sendPasswordResetEmailCodeEmail: send,
  sendPasswordUpdatedEmail: send,
  twoFactor: { sendTwoFactorEmailCode: send, totp }
} satisfies PasswordOptions

const phonePassword = {
  sendPasswordResetPhoneCode: send,
  twoFactor: { enabled: false, sendTwoFactorPhoneCode: send }
} satisfies PasswordPhoneOptions

const emailAndPhonePassword = {
  sendPasswordResetEmailCodeEmail: send,
  twoFactor: { sendTwoFactorEmailCode: send, sendTwoFactorPhoneCode: send }
} satisfies PasswordEmailAndPhoneOptions

const annotatedPassword: PasswordOptions = { sendPasswordResetEmailCodeEmail: send }

export const accepted = (): void => {
  createAuth({ database, emailAddress, password: emailPassword })
  createAuth({ database, emailAddress, password: annotatedPassword })
  createAuth({ database, phoneNumber, password: phonePassword })
  createAuth({ database, emailAddress, phoneNumber, password: emailAndPhonePassword })
  createAuth({ database, emailAddress, phoneNumber, password: emailPassword })
  createAuth({ database, emailAddress, phoneNumber, password: phonePassword })
}

export const refused = (): unknown[] => [
  {
    sendPasswordResetEmailCodeEmail: send,
    // @ts-expect-error texts need the phoneNumber functions
    twoFactor: { sendTwoFactorPhoneCode: send }
  } satisfies PasswordOptions,
  {
    sendPasswordResetPhoneCode: send,
    // @ts-expect-error emails need the emailAddress functions
    twoFactor: { sendTwoFactorEmailCode: send }
  } satisfies PasswordPhoneOptions,
  {
    sendPasswordResetEmailCodeEmail: send,
    // @ts-expect-error choose at least one method
    twoFactor: {}
  } satisfies PasswordOptions,
  // @ts-expect-error a password reset needs a sender
  { twoFactor: { totp } } satisfies PasswordEmailAndPhoneOptions
]
