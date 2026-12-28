import type { DatabaseRecords } from "@auth-ts/auth/adapters"
import {
  type Auth,
  type AuthDatabase,
  type AuthOptions,
  type ConfiguredAuth,
  createAuth,
  type OAuthProvider,
  type PasskeyOptions,
  type PasswordUpdateSession,
  type Session,
  type SessionJWTOptions,
  type SessionOptions,
  type SetCookie,
  type SignupSession,
  type User
} from "../../src/index"
import { createAuthClient } from "../../src/client"

// Only compiled, against the source here and the published package in declarations.test.ts.
declare const database: AuthDatabase
declare const acme: OAuthProvider
declare const setCookie: SetCookie
declare const flag: boolean
declare const anything: any

const send = async (): Promise<void> => {}

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

type MethodOf<T> = Extract<keyof T, string>

/** Every method of the first type is in the second, and the other way around. */
const has = <T, Names extends keyof Auth>(_equal: Equal<MethodOf<T>, Names>): void => {}

// Every setup has these, so a new method fails here until someone decides who gets it.
type Shared =
  | "handleRequest"
  | "cleanDatabase"
  | "validateRequestSessionToken"
  | "validateRequestSessionDeletionSessionToken"
  | "validateRequestAccountDeletionSessionToken"
  | "getUser"
  | "getUserSessions"
  | "getDeviceSessions"
  | "deleteUserSessions"
  | "deleteAllSessions"

// These also work without the jwt option, with a key in the call.
type JWTs = "createSessionJWT" | "validateSessionJWT"

type Signup = "validateRequestSignupSessionToken"
type EmailAddress = "validateRequestEmailAddressUpdateSessionToken"
type PhoneNumber = "validateRequestPhoneNumberUpdateSessionToken"
type Identity = "validateRequestIdentityVerificationSessionToken"
type IdentityEmail = Identity | "getIdentityVerificationSessionUserEmailAddress"
type IdentityPhone = Identity | "getIdentityVerificationSessionUserPhoneNumber"

type EmailCode =
  | "validateRequestEmailCodeSigninSessionToken"
  | "getEmailCodeSigninSessionUserEmailAddress"

type PhoneCode =
  | "validateRequestPhoneCodeSigninSessionToken"
  | "getPhoneCodeSigninSessionUserPhoneNumber"

type Password = "validateRequestPasswordUpdateSessionToken"
type Reset = "validateRequestPasswordResetToken"

type SavedPasskeys =
  | "getUserPasskeys"
  | "getUserPasskeyCount"
  | "getPasskey"
  | "getWebauthnAuthenticatorName"

type Passkeys =
  | SavedPasskeys
  | "createPasskeySigninAttempt"
  | "validateRequestPasskeyRegistrationSessionToken"
  | "validateRequestPasskeyDeletionSessionToken"

type PasskeyOnly =
  | "validateRequestPasskeyOnlyUpdateSessionToken"
  | "validateRequestAccountRecoverySessionToken"

type RecoveryCodes =
  | "getUserRecoveryCodeCount"
  | "validateRequestRecoveryCodeGenerationSessionToken"

type OAuth =
  | "getUserOAuthAccounts"
  | "getOAuthAccount"
  | "getOAuthAccessToken"
  | "getOAuthUser"
  | "validateRequestOAuthSigninSessionToken"
  | "validateRequestOAuthAccountConnectionSessionToken"
  | "validateRequestOAuthAccountDisconnectionSessionToken"

type SavedTwoFactor =
  | RecoveryCodes
  | "getUserTwoFactorMethods"
  | "validateRequestTwoFactorDeletionSessionToken"

type TwoFactor =
  | SavedTwoFactor
  | "validateRequestTwoFactorVerificationSessionToken"
  | "validateRequestTwoFactorRegistrationSessionToken"

type ApplicationActions =
  | "startApplicationAction"
  | "completeApplicationAction"
  | "validateRequestApplicationActionSessionToken"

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

const password = { sendPasswordResetEmailCodeEmail: send }
const signinCode = { sendSigninEmailCode: send }
const totp = { issuer: "Example", encryptionKey: "a test key with at least 32 characters" }
const key = "a session jwt secret with 32 characters"
const email = { database, emailAddress, signinCode }
const withPassword = { database, emailAddress, password }

type Basic = Shared | JWTs
type EmailOnly = Basic | Signup | EmailAddress | IdentityEmail | EmailCode
type PasswordOnly =
  | Basic
  | Signup
  | EmailAddress
  | Password
  | Reset
  | "getPasswordResetUserEmailAddress"
type PhoneOnly = Basic | Signup | PhoneNumber | IdentityPhone | PhoneCode
type OAuthOnly = Basic | Identity | OAuth

const emailAuth = createAuth(email)
const useEverything = (_auth: Auth): void => {}

export const singleMethods = async (request: Request): Promise<void> => {
  has<typeof emailAuth, EmailOnly>(true)

  const passwordAuth = createAuth(withPassword)
  has<typeof passwordAuth, PasswordOnly>(true)

  const phoneAuth = createAuth({
    database,
    phoneNumber,
    signinCode: { sendSigninPhoneCode: send }
  })

  has<typeof phoneAuth, PhoneOnly>(true)

  const oauthAuth = createAuth({ database, oauth: { acme } })
  has<typeof oauthAuth, OAuthOnly>(true)

  await emailAuth.validateRequestSessionDeletionSessionToken(request)
  // @ts-expect-error no two-step verification
  await emailAuth.validateRequestTwoFactorDeletionSessionToken(request)
  // @ts-expect-error no providers
  await emailAuth.getOAuthUser("a")
  // @ts-expect-error no passkeys
  await emailAuth.getUserPasskeys("a")
  // Returns the current account without account switching.
  await emailAuth.getDeviceSessions(request)
  // @ts-expect-error no application actions
  await emailAuth.startApplicationAction(request, { action: "export_data" })
  // @ts-expect-error no jwt option
  await emailAuth.validateRequestSessionJWT(request)
  // @ts-expect-error nobody can sign in with a code
  await passwordAuth.validateRequestEmailCodeSigninSessionToken(request)
  // @ts-expect-error no email addresses
  await phoneAuth.getIdentityVerificationSessionUserEmailAddress("a")
  // @ts-expect-error nobody signs up without a provider
  await oauthAuth.validateRequestSignupSessionToken(request)
}

export const everything = (): void => {
  const auth = createAuth({
    database,
    username: {},
    emailAddress,
    phoneNumber,
    password: {
      sendPasswordResetEmailCodeEmail: send,
      sendPasswordResetPhoneCode: send,
      twoFactor: { totp }
    },
    passkey: { allowPasskeyOnly: true },
    signinCode: { sendSigninEmailCode: send, sendSigninPhoneCode: send },
    oauth: { acme },
    session: { accountSwitching: true },
    jwt: { key, algorithm: "ES256" },
    setCookie,
    applicationActions: ["export_data"]
  })

  has<typeof auth, keyof Auth>(true)
  useEverything(auth)
}

export const addedOptions = (): void => {
  const passkey = createAuth({ ...email, passkey: {} })
  has<typeof passkey, EmailOnly | Passkeys>(true)
  const passkeyOnly = createAuth({ ...email, passkey: { allowPasskeyOnly: true } })
  has<typeof passkeyOnly, EmailOnly | Passkeys | PasskeyOnly | RecoveryCodes>(true)

  const twoFactor = createAuth({
    ...withPassword,
    password: { ...password, twoFactor: { totp } }
  })

  has<typeof twoFactor, PasswordOnly | TwoFactor | IdentityEmail>(true)
  const username = createAuth({ ...email, username: {} })
  has<typeof username, EmailOnly | "validateRequestUsernameUpdateSessionToken">(true)
  const actions = createAuth({ ...email, applicationActions: ["export_data"] })
  has<typeof actions, EmailOnly | ApplicationActions>(true)
  const switching = createAuth({ ...email, session: { accountSwitching: true } })
  has<typeof switching, EmailOnly>(true)

  const oneAccount = createAuth({ ...email, session: { accountSwitching: false } })
  has<typeof oneAccount, EmailOnly>(true)

  // As a variable, [] is a never[].
  const withoutNames = { ...email, applicationActions: [] } satisfies AuthOptions
  const noActions = createAuth(withoutNames)
  has<typeof noActions, EmailOnly>(true)
  const someNames: string[] = []
  const someActions = createAuth({ ...email, applicationActions: someNames })
  has<typeof someActions, EmailOnly | ApplicationActions>(true)

  const none = createAuth({
    ...email,
    oauth: {},
    session: { accountSwitching: false },
    applicationActions: []
  })

  has<typeof none, EmailOnly>(true)
}

export const sessionJWTs = (options: SessionJWTOptions): void => {
  const secret = createAuth({ ...email, setCookie, jwt: { key } })
  has<typeof secret, EmailOnly | "validateRequestSessionJWT">(true)
  const publicKey = createAuth({ ...email, setCookie, jwt: { key, algorithm: "EdDSA" } })
  has<typeof publicKey, EmailOnly | "validateRequestSessionJWT" | "getJWKS">(true)
  // It can't save the JWT.
  const withoutCookie = createAuth({ ...email, jwt: { key } })
  has<typeof withoutCookie, EmailOnly>(true)
  // It reads the database instead. The others throw, whatever is in the call.
  const off = createAuth({ ...email, jwt: { enabled: false, algorithm: "ES256" } })
  has<typeof off, Exclude<EmailOnly, JWTs> | "validateRequestSessionJWT">(true)
  const dynamic = createAuth({ ...email, jwt: { enabled: flag, key } })
  has<typeof dynamic, EmailOnly | "validateRequestSessionJWT">(true)

  // The key is for the one that uses HS256, so there are no public keys.
  const either = createAuth({
    ...email,
    setCookie,
    jwt: flag ? { enabled: false, algorithm: "ES256" } : { key }
  })

  has<typeof either, EmailOnly | "validateRequestSessionJWT">(true)
  // It may not be there, and then a call can have its own key.
  const maybeOff = createAuth({ ...email, ...(flag && { jwt: { enabled: false } as const }) })
  has<typeof maybeOff, EmailOnly | "validateRequestSessionJWT">(true)
  const widened = createAuth({ ...email, jwt: options })
  has<typeof widened, EmailOnly | "validateRequestSessionJWT" | "getJWKS">(true)
}

// What was saved can still be read, and the flows that the server still accepts can be finished.
export const turnedOff = (): void => {
  const passkey = createAuth({ ...email, passkey: { enabled: false, allowPasskeyOnly: true } })
  has<typeof passkey, EmailOnly | SavedPasskeys | "getUserRecoveryCodeCount">(true)

  const passwords = createAuth({
    ...email,
    password: { ...password, enabled: false, twoFactor: { totp } }
  })

  has<typeof passwords, EmailOnly | SavedTwoFactor>(true)

  const twoFactor = createAuth({
    ...withPassword,
    password: { ...password, twoFactor: { enabled: false, totp } }
  })

  has<
    typeof twoFactor,
    | PasswordOnly
    | IdentityEmail
    | Exclude<TwoFactor, "validateRequestTwoFactorRegistrationSessionToken">
  >(true)

  // People can still manage their accounts while every provider is off.
  const oauth = createAuth({ ...email, oauth: { acme: { ...acme, enabled: false } } })
  has<typeof oauth, EmailOnly | OAuth>(true)
}

// What isn't known until the app runs stays available.
export const widened = (
  options: AuthOptions,
  passkeyOptions: PasskeyOptions,
  sessionOptions: SessionOptions
): void => {
  const auth = createAuth(options)
  has<typeof auth, keyof Auth>(true)
  const unknown = createAuth(anything)
  has<typeof unknown, keyof Auth>(true)

  const unknownOptions = createAuth({
    ...email,
    passkey: anything,
    session: anything,
    applicationActions: anything
  })

  has<
    typeof unknownOptions,
    EmailOnly | Passkeys | PasskeyOnly | RecoveryCodes | ApplicationActions
  >(true)

  const providers = createAuth<{ acme: OAuthProvider }>({ database, oauth: { acme } })
  has<typeof providers, keyof Auth>(true)
  const enabled = createAuth({ ...email, passkey: { enabled: flag } })
  has<typeof enabled, EmailOnly | Passkeys>(true)
  const spread = createAuth({ ...email, ...(flag && { passkey: {} }) })
  has<typeof spread, EmailOnly | Passkeys>(true)
  const passkey = createAuth({ ...email, passkey: passkeyOptions })
  has<typeof passkey, EmailOnly | Passkeys | PasskeyOnly | RecoveryCodes>(true)
  const session = createAuth({ ...email, session: sessionOptions })
  has<typeof session, EmailOnly>(true)
}

// Each side's methods, but not the ones that would need parts of both.
export const conditional = (): void => {
  const auth = createAuth(
    flag
      ? { database, emailAddress, signinCode }
      : { database, phoneNumber, password: { sendPasswordResetPhoneCode: send } }
  )

  has<typeof auth, EmailOnly | PhoneNumber | Password | Reset | "getPasswordResetUserPhoneNumber">(
    true
  )
}

// A generic function can use everything, and its caller gets the methods for their type.
const createWithPasskey = <Passkey extends PasskeyOptions>(passkey: Passkey) => {
  const auth = createAuth({ ...email, passkey })

  const use = async (request: Request) => [
    await auth.validateRequestSessionToken(request),
    await auth.getUserPasskeys("a"),
    await auth.getUserRecoveryCodeCount("a")
  ]

  return { auth, use }
}

const createWithOptions = <Options extends AuthOptions>(options: Options) => {
  const auth = createAuth(options)
  const use = async () => [await auth.getUser("a"), await auth.getOAuthUser("a")]
  return { auth, use }
}

// The option that is added here replaces the caller's, so their type can't decide.
const createWithActions = <Options extends AuthOptions>(options: Options) =>
  createAuth({ ...options, applicationActions: ["export_data"] })

export const generic = (): void => {
  const { auth: on } = createWithPasskey({ allowPasskeyOnly: false })
  has<typeof on, EmailOnly | Passkeys>(true)
  const { auth: off } = createWithPasskey({ enabled: false } as const)
  has<typeof off, EmailOnly | SavedPasskeys>(true)
  const { auth } = createWithOptions(email)
  has<typeof auth, EmailOnly>(true)
  // @ts-expect-error no passkeys
  void auth.getUserPasskeys("a")
  // @ts-expect-error no passkeys
  void createAuthClient<typeof auth>().sendAction("start_passkey_signin")
  const { auth: widest } = createWithOptions<AuthOptions>(email)
  has<typeof widest, keyof Auth>(true)
  const withActions = createWithActions({ ...email, applicationActions: [] })
  has<Pick<typeof withActions, ApplicationActions>, ApplicationActions>(true)
}

// Helpers name the methods they need. Partial is for ones that not every app has.
const getProfile = async (auth: Pick<Auth, "getUser" | "getUserSessions">, userId: string) =>
  [await auth.getUser(userId), await auth.getUserSessions(userId)] as const

const exportUser = async (
  auth: Pick<Auth, "getUser"> & Partial<Pick<Auth, "getUserPasskeys">>,
  userId: string
) => [await auth.getUser(userId), (await auth.getUserPasskeys?.(userId)) ?? []] as const

export const helpers = async (options: AuthOptions): Promise<void> => {
  const passkeyAuth = createAuth({ ...email, passkey: {} })
  await getProfile(emailAuth, "a")
  await getProfile(passkeyAuth, "a")
  await exportUser(emailAuth, "a")
  await exportUser(passkeyAuth, "a")
  useEverything(createAuth(options))
  // @ts-expect-error it doesn't have every method
  useEverything(emailAuth)
  const annotatedOptions: AuthOptions = email
  const annotated: Auth = createAuth(annotatedOptions)
  useEverything(annotated)
}

const provider = {
  ...acme,
  getUser: async (token: string) => ({ ...(await acme.getUser(token)), region: "US" })
}

const setup = { ...email, oauth: { acme: provider }, applicationActions: ["export"] as const }

const wrap = <Options extends AuthOptions>(options: Options) => createAuth(options)
const direct = createAuth(setup)
const wrapped = wrap(setup)
const annotated: ConfiguredAuth<typeof setup> = direct

// All three know the provider's user and the names in applicationActions.
export const configured = async (request: Request): Promise<void> => {
  has<typeof wrapped, MethodOf<typeof direct> & keyof Auth>(true)
  has<typeof annotated, MethodOf<typeof direct> & keyof Auth>(true)
  wrapped satisfies typeof direct
  annotated satisfies typeof direct

  const directUser = await direct.getOAuthUser("a")
  directUser.region satisfies string
  const wrappedUser = await wrapped.getOAuthUser("a")
  wrappedUser.region satisfies string
  const annotatedUser = await annotated.getOAuthUser("a")
  annotatedUser.region satisfies string

  await direct.startApplicationAction(request, { action: "export" })
  await wrapped.startApplicationAction(request, { action: "export" })
  await annotated.startApplicationAction(request, { action: "export" })
  // @ts-expect-error not in applicationActions
  await direct.startApplicationAction(request, { action: "import" })
  // @ts-expect-error not in applicationActions
  await wrapped.startApplicationAction(request, { action: "import" })
  // @ts-expect-error not in applicationActions
  await annotated.startApplicationAction(request, { action: "import" })

  const fromDirect = await direct.validateRequestApplicationActionSessionToken(request)
  fromDirect.applicationActionSession.action satisfies "export"
  const fromWrapped = await wrapped.validateRequestApplicationActionSessionToken(request)
  fromWrapped.applicationActionSession.action satisfies "export"
  const fromAnnotated = await annotated.validateRequestApplicationActionSessionToken(request)
  fromAnnotated.applicationActionSession.action satisfies "export"

  const client = createAuthClient<typeof annotated>()
  await client.sendAction("start_oauth_signin", { provider: "acme" })
  // @ts-expect-error no passkeys
  await client.sendAction("start_passkey_signin")

  const named = createAuth<{ acme: typeof provider }>({ ...email, oauth: { acme: provider } })
  const namedUser = await named.getOAuthUser("a")
  namedUser.region satisfies string
}

// Inside, any action could be one of theirs.
export const insideWrapper = async <Options extends AuthOptions>(
  options: Options,
  request: Request
): Promise<Auth> => {
  const auth = createAuth(options)
  await auth.startApplicationAction(request, { action: "export" })
  const user = await auth.getOAuthUser("a")
  user.id satisfies string
  return auth
}

// The client still finds the configuration, and the types of the results stay.
export const inferred = async (request: Request): Promise<void> => {
  const auth = createAuth({
    ...email,
    oauth: {
      acme: { ...acme, getUser: async (token) => ({ ...(await acme.getUser(token)), plan: token }) }
    },
    applicationActions: ["export_data"]
  })

  const user = await auth.getOAuthUser("a")
  user.plan satisfies string
  await auth.startApplicationAction(request, { action: "export_data" })
  // @ts-expect-error not in applicationActions
  await auth.startApplicationAction(request, { action: "import_data" })

  const { applicationActionSession } =
    await auth.validateRequestApplicationActionSessionToken(request)

  applicationActionSession.action satisfies "export_data"

  const client = createAuthClient<typeof auth>()
  await client.sendAction("start_oauth_signin", { provider: "acme" })
  // @ts-expect-error no passkeys
  await client.sendAction("start_passkey_signin")
}

// Check every nested session, including flows where the app only needs a few IDs.
type SessionValidator = Extract<keyof Auth, `validateRequest${string}Token`>
type ResultOf<M extends keyof Auth> = Awaited<ReturnType<Auth[M]>>
type SessionOf<M extends SessionValidator> = Exclude<ResultOf<M>[keyof ResultOf<M>], string>
type PrivateField =
  | `${string}Hash`
  | `${string}Salt`
  | `${string}PublicKey`
  | "password"
  | "hasPassword"
  | "initialPassword"
  | "emailCodeSent"
  | "phoneCodeSent"
  | "totpKey"
  | "codeVerifier"
  | "state"
  | "accessToken"
  | "refreshToken"
  | "accessTokenExpiresAt"
  | "refreshLockExpiresAt"
type PrivatePasskeyField = PrivateField | "webauthnCredentialId" | "webauthnAuthenticatorId"
type PrivateSessionFields = {
  [M in SessionValidator]: Extract<keyof SessionOf<M>, PrivateField>
}[SessionValidator]
const noPrivateFields = <_Fields extends never>(): void => {}
noPrivateFields<PrivateSessionFields>()
noPrivateFields<Extract<keyof User | keyof Session | keyof SignupSession, PrivateField>>()
noPrivateFields<Extract<keyof ResultOf<"getUser">, PrivateField>>()
noPrivateFields<Extract<keyof ResultOf<"getPasskey">, PrivatePasskeyField>>()
noPrivateFields<Extract<keyof ResultOf<"getUserPasskeys">[number], PrivatePasskeyField>>()
noPrivateFields<Extract<keyof ResultOf<"getOAuthAccount">, PrivateField>>()
noPrivateFields<Extract<keyof ResultOf<"getUserOAuthAccounts">[number], PrivateField>>()

export const publicResults = async (auth: Auth, request: Request): Promise<void> => {
  const { session, sessionToken } = await auth.validateRequestSessionToken(request)
  session satisfies Session
  sessionToken satisfies string
  await auth.createSessionJWT(session)
  const user = await auth.getUser(session.userId)
  user satisfies User
  const { signupSession } = await auth.validateRequestSignupSessionToken(request)
  signupSession satisfies SignupSession
  signupSession.passkeyRegistrationChallenge satisfies Uint8Array | null
  signupSession.passkeyWebauthnCredentialId satisfies Uint8Array | null
  const { passwordResetSession } = await auth.validateRequestPasswordResetToken(request)
  passwordResetSession.identityVerified satisfies boolean
  const { passwordUpdateSession } = await auth.validateRequestPasswordUpdateSessionToken(request)
  passwordUpdateSession satisfies PasswordUpdateSession
  passwordUpdateSession.identityVerified satisfies boolean
  passwordUpdateSession.userPasswordVerified satisfies boolean
  const account = await auth.getOAuthAccount("a")
  const token = await auth.getOAuthAccessToken(account.id)
  token satisfies string
}

// Adapters still work with the full records.
export const storedFields = (records: DatabaseRecords): void => {
  records.user.passwordHash satisfies Uint8Array | null
  records.user.passwordSalt satisfies Uint8Array | null
  records.session.secretHash satisfies Uint8Array
  records.verification.codeHash satisfies Uint8Array | null
  records.passkey.cosePublicKey satisfies Uint8Array
}
