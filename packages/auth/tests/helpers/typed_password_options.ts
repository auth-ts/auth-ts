import type { DatabaseAdapter } from "@auth-ts/auth/adapters"
import { createAuth, type PasswordOptions, type PasswordPhoneOptions } from "../../src/index"

// Only compiled, against the source here and the published package in declarations.test.ts.
declare const database: DatabaseAdapter

const send = async (): Promise<void> => {}

const emailAddress = {
  sendCode: send
}

const phoneNumber = {
  sendCode: send
}

const totp = { issuer: "Example", encryptionKey: "a" }

const emailPassword = {
  reset: { emailAddress: true },
  sendPasswordUpdatedEmail: send,
  twoFactor: { emailAddress: true, totp }
} satisfies PasswordOptions

const phonePassword = {
  reset: { phoneNumber: true },
  twoFactor: { enabled: false, phoneNumber: true }
} satisfies PasswordPhoneOptions

const emailAndPhonePassword = {
  reset: { emailAddress: true },
  twoFactor: { emailAddress: true, phoneNumber: true }
} satisfies PasswordOptions

const annotatedPassword: PasswordOptions = { reset: { emailAddress: true } }

export const accepted = (): void => {
  createAuth({ database, emailAddress, password: emailPassword })
  createAuth({ database, emailAddress, password: annotatedPassword })
  createAuth({ database, phoneNumber, password: phonePassword })
  createAuth({ database, emailAddress, phoneNumber, password: emailAndPhonePassword })
  createAuth({ database, emailAddress, phoneNumber, password: emailPassword })
  createAuth({ database, emailAddress, phoneNumber, password: phonePassword })
  createAuth({ database, emailAddress, password: {} satisfies PasswordOptions })
}

export const refused = (): unknown[] => {
  // @ts-expect-error there are no phone numbers
  createAuth({ database, emailAddress, password: { reset: { phoneNumber: true } } })
  // @ts-expect-error there are no phone numbers
  createAuth({ database, emailAddress, password: { twoFactor: { phoneNumber: true } } })
  // @ts-expect-error there are no email addresses
  createAuth({ database, phoneNumber, password: { twoFactor: { emailAddress: true } } })
  // @ts-expect-error there is nowhere to send it
  createAuth({ database, phoneNumber, password: { sendPasswordUpdatedEmail: send } })

  return [
    {
      reset: { emailAddress: true },
      // @ts-expect-error choose at least one method
      twoFactor: {}
    } satisfies PasswordOptions,
    // @ts-expect-error for the emailAddress option
    { sendPasswordUpdatedEmail: send } satisfies PasswordPhoneOptions
  ]
}
