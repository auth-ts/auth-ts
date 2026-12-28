import {
  type AuthDatabase,
  type AuthOptions,
  type CookiesOptions,
  createAuth,
  type OAuthProvider,
  type PasskeyOptions,
  type PasswordOptions,
  type SigninCodeOptions
} from "../../src/index"
import { createAuthClient } from "../../src/client"

// Only compiled, against the source here and the published package in declarations.test.ts.
declare const database: AuthDatabase
declare const provider: OAuthProvider
declare const flag: boolean

const send = async (): Promise<void> => {}

const withoutIdentity = {
  sendSignupEmailAddressVerificationCodeEmail: send,
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send
}

const phoneWithoutIdentity = {
  sendSignupPhoneNumberVerificationCode: send,
  sendPhoneNumberUpdateNewPhoneNumberVerificationCode: send
}

const emailAddress = { ...withoutIdentity, sendIdentityVerificationEmailCode: send }
const phoneNumber = { ...phoneWithoutIdentity, sendIdentityVerificationPhoneCode: send }
const password = { sendPasswordResetEmailCodeEmail: send }
const signinCode = { sendSigninEmailCode: send }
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

// A variable can have the app's own properties, which don't change what the client suggests. Settings that
// are only known when the app runs still leave their actions available.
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

export const dynamicSettings = (options: AuthOptions, code?: SigninCodeOptions): void => {
  createAuth(options)
  createAuth({ ...options, basePath: "/auth" })
  // @ts-expect-error misspelled
  createAuth({ ...options, basePat: "/auth" })
  createAuth({ database, emailAddress, passkey: {}, signinCode: code })
  createAuth({ ...options, jwt: { algorithm: "ES256", key: ["a", "b"] } })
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

export const signinCodeWrapper = <SigninCode extends SigninCodeOptions>(
  signinCode: SigninCode
): void => {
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

export const secondSteps = (): void => {
  // @ts-expect-error a stolen password could add an authenticator app
  createAuth({
    database,
    emailAddress: withoutIdentity,
    password: { ...password, twoFactor: { totp } }
  })

  // @ts-expect-error a stolen password could add an authenticator app
  createAuth({
    database,
    phoneNumber: phoneWithoutIdentity,
    password: { sendPasswordResetPhoneCode: send, twoFactor: { totp } }
  })

  // @ts-expect-error a stolen password could add an authenticator app
  createAuth({
    database,
    emailAddress: withoutIdentity,
    phoneNumber: phoneWithoutIdentity,
    password: { ...password, twoFactor: { enabled: true, totp } }
  })

  const variable = {
    database,
    emailAddress: withoutIdentity,
    password: { ...password, twoFactor: { totp } }
  }

  // @ts-expect-error a variable is no different
  createAuth(variable)

  // It might be off, so only createSharedServer can tell.
  createAuth({
    database,
    emailAddress: withoutIdentity,
    password: { ...password, twoFactor: { enabled: flag, totp } }
  })

  createAuth({
    database,
    emailAddress: withoutIdentity,
    password: { ...password, twoFactor: flag ? { totp } : undefined }
  })

  createAuth({
    database,
    emailAddress: withoutIdentity,
    password: { ...password, enabled: flag, twoFactor: { totp } }
  })

  const widened = {
    database,
    emailAddress: withoutIdentity,
    password: { ...password, twoFactor: { enabled: false, totp } }
  }

  createAuth(widened)

  createAuth({ database, emailAddress, password: { ...password, twoFactor: { totp } } })

  createAuth({
    database,
    emailAddress: withoutIdentity,
    phoneNumber,
    password: { ...password, twoFactor: { totp } }
  })

  createAuth({
    database,
    emailAddress: withoutIdentity,
    password: { ...password, twoFactor: { totp, sendTwoFactorEmailCode: send } }
  })

  createAuth({
    database,
    emailAddress: withoutIdentity,
    password: { ...password, twoFactor: { totp, enabled: false } }
  })

  createAuth({
    database,
    emailAddress: withoutIdentity,
    password: {
      ...password,
      twoFactor: { totp, ...(flag && { sendTwoFactorEmailCode: send }) }
    }
  })

  createAuth({
    database,
    emailAddress: { ...withoutIdentity, ...(flag && { sendIdentityVerificationEmailCode: send }) },
    password: { ...password, twoFactor: flag ? { totp } : undefined }
  })
}

// configuration_errors.test.ts checks what the errors say.
export const identityChecks = (anything: any, code?: SigninCodeOptions): void => {
  // @ts-expect-error sendIdentityVerificationEmailCode
  createAuth({ database, emailAddress: withoutIdentity, signinCode })
  // @ts-expect-error sendIdentityVerificationEmailCode
  createAuth({ database, emailAddress: withoutIdentity, password, passkey: {} })
  // @ts-expect-error sendIdentityVerificationEmailCode
  createAuth({ database, emailAddress: withoutIdentity, password, passkey: { enabled: false } })
  // @ts-expect-error sendIdentityVerificationEmailCode
  createAuth({ database, emailAddress: withoutIdentity, password, signinCode: code })
  // @ts-expect-error sendIdentityVerificationPhoneCode
  createAuth({ database, emailAddress, phoneNumber: phoneWithoutIdentity, password, passkey: {} })

  createAuth({ database, emailAddress: withoutIdentity, password })
  createAuth({ database, emailAddress: withoutIdentity, password, passkey: undefined })
  createAuth({ database, emailAddress: withoutIdentity, password, signinCode: anything })
  createAuth({ database, emailAddress: anything, passkey: {}, signinCode })
  createAuth({ database, emailAddress: withoutIdentity, phoneNumber, password })

  createAuth({
    database,
    phoneNumber: phoneWithoutIdentity,
    password: { sendPasswordResetPhoneCode: send }
  })

  const passwordOnly = { database, emailAddress: withoutIdentity, password }
  createAuth(flag ? passwordOnly : { database, emailAddress, signinCode })
  // @ts-expect-error one of them has no sendIdentityVerificationEmailCode
  createAuth(flag ? passwordOnly : { ...passwordOnly, signinCode })
}

export const passwordOnlyWrapper = <Password extends PasswordOptions>(password: Password): void => {
  createAuth({ database, emailAddress: withoutIdentity, password })
}

export const callbacks = (): void => {
  const auth = createAuth({
    database,
    emailAddress,
    signinCode: {
      sendSigninEmailCode: async (address, code) => {
        address satisfies string
        code satisfies string
      }
    },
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
