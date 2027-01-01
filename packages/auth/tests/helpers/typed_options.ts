import type { DatabaseAdapter } from "@auth-ts/auth/adapters"
import {
  type AuthOptions,
  type CodeOptions,
  type CookiesOptions,
  createAuth,
  type EmailCodeDelivery,
  type OAuthProvider,
  type PasskeyAlgorithm,
  type PasskeyOptions,
  type PasswordOptions,
  type PhoneCodeDelivery,
  type TOTPAlgorithm
} from "../../src/index"
import { createAuthClient } from "../../src/client"

// Only compiled, against the source here and the published package in declarations.test.ts.
declare const database: DatabaseAdapter
declare const provider: OAuthProvider
declare const flag: boolean

const oauth = { acme: provider }
const send = async (): Promise<void> => {}

const emailAddress = { sendCode: send }
const phoneNumber = { sendCode: send }
const password = { reset: { emailAddress: true } }
const signinCode = { emailAddress: true }
const totp = { issuer: "Example", encryptionKey: "a" }

export const signinMethods = (providers: Record<string, OAuthProvider>): void => {
  // @ts-expect-error nobody can sign in
  createAuth({ database, emailAddress })
  // @ts-expect-error a passkey can only be added to an account
  createAuth({ database, emailAddress, passkey: {} })
  // @ts-expect-error a passkey can only be added to an account
  createAuth({ database, phoneNumber, passkey: { allowPasskeyOnly: true } })
  // @ts-expect-error a passkey can only be added to an account
  createAuth({ database, emailAddress, phoneNumber, passkey: {}, username: {} })
  // @ts-expect-error there are no providers
  createAuth({ database, oauth: {} })
  // @ts-expect-error there are no providers
  createAuth({ database, oauth: {}, passkey: {} })
  // @ts-expect-error there are no providers
  createAuth({ database, emailAddress, oauth: {} })
  const variable = { database, emailAddress, passkey: {} }
  // @ts-expect-error a variable is no different
  createAuth(variable)
  const withOtherProperties = { database, emailAddress, passkey: {}, appName: "Test" }
  // @ts-expect-error neither is one with the app's own properties
  createAuth(withOtherProperties)

  createAuth({ database, emailAddress, passkey: {}, signinCode })
  createAuth({ database, emailAddress, passkey: {}, password })
  createAuth({ database, emailAddress, passkey: {}, password, oauth: {} })
  createAuth({ database, emailAddress, passkey: {}, oauth: { acme: provider } })
  createAuth({ database, oauth: { acme: provider } })
  createAuth({ database, oauth: { acme: { ...provider, enabled: false }, other: provider } })
  createAuth({ database, oauth: providers })
  createAuth<typeof providers>({ database, oauth: providers })
}

export const turnedOff = (): void => {
  // @ts-expect-error nobody can sign in
  createAuth({ database, emailAddress, password: { ...password, enabled: false } })
  // @ts-expect-error a passkey can only be added to an account
  createAuth({ database, emailAddress, passkey: {}, signinCode: { ...signinCode, enabled: false } })
  createAuth({ database, emailAddress, password: { ...password, enabled: flag } })

  createAuth({
    database,
    emailAddress,
    password: { ...password, enabled: false },
    oauth: { acme: provider }
  })
}

export const cookieSettings = (cookies: CookiesOptions): void => {
  const options = { database, emailAddress, password, oauth: { acme: provider } }

  createAuth({ ...options, cookies })
  createAuth({ ...options, cookies: {} })

  createAuth({
    ...options,
    cookies: { prefix: "myapp", domain: "example.com" },
    session: { expiresIn: 604800, updateAge: 3600, maxAge: 7776000 },
    setCookie: (name, value, { maxAge, secure }) => {
      name satisfies string
      value satisfies string
      maxAge satisfies number | undefined
      secure satisfies boolean
    }
  })

  // @ts-expect-error it's a name, not a switch
  createAuth({ ...options, cookies: { prefix: true } })
  // @ts-expect-error it's in cookies
  createAuth({ ...options, cookiePrefix: "myapp" })
  // @ts-expect-error it's in cookies
  createAuth({ ...options, cookieDomain: "example.com" })
}

// TypeScript allows other properties in a variable, which don't change what the client suggests.
// createAuth refuses them when the app starts. Settings that are only known when the app runs still leave
// their actions available.
export const ownProperties = (passkey: PasskeyOptions): void => {
  const withNote = { ...password, note: "a" }
  createAuth({ database, emailAddress, password: withNote })
  const auth = createAuth({ database, emailAddress, password: withNote, passkey })
  const options = { database, emailAddress, password, passkey, note: "a" }
  const authWithNote = createAuth(options)
  const passkeyOnly = { passkeyOnly: true }
  void createAuthClient<typeof auth>().sendAction("start_passkey_only_update", passkeyOnly)
  void createAuthClient<typeof authWithNote>().sendAction("start_passkey_only_update", passkeyOnly)

  // @ts-expect-error no sign-in codes
  void createAuthClient<typeof authWithNote>().sendAction("start_email_code_signin", {
    emailAddress: "a"
  })
}

// The installation guide explains what each of these keeps.
export const optionsInVariables = async (): Promise<void> => {
  const inferred = { database, emailAddress, signinCode, passkey: { enabled: false } }

  const checked = {
    database,
    emailAddress,
    signinCode,
    passkey: { enabled: false },
    applicationActions: ["export_data"] as const
  } satisfies AuthOptions

  const annotated: AuthOptions = checked

  const inferredAuth = createAuth(inferred)
  const checkedAuth = createAuth(checked)
  const annotatedAuth = createAuth(annotated)
  const inferredClient = createAuthClient<typeof inferredAuth>()
  const checkedClient = createAuthClient<typeof checkedAuth>()
  const annotatedClient = createAuthClient<typeof annotatedAuth>()

  await inferredClient.sendAction("start_email_code_signin", { emailAddress: "a" })
  await checkedClient.sendAction("start_email_code_signin", { emailAddress: "a" })
  await annotatedClient.sendAction("start_email_code_signin", { emailAddress: "a" })

  // @ts-expect-error no phone numbers
  await inferredClient.sendAction("start_phone_code_signin", { phoneNumber: "a" })
  // @ts-expect-error no phone numbers
  await checkedClient.sendAction("start_phone_code_signin", { phoneNumber: "a" })
  await annotatedClient.sendAction("start_phone_code_signin", { phoneNumber: "a" })

  // Its false is a boolean by now.
  await inferredClient.sendAction("start_passkey_signin")
  // @ts-expect-error passkeys are off
  await checkedClient.sendAction("start_passkey_signin")
  await annotatedClient.sendAction("start_passkey_signin")

  const request = new Request("a")
  await checkedAuth.startApplicationAction(request, { action: "export_data" })
  // @ts-expect-error not in applicationActions
  await checkedAuth.startApplicationAction(request, { action: "export" })
  const widened = { ...inferred, applicationActions: ["export_data"] } satisfies AuthOptions
  await createAuth(widened).startApplicationAction(request, { action: "export" })
}

export const dynamicSettings = (options: AuthOptions, code?: CodeOptions): void => {
  createAuth(options)
  createAuth({ ...options, basePath: "/auth" })
  // @ts-expect-error misspelled
  createAuth({ ...options, basePat: "/auth" })
  createAuth({ database, emailAddress, passkey: {}, signinCode: code })
  createAuth({ ...options, jwt: { algorithm: "RS256", key: ["a", "b"] } })
  createAuth({ ...options, jwt: flag ? { key: "a" } : undefined })
  createAuth({ database, emailAddress, passkey: {}, password: flag ? password : undefined })
  createAuth({ database, emailAddress, passkey: {}, ...(flag ? { signinCode } : {}) })
  createAuth({ database, emailAddress, passkey: {}, ...(flag && { password }) })
  createAuth({ database, oauth: { ...(flag && { acme: provider }) } })
  createAuth({ database, emailAddress, signinCode: { ...signinCode, enabled: flag } })
  createAuth({ database, emailAddress, signinCode, password: { ...password, enabled: false } })

  const withOtherProperties = {
    database,
    emailAddress,
    passkey: {},
    appName: "Test",
    ...(flag && { password })
  }

  createAuth(withOtherProperties)
}

export const providerUnion = (
  providers: { acme: OAuthProvider } | { other: OAuthProvider },
  maybeNone: { acme: OAuthProvider } | {}
): void => {
  const auth = createAuth({ database, oauth: providers })
  void createAuthClient<typeof auth>().sendAction("start_oauth_signin", { provider: "acme" })
  void auth.getOAuthUser("a").then(({ id }) => id satisfies string)
  createAuth({ database, oauth: maybeNone })
}

// What these get is only known where they are called.
export const wrapper = <Options extends AuthOptions>(options: Options): void => {
  void createAuth(options).startApplicationAction(new Request("a"), { action: "a" })
  createAuth({ ...options, basePath: "/auth" })
}

export const passwordWrapper = <Password extends PasswordOptions>(password: Password): void => {
  createAuth({ database, emailAddress, password })
  createAuth({ database, emailAddress, password: { ...password, enabled: flag } })
}

export const signinCodeWrapper = <SigninCode extends CodeOptions>(signinCode: SigninCode): void => {
  createAuth({ database, emailAddress, signinCode })
  createAuth({ database, emailAddress, signinCode, passkey: {} })
}

export const untyped = (anything: any): void => {
  createAuth({ database, emailAddress, password: anything })
  const auth = createAuth(anything)
  void createAuthClient<typeof auth>().sendAction("start_passkey_signin")
}

export const providersWrapper = <Providers extends Record<string, OAuthProvider>>(
  providers: Providers
): void => {
  createAuth({ database, oauth: providers })
  createAuth({ database, emailAddress, passkey: {}, oauth: providers })
}

export const algorithms = (algorithm: PasskeyAlgorithm, totpAlgorithm: TOTPAlgorithm): void => {
  const registrationAlgorithms = ["ML-DSA-65", "ES256"] as const
  createAuth({ database, emailAddress, password, passkey: { registrationAlgorithms } })

  createAuth({
    database,
    emailAddress,
    password: { twoFactor: { totp: { ...totp, algorithm: totpAlgorithm } } },
    passkey: { allowPasskeyOnly: true, registrationAlgorithms: [algorithm] }
  })

  // @ts-expect-error new passkeys can't use it
  createAuth({ database, emailAddress, password, passkey: { registrationAlgorithms: ["EdDSA"] } })
  // @ts-expect-error neither can authenticator apps
  createAuth({ database, password: { twoFactor: { totp: { ...totp, algorithm: "SHA512" } } } })
  // @ts-expect-error or JWTs
  createAuth({ database, emailAddress, password, jwt: { key: "a", algorithm: "ES256" } })
}

export const secondSteps = (): void => {
  createAuth({ database, emailAddress, password: { twoFactor: { totp } } })
  createAuth({ database, phoneNumber, password: { reset: false, twoFactor: { totp } } })

  createAuth({
    database,
    emailAddress,
    phoneNumber,
    password: { ...password, twoFactor: { enabled: true, totp } }
  })

  const variable = { database, emailAddress, password: { ...password, twoFactor: { totp } } }
  createAuth(variable)

  // @ts-expect-error nobody could confirm it's them to set it up
  createAuth({
    database,
    emailAddress,
    phoneNumber,
    password: { twoFactor: { totp, identityVerification: false } }
  })

  // @ts-expect-error nobody could confirm it's them to set it up
  createAuth({
    database,
    emailAddress,
    password: { twoFactor: { enabled: true, totp, identityVerification: { enabled: false } } }
  })

  const noIdentity = { totp, identityVerification: false } as const
  createAuth({ database, emailAddress, passkey: true, password: { twoFactor: noIdentity } })

  createAuth({
    database,
    emailAddress,
    password: { twoFactor: { emailAddress: true, identityVerification: false } }
  })

  // It might be off, so only createSharedServer can tell.
  createAuth({ database, emailAddress, password: { twoFactor: { enabled: flag, ...noIdentity } } })
  createAuth({ database, emailAddress, password: { twoFactor: flag ? noIdentity : undefined } })
  createAuth({ database, emailAddress, password: { enabled: flag, twoFactor: noIdentity } })

  createAuth({
    database,
    emailAddress,
    password: { twoFactor: { totp, identityVerification: flag } }
  })

  const widened = {
    database,
    emailAddress,
    password: { ...password, twoFactor: { enabled: false, totp } }
  }

  createAuth(widened)

  createAuth({
    database,
    emailAddress,
    password: { twoFactor: { totp, identityVerification: flag ? {} : undefined } }
  })

  createAuth({
    database,
    emailAddress,
    phoneNumber,
    password: { twoFactor: { totp, identityVerification: { phoneNumber: true } } }
  })

  createAuth({ database, emailAddress, password: { twoFactor: { totp }, enabled: false }, oauth })
  createAuth({ database, emailAddress, password: { twoFactor: { totp, emailAddress: true } } })
  createAuth({ database, emailAddress, password: { twoFactor: { totp, enabled: false } } })

  createAuth({
    database,
    emailAddress,
    password: { twoFactor: { totp, ...(flag && { emailAddress: true }) } }
  })

  // @ts-expect-error it needs to know the methods
  createAuth({ database, emailAddress, password: { twoFactor: true } })
  // @ts-expect-error it needs to know the methods, or whoever has one couldn't use it
  createAuth({ database, emailAddress, password: { twoFactor: false } })
  // @ts-expect-error there is no method
  createAuth({ database, emailAddress, password: { twoFactor: { emailAddress: false } } })
  // @ts-expect-error it needs an issuer and an encryption key
  createAuth({ database, emailAddress, password: { twoFactor: { totp: true } } })
  // @ts-expect-error there are no phone numbers
  createAuth({ database, emailAddress, password: { twoFactor: { phoneNumber: true } } })
}

// Each has true and false for its defaults and { enabled: false }, and takes a flag.
export const switches = (): void => {
  createAuth({ database, emailAddress, password: true })
  createAuth({ database, phoneNumber, password: true, passkey: true, username: true })
  createAuth({ database, emailAddress, signinCode: true, password: false, passkey: false })
  createAuth({ database, emailAddress, signinCode: true, username: false, jwt: false })
  createAuth({ database, emailAddress, password: flag, signinCode: flag, passkey: flag })
  createAuth({ database, emailAddress, password: { reset: true }, username: flag })
  createAuth({ database, emailAddress, password: { reset: false }, rateLimit: true })
  createAuth({ database, emailAddress, password: { reset: flag }, rateLimit: flag })
  createAuth({ database, oauth, passkey: true, username: { enabled: false } })
  createAuth({ database, emailAddress, password: true, jwt: flag && { key: "a" } })

  // @ts-expect-error nobody can sign in
  createAuth({ database, emailAddress, password: false })
  // @ts-expect-error nobody can sign in
  createAuth({ database, emailAddress, password: false, signinCode: false, passkey: true })
  // @ts-expect-error it needs a key
  createAuth({ database, emailAddress, password: true, jwt: true })
  // @ts-expect-error it needs a sender
  createAuth({ database, emailAddress: true, password: true })
  // @ts-expect-error leaving it out deletes its column, so this could mean either
  createAuth({ database, emailAddress, phoneNumber: false, password: true })
  // @ts-expect-error each provider is turned off on its own
  createAuth({ database, emailAddress, password: true, oauth: false })
  // @ts-expect-error a provider that is off still needs its settings
  createAuth({ database, emailAddress, password: true, oauth: { acme: false } })
  // @ts-expect-error it isn't one switch
  createAuth({ database, emailAddress, password: true, logs: false })
  // @ts-expect-error passwords need emails or texts
  createAuth({ database, oauth, password: true })
}

// Without a choice, codes go everywhere the app can send them. configuration_errors.test.ts checks what
// the errors say.
export const codeChannels = (anything: any, code?: CodeOptions): void => {
  createAuth({ database, emailAddress, signinCode: {} })
  createAuth({ database, emailAddress, password: {} })
  createAuth({ database, emailAddress, signinCode: { emailAddress: true, phoneNumber: false } })
  createAuth({ database, emailAddress, signinCode: { emailAddress: true, phoneNumber: flag } })
  createAuth({ database, emailAddress, password, signinCode: code })
  createAuth({ database, emailAddress, password, signinCode: anything })
  createAuth({ database, emailAddress: anything, passkey: {}, signinCode })

  createAuth({
    database,
    emailAddress,
    phoneNumber: flag ? phoneNumber : undefined,
    signinCode: { phoneNumber: flag, emailAddress: true }
  })

  // @ts-expect-error there are no phone numbers
  createAuth({ database, emailAddress, signinCode: { phoneNumber: true } })
  // @ts-expect-error there are no email addresses
  createAuth({ database, phoneNumber, password: { reset: { emailAddress: true } } })
  // @ts-expect-error false doesn't turn on the other one
  createAuth({ database, emailAddress, phoneNumber, signinCode: { emailAddress: false } })
  // @ts-expect-error false doesn't turn on the other one
  createAuth({ database, emailAddress, phoneNumber, password: { reset: { phoneNumber: false } } })

  // The app's own properties can be in other variables, but here one could be a misspelled choice.
  const misspelled = { emailAddress: true, email: true }
  const misspelledOff = { enabled: false, email: true } as const
  const text = { enabled: "false" }
  // @ts-expect-error email
  createAuth({ database, emailAddress, signinCode: misspelled })
  // @ts-expect-error email
  createAuth({ database, emailAddress, password, signinCode: misspelledOff })
  // @ts-expect-error email
  createAuth({ database, emailAddress, signinCode: flag ? { emailAddress: true } : misspelled })
  // @ts-expect-error email
  createAuth({ database, emailAddress, password: { reset: misspelled } })

  // oxfmt-ignore
  // @ts-expect-error email
  createAuth({ database, emailAddress, password: { twoFactor: { emailAddress: true, identityVerification: misspelled } } })

  // @ts-expect-error a string
  createAuth({ database, emailAddress, signinCode: text })
  // @ts-expect-error a string
  createAuth({ database, emailAddress, password: { reset: text } })
  // @ts-expect-error a string
  createAuth({ database, emailAddress, password: text })

  // What is off can choose anything.
  createAuth({
    database,
    emailAddress,
    password: { reset: { enabled: false, emailAddress: false } },
    signinCode: { enabled: false, phoneNumber: true }
  })

  const passwordOnly = { database, emailAddress, password }
  createAuth(flag ? passwordOnly : { database, emailAddress, signinCode })
}

export const callbacks = (): void => {
  const auth = createAuth({
    database,
    emailAddress: {
      sendCode: async ({ to, code, purpose, request }) => {
        to satisfies string
        code satisfies string
        request satisfies Request
        // @ts-expect-error for phone numbers
        void (purpose === "phone_number_update")

        switch (purpose) {
          case "signup":
          case "signin":
          case "email_address_update":
          case "identity_verification":
          case "password_reset":
          case "two_factor":
            return
          default:
            purpose satisfies never
        }
      }
    },
    phoneNumber: {
      sendCode: async ({ to, code, purpose, request }) => {
        to satisfies string
        code satisfies string
        request satisfies Request
        // @ts-expect-error for email addresses
        void (purpose === "email_address_update")

        switch (purpose) {
          case "signup":
          case "signin":
          case "phone_number_update":
          case "identity_verification":
          case "password_reset":
          case "two_factor":
            return
          default:
            purpose satisfies never
        }
      }
    },
    signinCode: true,
    oauth: {
      acme: {
        ...provider,
        getUser: async (token) => ({ ...(await provider.getUser(token)), a: 1 })
      }
    },
    onSignin: ({ userId }) => {
      userId satisfies string
    },
    applicationActions: ["export_data"]
  })

  // @ts-expect-error not in applicationActions
  void auth.startApplicationAction(new Request("a"), { action: "export" })
  void auth.getOAuthUser("a").then(({ a }) => a satisfies number)
  void createAuthClient<typeof auth>().sendAction("start_oauth_signin", { provider: "acme" })
}

export const senders = (
  sendEmail: (delivery: EmailCodeDelivery) => Promise<void>,
  sendText: (delivery: PhoneCodeDelivery) => Promise<void>,
  sendNothing: (delivery: { purpose: "signin" }) => Promise<void>
): void => {
  createAuth({
    database,
    emailAddress: { sendCode: sendEmail },
    phoneNumber: { sendCode: sendText },
    password: true
  })

  // @ts-expect-error texts have other purposes
  createAuth({ database, phoneNumber: { sendCode: sendEmail }, password: true })
  // @ts-expect-error it doesn't take every purpose
  createAuth({ database, emailAddress: { sendCode: sendNothing }, password: true })
  // @ts-expect-error there is no way to send codes
  createAuth({ database, emailAddress: {}, password: true })
  // @ts-expect-error one function sends every code
  createAuth({ database, emailAddress: { ...emailAddress, sendSigninEmailCode: send }, password })
}
