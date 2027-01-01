import type { DatabaseAdapter } from "@auth-ts/auth/adapters"
import { type AuthOptions, createAuth, type OAuthProvider } from "../../src/index"

// Only compiled, with exactOptionalPropertyTypes on and off, against the source here and the published
// package in declarations.test.ts.
declare const database: DatabaseAdapter
declare const oauth: Record<"acme", OAuthProvider>

const send = async (): Promise<void> => {}

const emailAddress = {
  sendCode: send
}

const phoneNumber = {
  sendCode: send
}

const password = { reset: { emailAddress: true } }
const signinCode = { emailAddress: true }
const totp = { issuer: "Example", encryptionKey: "a" }

type NotSettings = string | number | readonly unknown[] | ((...values: never) => unknown)

// The options that have settings of their own. The names in oauth are up to the app, and
// typed_oauth_options.ts checks the settings of a provider.
type OptionWithSettings = Exclude<
  {
    [K in keyof AuthOptions]-?: [Extract<AuthOptions[K], NotSettings>] extends [never] ? K : never
  }[keyof AuthOptions],
  "database" | "oauth"
>

// A new option with settings has to be added here. Each literal also has a setting that exists, because
// TypeScript refuses one with only unknown settings by itself.
export const misspelled: Record<OptionWithSettings, () => void> = {
  emailAddress: () => {
    // oxfmt-ignore
    // @ts-expect-error sendSignedInNotificationEmail
    createAuth({ database, emailAddress: { ...emailAddress, sendSignedInNotification: send }, password })
  },
  phoneNumber: () => {
    // @ts-expect-error sendCode
    createAuth({ database, oauth, phoneNumber: { ...phoneNumber, sendCodes: send } })
  },
  username: () => {
    // @ts-expect-error enabled
    createAuth({ database, emailAddress, password, username: { enabled: true, enable: false } })
  },
  password: () => {
    // @ts-expect-error enabled
    createAuth({ database, emailAddress, password: { ...password, enable: false } })

    // oxfmt-ignore
    // @ts-expect-error enabled
    createAuth({ database, emailAddress, password: { ...password, twoFactor: { emailAddress: true, enable: false } } })

    // @ts-expect-error phoneNumber
    createAuth({ database, emailAddress, password: { reset: { emailAddress: true, phone: true } } })

    // oxfmt-ignore
    // @ts-expect-error phoneNumber
    createAuth({ database, emailAddress, password: { twoFactor: { totp, identityVerification: { emailAddress: true, phone: true } } } })

    // oxfmt-ignore
    // @ts-expect-error issuer
    createAuth({ database, emailAddress, password: { ...password, twoFactor: { totp: { ...totp, issur: "a" } } } })
  },
  passkey: () => {
    // oxfmt-ignore
    // @ts-expect-error enabled
    createAuth({ database, emailAddress, password, passkey: { allowPasskeyOnly: true, enable: false } })
    // oxfmt-ignore
    // @ts-expect-error registrationAlgorithms
    createAuth({ database, emailAddress, password, passkey: { registrationAlgorithm: ["ES256"] } })
  },
  signinCode: () => {
    // @ts-expect-error enabled
    createAuth({ database, emailAddress, signinCode: { ...signinCode, enable: false } })
    // @ts-expect-error emailAddress
    createAuth({ database, emailAddress, signinCode: { email: true } })
  },
  session: () => {
    // oxfmt-ignore
    // @ts-expect-error accountSwitching
    createAuth({ database, emailAddress, password, session: { expiresIn: 60, accountSwitchng: true } })
  },
  jwt: () => {
    // @ts-expect-error algorithm
    createAuth({ database, emailAddress, password, jwt: { key: "a", algoritm: "RS256" } })
  },
  cookies: () => {
    // @ts-expect-error prefix
    createAuth({ database, emailAddress, password, cookies: { prefx: "myapp" } })
    // oxfmt-ignore
    // @ts-expect-error domain
    createAuth({ database, emailAddress, password, cookies: { prefix: "myapp", domains: "a.com" } })
  },
  logs: () => {
    // oxfmt-ignore
    // @ts-expect-error requestEvent
    createAuth({ database, emailAddress, password, logs: { actionResult: true, requestEvents: true } })
  }
}

// TypeScript allows other properties in a variable, and createAuth refuses them when the app starts.
export const ownProperties = (): void => {
  const note = "a"
  const phoneNumberWithNote = { ...phoneNumber, note }
  const logsWithNote = { actionResult: true, note }
  createAuth({ database, oauth, phoneNumber: phoneNumberWithNote })
  createAuth({ database, emailAddress, password, logs: logsWithNote })
}
