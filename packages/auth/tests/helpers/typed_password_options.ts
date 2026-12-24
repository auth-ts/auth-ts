import {
  type AuthDatabase,
  type AuthOptions,
  createAuth,
  type OAuthProvider,
  type PasswordEmailAndPhoneOptions,
  type PasswordOptions,
  type PasswordPhoneOptions
} from "../../src/index"

// Only compiled, against the source here and the published package in declarations.test.ts.
declare const database: AuthDatabase
declare const google: OAuthProvider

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

// The functions still know their parameters when emailAddress or phoneNumber comes from a spread.
export const spread = (): void => {
  const withEmail = { database, emailAddress }
  const withPhone = { database, phoneNumber }
  const oauth = { google }

  createAuth({
    ...withEmail,
    oauth,
    password: {
      sendPasswordResetEmailCodeEmail: async (address, code) => void [address, code],
      validate: (info) => info.password.length > 10,
      twoFactor: { sendTwoFactorEmailCode: async (address, code) => void [address, code] }
    },
    signinCode: { sendSigninEmailCode: async (address, code) => void [address, code] }
  })

  createAuth({
    ...withPhone,
    oauth,
    password: {
      sendPasswordResetPhoneCode: async (number, code) => void [number, code],
      validate: (info) => info.password.length > 10
    },
    signinCode: { sendSigninPhoneCode: async (number, code) => void [number, code] }
  })

  createAuth({
    ...withEmail,
    password: {
      sendPasswordResetEmailCodeEmail: async (address, code) => void [address, code],
      validate: (info) => info.password.length > 10
    },
    signinCode: { sendSigninEmailCode: async (address, code) => void [address, code] }
  })

  createAuth({
    ...withEmail,
    ...withPhone,
    oauth,
    password: {
      sendPasswordResetEmailCodeEmail: async (address, code) => void [address, code],
      sendPasswordResetPhoneCode: async (number, code) => void [number, code]
    }
  })

  createAuth({
    ...withPhone,
    oauth,
    signinCode: { sendSigninPhoneCode: async (number, code) => void [number, code] }
  })

  // @ts-expect-error misspelled
  createAuth({ ...withEmail, oauth, password: { ...annotatedPassword, validat: () => true } })
  // @ts-expect-error a password reset needs a sender
  createAuth({ ...withEmail, oauth, password: { validate: () => true } })
  // @ts-expect-error passwords need emailAddress or phoneNumber
  createAuth({ database, oauth, password: annotatedPassword })
  // @ts-expect-error codes need emailAddress or phoneNumber
  createAuth({ database, oauth, signinCode: { sendSigninEmailCode: send } })
}

export const addIdentifier = (): void => {
  const options: AuthOptions = { database, oauth: { google } }
  createAuth({ ...options, emailAddress, password: emailPassword })
  createAuth({ ...options, emailAddress, signinCode: { sendSigninEmailCode: send } })
  createAuth({ ...options, phoneNumber, password: phonePassword })
  createAuth({ ...options, phoneNumber, signinCode: { sendSigninPhoneCode: send } })
}

// AuthOptions itself has no options that nobody can use, so it can be narrowed and extended.
export const narrowed = (options: AuthOptions): void => {
  if (options.password && !options.emailAddress) {
    void options.phoneNumber.sendSignupPhoneNumberVerificationCode
    createAuth({ ...options, password: { sendPasswordResetPhoneCode: send } })
  }

  if (options.signinCode && !options.phoneNumber) {
    void options.emailAddress.sendSignupEmailAddressVerificationCodeEmail
    createAuth({ ...options, signinCode: { sendSigninEmailCode: send } })
  }
}

export interface OnlyOAuthOptions extends Extract<AuthOptions, { oauth: object }> {
  audit: boolean
}

export const withoutPassword: Omit<Extract<AuthOptions, { password: object }>, "password"> = {
  database,
  // @ts-expect-error passwords need emailAddress or phoneNumber
  oauth: { google }
}
