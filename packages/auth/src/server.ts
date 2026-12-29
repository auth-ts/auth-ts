import { encodeBase64 } from "@oslojs/encoding"
import type { ActionOption, AuthMethod } from "./action_definitions"
import { type ResolvedSessionOptions, resolveSessionOptions, type SessionOptions } from "./session"
import {
  type ResolvedSessionJWTOptions,
  resolveSessionJWTOptions,
  type SessionJWTOptions
} from "./session_jwt"
import {
  type CodeChannels,
  type CodeOptions,
  checkChosenCodeChannels,
  checkCodeChannels,
  codeChannels,
  getChosenCodeChannels,
  getCodeChannels
} from "./code_delivery"
import { AuthDatabase, cleanDatabase, cleanRateLimits } from "./database"
import type { DatabaseAdapter } from "./database_adapter"
import type { DeviceSession } from "./device_session"
import { createDrizzleAuthDatabase, type DrizzleDatabaseOptions } from "./drizzle"
import {
  type EmailAddressOptions,
  emailOptionNames,
  type Emails,
  type PasskeyOptions,
  type PasswordNotifications
} from "./emails"
import type { PhoneNumberOptions } from "./phone_messages"
import type {
  TOTPOptions,
  TwoFactorNotifications,
  TwoFactorOptions,
  TwoFactorPhoneOptions
} from "./two_factor_options"
import { type Feature, isFeatureConfigured, resolveFeature } from "./feature_options"
import { type IdColumns, resolveIds } from "./ids"
import type { AllowSignin, LifecycleOptions } from "./lifecycle"
import type { ActionContext, ActionLogger, LoggingOptions } from "./logging"
import {
  backgroundJobClearData,
  isDevelopment,
  logActionInternalError,
  logBackgroundJobError,
  logBackgroundJobRun,
  logBackgroundJobRunCompletion
} from "./logging"
import type { OAuthProvider } from "./oauth"
import { checkAuthOptions, checkURL } from "./option_checks"
import { resolveBasePath } from "./base_path"
import { generateLongItemId } from "./random"
import {
  DatabaseLimit,
  DatabaseRefillLimit,
  Limit,
  MemoryLimit,
  type RateLimitConfig,
  type RateLimiter,
  resolveRateLimit,
  unlimited
} from "./ratelimit"
import type { CookiesOptions, SetCookie } from "./cookies"
import { hasWebauthnUserHandles } from "./schema"
import { Semaphore } from "./semaphore"
import type { AllowSignup } from "./signup"
import type { ValidatePassword } from "./user"
import { webauthnAuthenticatorsJSON } from "./webauthn_authenticators"

interface BaseAuthOptions extends LifecycleOptions {
  /**
   * Where accounts are stored: Drizzle as `{ db }`, a `MongoDatabase`, the result of
   * `createAuthDatabase` for your own SQL functions, or your own `DatabaseAdapter`
   * from `@auth-ts/auth/adapters`.
   */
  database: DrizzleDatabaseOptions | DatabaseAdapter
  origin?: string
  trustedOrigins?: string[]
  cookies?: CookiesOptions
  setCookie?: SetCookie
  session?: SessionOptions
  /**
   * Lets your server check who the user is without reading the database. Off by default. `false` is
   * the same as `{ enabled: false }`. It needs a `key`, so there's no `true`.
   */
  jwt?: SessionJWTOptions | false
  basePath?: string
  rateLimit?: RateLimitConfig
  allowSignup?: AllowSignup
  allowSignin?: AllowSignin
  logs?: Partial<LoggingOptions>
  clientIPAddressHeader?: string
  clientIPCountryHeader?: string
  /**
   * Lets signed-in users choose a username. With passwords, they can also sign in with it. `false` is
   * the same as `{ enabled: false }`, which keeps the names that people chose.
   */
  username?: Feature<UsernameOptions>
  /** Names of your own sensitive operations, for startApplicationAction. */
  applicationActions?: readonly string[]
}

export interface UsernameOptions {
  /** Set to false to turn usernames off for a while. */
  enabled?: boolean
}

interface PasswordSettings {
  /** Set to false to turn off passwords and resets for a while. */
  enabled?: boolean
  /**
   * How people reset a forgotten password. They can use both `emailAddress` and `phoneNumber` if your app
   * has them, and each request sends one code to one of them. Only allow some with
   * `{ emailAddress: true }`, or turn it off with `false`.
   */
  reset?: Feature<CodeOptions>
  validate?: ValidatePassword
}

export interface PasswordOptions extends PasswordSettings, PasswordNotifications {
  twoFactor?: TwoFactorOptions
}

// There's nowhere to send the notifications without emailAddress.
export interface PasswordPhoneOptions extends PasswordSettings {
  twoFactor?: TwoFactorPhoneOptions
}

type PasskeyWithoutEmailOptions = Pick<PasskeyOptions, "enabled" | "allowPasskeyOnly">

interface SigninMethods {
  /**
   * Lets people sign in with a code. They can use both `emailAddress` and `phoneNumber` if your app has
   * them, and each request sends one code to one of them. Only allow some with `{ emailAddress: true }`.
   * `false` is the same as `{ enabled: false }`.
   */
  signinCode?: Feature<CodeOptions>
  oauth?: Record<string, OAuthProvider>
}

/**
 * Lets people sign in with a password, and reset it. `true` turns on both. `false` is the same as
 * `{ enabled: false }`, which keeps everyone's password.
 */
type Password<Options extends PasswordSettings> = Feature<Options>

/**
 * Lets people sign in with a passkey. `false` is the same as `{ enabled: false }`, which keeps
 * everyone's passkeys.
 */
type Passkey<Options extends PasskeyWithoutEmailOptions> = Feature<Options>

export type AuthOptions = BaseAuthOptions &
  (
    | (SigninMethods & {
        emailAddress: EmailAddressOptions
        phoneNumber?: PhoneNumberOptions | undefined
        password?: Password<PasswordOptions>
        passkey?: Passkey<PasskeyOptions>
      })
    | (SigninMethods & {
        phoneNumber: PhoneNumberOptions
        emailAddress?: undefined
        password?: Password<PasswordPhoneOptions>
        passkey?: Passkey<PasskeyWithoutEmailOptions>
      })
    | {
        emailAddress?: undefined
        phoneNumber?: undefined
        password?: undefined
        passkey?: Passkey<PasskeyWithoutEmailOptions>
        signinCode?: undefined
        oauth: Record<string, OAuthProvider>
      }
  )

export interface SharedServer extends Record<ActionOption, boolean>, LifecycleOptions {
  database: DatabaseAdapter
  // Who makes the IDs of each table, and how the database stores them.
  ids: IdColumns
  // Passkeys are made with a handle of their own, because the user ID isn't known before.
  webauthnUserHandles: boolean
  authMethods: Record<AuthMethod, boolean>
  enabledAuthMethods: Record<AuthMethod, boolean>
  identityVerification: boolean
  // What the database has, even while a method is turned off.
  emailAddressColumn: boolean
  usernameColumns: boolean
  passkeyOnlyTables: boolean
  recoveryCodeTables: boolean
  // Whether people without a password can verify their identity.
  passwordlessIdentityVerification: boolean
  totp: TOTPOptions | null
  oauthProviders: Record<string, OAuthProvider>
  applicationActionNames: readonly string[]
  configuredOrigin: string | null
  trustedOrigins: string[]
  cookieDomain: string | null
  cookiePrefix: string | null
  setCookie: SetCookie | null
  validatePassword: ValidatePassword | null
  allowSignup: AllowSignup
  allowSignin: AllowSignin
  session: ResolvedSessionOptions
  jwt: ResolvedSessionJWTOptions | null
  basePath: string
  emails: Emails
  phoneMessages: PhoneNumberOptions
  twoFactorNotifications: TwoFactorNotifications
  // Where codes go while the method is on.
  signinCodeChannels: CodeChannels
  passwordResetChannels: CodeChannels
  logging: LoggingOptions
  // Whether to print why an action was refused, for whoever is building the app.
  explainRejections: boolean
  clientIPAddressHeader: string
  clientIPCountryHeader: string | null
  cpuIntensiveSemaphore: Semaphore

  userEmailCodeVerificationAuthenticationRateLimit: RateLimiter
  userPasswordAuthenticationRateLimit: RateLimiter
  userPasswordResetCodeVerificationRateLimit: RateLimiter
  userPasswordResetPhoneCodeVerificationRateLimit: RateLimiter
  emailAddressVerificationRateLimit: RateLimiter
  unverifiedEmailAddressEmailRateLimit: RateLimiter
  userEmailRateLimit: RateLimiter
  userEmailCodeRateLimit: RateLimiter
  userSetPasswordRateLimit: RateLimiter
  userSetUsernameRateLimit: RateLimiter
  userPhoneCodeVerificationAuthenticationRateLimit: RateLimiter
  phoneNumberVerificationRateLimit: RateLimiter
  unverifiedPhoneNumberMessageRateLimit: RateLimiter
  userPhoneCodeRateLimit: RateLimiter
  userPhoneMessageRateLimit: RateLimiter
  phoneMessageIntervalRateLimit: RateLimiter
  userPhoneMessageIntervalRateLimit: RateLimiter
  phoneMessageClientIPAddressRateLimit: RateLimiter
  recoveryCodeClientIPAddressRateLimit: RateLimiter
  userRecoveryCodeVerificationRateLimit: RateLimiter
  userTwoFactorCodeVerificationRateLimit: RateLimiter
  userTwoFactorEmailCodeVerificationRateLimit: RateLimiter
  userTwoFactorRegistrationCodeVerificationRateLimit: RateLimiter
  userTwoFactorRegistrationEmailCodeVerificationRateLimit: RateLimiter
  userTwoFactorEmailRateLimit: RateLimiter
  userTwoFactorPhoneMessageRateLimit: RateLimiter
  userTwoFactorPhoneMessageIntervalRateLimit: RateLimiter
  passkeySigninClientIPAddressRateLimit: RateLimiter
  oauthSigninClientIPAddressRateLimit: RateLimiter
  requestRateLimit: RateLimiter
  memoryRateLimits: (Limit | MemoryLimit)[]
  rateLimitsInDatabase: boolean
}

export interface Server extends SharedServer {
  request: Request
  origin: string
  requestOrigin: string
  webauthnRelyingPartyId: string
  extendedSessionToken: string | null
  // With false, the cookies of this sign-in are session cookies.
  rememberMe: boolean
  // Session and remembered device cookies to set, or to delete if the value is empty.
  sessionCookies: Map<string, string>
  // The sessions on this device, once switching has read them.
  deviceSessions: DeviceSession[] | null
  ipAddress: string | null
  ipCountry: string | null
  userAgent: string | null
  https(): boolean
}

// What actions and the OAuth callback get. Functions that also run outside of them take a Server.
export interface ActionServer extends Server, ActionLogger {}

export function getAuthDatabase({ database }: Pick<AuthOptions, "database">): DatabaseAdapter {
  return "findOne" in database ? database : createDrizzleAuthDatabase(database)
}

// Without emailAddress there's nowhere to send any of them.
function getEmails(options: Record<string, unknown>): Emails {
  const emails: Record<string, unknown> = {}

  for (const [name, optionName] of Object.entries(emailOptionNames)) {
    const option = options[optionName] as Record<string, unknown> | undefined
    const send = option?.[name]

    if (typeof send === "function") {
      if (!isFeatureConfigured(options.emailAddress)) {
        throw new Error(`${optionName}.${name} needs emailAddress. Without it, nothing is sent`)
      }

      // It can use the other fields of its option.
      emails[name] = send.bind(option)
    }
  }

  return emails as unknown as Emails
}

function checkTwoFactorOptions(
  twoFactor: Partial<TwoFactorOptions> | boolean | null | undefined
): void {
  if (typeof twoFactor === "boolean") {
    throw new Error(
      "password.twoFactor can't be true or false, because it needs to know its methods. To stop new setups, set enabled to false next to them"
    )
  }

  const totp: unknown = twoFactor?.totp

  // JavaScript can also pass null.
  if (totp === undefined || totp === null) {
    return
  }

  if (typeof totp !== "object" || !("issuer" in totp && "encryptionKey" in totp)) {
    throw new Error("password.twoFactor.totp needs an issuer and an encryptionKey")
  }

  const { issuer } = totp

  if (issuer !== undefined && (typeof issuer !== "string" || issuer === "")) {
    throw new Error("password.twoFactor.totp.issuer must be a string that isn't empty")
  }
}

export function createSharedServer(authOptions: AuthOptions): SharedServer {
  const options = checkAuthOptions(authOptions)
  const session = resolveSessionOptions(options.session ?? undefined)

  const passwordOptions: PasswordOptions | undefined = resolveFeature("password", options.password)
  const passkeyOptions: PasskeyOptions | undefined = resolveFeature("passkey", options.passkey)

  const signinCodeOptions: CodeOptions | undefined = resolveFeature(
    "signinCode",
    options.signinCode
  )

  const usernameOptions = resolveFeature("username", options.username)

  const passwordResetOptions: CodeOptions | undefined = resolveFeature(
    "password.reset",
    passwordOptions?.reset
  )

  const password = passwordOptions !== undefined
  const passkey = passkeyOptions !== undefined
  const passkeyOnly = passkeyOptions?.allowPasskeyOnly === true
  const signinCode = signinCodeOptions !== undefined
  const oauthProviders = options.oauth ?? {}
  const oauth = Object.keys(oauthProviders).length > 0

  // Connected accounts can still be managed while every provider is off.
  const enabledAuthMethods = {
    password: password && passwordOptions.enabled !== false,
    passkey: passkey && passkeyOptions.enabled !== false,
    signinCode: signinCode && signinCodeOptions.enabled !== false,
    oauth
  }

  if (
    !enabledAuthMethods.password &&
    !enabledAuthMethods.signinCode &&
    !Object.values(oauthProviders).some((provider) => provider.enabled !== false)
  ) {
    throw new Error("password, signinCode or an oauth provider must be turned on")
  }

  // Also for false, because leaving one out deletes its column.
  for (const channel of codeChannels) {
    const channelOptions: { sendCode?: unknown } | undefined = options[channel]

    if (isFeatureConfigured(channelOptions) && typeof channelOptions?.sendCode !== "function") {
      throw new Error(`${channel} needs a sendCode function`)
    }
  }

  const emailAddress = isFeatureConfigured(options.emailAddress)
  const phoneNumber = isFeatureConfigured(options.phoneNumber)
  const availableChannels = { emailAddress, phoneNumber }

  if ((password || signinCode) && !emailAddress && !phoneNumber) {
    throw new Error("password and signinCode need emailAddress or phoneNumber")
  }

  const emails = getEmails({
    emailAddress: options.emailAddress,
    password: passwordOptions,
    passkey: passkeyOptions
  })

  const phoneMessages = (
    phoneNumber ? { sendCode: options.phoneNumber!.sendCode.bind(options.phoneNumber) } : {}
  ) as PhoneNumberOptions

  const signinCodeChannels = getCodeChannels(signinCodeOptions ?? {}, availableChannels)

  if (enabledAuthMethods.signinCode) {
    checkCodeChannels("signinCode", signinCodeOptions ?? {}, availableChannels)
  }

  const passwordResetChannels =
    passwordResetOptions?.enabled === false
      ? { emailAddress: false, phoneNumber: false }
      : getCodeChannels(passwordResetOptions ?? {}, availableChannels)

  if (enabledAuthMethods.password && passwordResetOptions?.enabled !== false) {
    checkCodeChannels("password.reset", passwordResetOptions ?? {}, availableChannels)
  }

  checkTwoFactorOptions(passwordOptions?.twoFactor)
  const twoFactorOptions: Partial<TwoFactorOptions> | undefined = passwordOptions?.twoFactor
  const twoFactor = twoFactorOptions !== undefined

  const twoFactorTOTP = Boolean(twoFactorOptions?.totp)

  const { emailAddress: twoFactorEmailCode, phoneNumber: twoFactorPhoneCode } =
    getChosenCodeChannels(twoFactorOptions ?? {})

  checkChosenCodeChannels("password.twoFactor", twoFactorOptions ?? {}, availableChannels)

  if (twoFactor && !twoFactorEmailCode && !twoFactorPhoneCode && !twoFactorTOTP) {
    throw new Error("password.twoFactor needs emailAddress or phoneNumber set to true, or totp")
  }

  // The codes of a second step can always confirm it's the user. These are added to them, for people who
  // haven't set up a second step yet. Everyone else needs one of theirs.
  const twoFactorIdentityOptions: CodeOptions =
    resolveFeature(
      "password.twoFactor.identityVerification",
      twoFactorOptions?.identityVerification
    ) ?? {}

  const twoFactorIdentityVerification = twoFactor && twoFactorIdentityOptions.enabled !== false

  const twoFactorIdentityChannels = twoFactorIdentityVerification
    ? getCodeChannels(twoFactorIdentityOptions, availableChannels)
    : { emailAddress: false, phoneNumber: false }

  if (twoFactorIdentityVerification) {
    checkCodeChannels(
      "password.twoFactor.identityVerification",
      twoFactorIdentityOptions,
      availableChannels
    )
  }

  checkTOTPEncryptionKey(twoFactorOptions?.totp)
  checkOAuthTokenEncryptionKeys(oauthProviders)
  checkCookieDomain(options.cookies?.domain)
  checkCookiePrefix(options.cookies?.prefix)

  const twoFactorRegistration =
    enabledAuthMethods.password && twoFactor && twoFactorOptions.enabled !== false

  const passwordlessIdentityVerification =
    enabledAuthMethods.passkey || enabledAuthMethods.signinCode || enabledAuthMethods.oauth

  const identityVerificationEmailCode =
    emailAddress &&
    (passwordlessIdentityVerification ||
      twoFactorEmailCode ||
      twoFactorIdentityChannels.emailAddress)

  const identityVerificationPhoneCode =
    phoneNumber &&
    (passwordlessIdentityVerification ||
      twoFactorPhoneCode ||
      twoFactorIdentityChannels.phoneNumber)

  // Otherwise a stolen password would be enough to register an authenticator app and lock out the user.
  if (
    twoFactorRegistration &&
    !passwordlessIdentityVerification &&
    !identityVerificationEmailCode &&
    !identityVerificationPhoneCode
  ) {
    throw new Error(
      "password.twoFactor.identityVerification can't be off when totp is the only method, because then nobody could set it up"
    )
  }

  const signinEmailCode = enabledAuthMethods.signinCode && signinCodeChannels.emailAddress
  const signinPhoneCode = enabledAuthMethods.signinCode && signinCodeChannels.phoneNumber

  // Nobody can sign up with something they can't sign in with later.
  const passwordOrPasskey = enabledAuthMethods.password || enabledAuthMethods.passkey

  const database = getAuthDatabase(options)

  const ids = database instanceof AuthDatabase ? database.ids : resolveIds(database.id)

  const rateLimit = resolveRateLimit(options.rateLimit)
  const memoryRateLimits: (Limit | MemoryLimit)[] = []

  function createLimit(
    name: string,
    maxCount: number,
    milliseconds: number,
    refills = false
  ): RateLimiter {
    if (rateLimit === false) {
      return unlimited
    }

    if (rateLimit === "database") {
      return refills
        ? new DatabaseRefillLimit(database, name, maxCount, milliseconds)
        : new DatabaseLimit(database, name, maxCount, milliseconds)
    }

    if (rateLimit === "memory") {
      const limit = refills
        ? new Limit(1_000, maxCount, milliseconds)
        : new MemoryLimit(1_000, maxCount, milliseconds)

      memoryRateLimits.push(limit)
      return limit
    }

    return {
      consume: (key) => rateLimit(`${name}:${key}`)
    }
  }

  return {
    database,
    ids,
    webauthnUserHandles: hasWebauthnUserHandles(ids),
    authMethods: { password, passkey, signinCode, oauth },
    enabledAuthMethods,
    emailAddress,
    emailAddressColumn: emailAddress || oauth,
    phoneNumber,
    username: usernameOptions !== undefined && usernameOptions.enabled !== false,
    usernameColumns: usernameOptions !== undefined,
    applicationActions: (options.applicationActions ?? []).length > 0,
    applicationActionNames: options.applicationActions ?? [],
    accountSwitching: session.accountSwitching,
    signupEmailAddress: emailAddress && (passwordOrPasskey || signinEmailCode),
    signupPhoneNumber: phoneNumber && (passwordOrPasskey || signinPhoneCode),
    signinEmailCode,
    signinPhoneCode,
    passwordResetEmailCode: enabledAuthMethods.password && passwordResetChannels.emailAddress,
    passwordResetPhoneCode: enabledAuthMethods.password && passwordResetChannels.phoneNumber,
    twoFactor,
    twoFactorEmailCode,
    twoFactorPhoneCode,
    twoFactorTOTP,
    allowRememberDevice: twoFactorOptions?.allowRememberDevice === true,
    twoFactorRegistration,
    twoFactorRegistrationEmailCode: twoFactorRegistration && twoFactorEmailCode,
    twoFactorRegistrationPhoneCode: twoFactorRegistration && twoFactorPhoneCode,
    twoFactorRegistrationTOTP: twoFactorRegistration && twoFactorTOTP,
    totp: twoFactorOptions?.totp ?? null,
    twoFactorNotifications: twoFactorOptions ?? {},
    passwordlessIdentityVerification,
    identityVerification: passwordlessIdentityVerification || twoFactor,
    identityVerificationEmailCode,
    identityVerificationPhoneCode,
    passkeyOnly: enabledAuthMethods.passkey && passkeyOnly,
    passkeyOnlyTables: passkeyOnly,
    recoveryCodes: (enabledAuthMethods.passkey && passkeyOnly) || twoFactor,
    recoveryCodeTables: passkeyOnly || twoFactor,
    oauthProviders,
    configuredOrigin: options.origin === undefined ? null : parseOrigin("origin", options.origin),
    trustedOrigins: parseTrustedOrigins(options.trustedOrigins ?? []),
    cookieDomain: options.cookies?.domain ?? null,
    cookiePrefix: options.cookies?.prefix ?? null,
    setCookie: options.setCookie ?? null,
    validatePassword: passwordOptions?.validate ?? null,
    allowSignup: options.allowSignup ?? true,
    allowSignin: options.allowSignin ?? true,
    onSignup: options.onSignup,
    onSignin: options.onSignin,
    onAccountDeleted: options.onAccountDeleted,
    session,
    jwt: resolveSessionJWTOptions(options.jwt),
    basePath: resolveBasePath(options.basePath),
    emails,
    phoneMessages,
    signinCodeChannels,
    passwordResetChannels,
    logging: {
      internalError: options.logs?.internalError ?? true,
      backgroundJob: options.logs?.backgroundJob ?? true,
      actionResult: options.logs?.actionResult ?? false,
      requestEmail: options.logs?.requestEmail ?? false,
      requestPhoneMessage: options.logs?.requestPhoneMessage ?? false,
      requestEvent: options.logs?.requestEvent ?? false
    },
    // With true they are in the JSON logs, and with false the app doesn't want them.
    explainRejections: options.logs?.actionResult === undefined && isDevelopment(),
    clientIPAddressHeader: parseHeaderName(
      "clientIPAddressHeader",
      options.clientIPAddressHeader ?? "X-Real-IP"
    ),
    clientIPCountryHeader:
      (options.clientIPCountryHeader ?? "") === ""
        ? null
        : parseHeaderName("clientIPCountryHeader", options.clientIPCountryHeader!),
    cpuIntensiveSemaphore: new Semaphore(
      Math.max(
        1,
        Number.isInteger(globalThis.navigator?.hardwareConcurrency)
          ? globalThis.navigator.hardwareConcurrency
          : 1
      )
    ),
    userEmailCodeVerificationAuthenticationRateLimit: createLimit(
      "userEmailCodeVerificationAuthenticationRateLimit",
      5,
      5 * 60 * 1000
    ),
    userPasswordAuthenticationRateLimit: createLimit(
      "userPasswordAuthenticationRateLimit",
      5,
      5 * 60 * 1000
    ),
    userPasswordResetCodeVerificationRateLimit: createLimit(
      "userPasswordResetCodeVerificationRateLimit",
      5,
      5 * 60 * 1000
    ),
    userPasswordResetPhoneCodeVerificationRateLimit: createLimit(
      "userPasswordResetPhoneCodeVerificationRateLimit",
      3,
      60 * 60 * 1000
    ),
    emailAddressVerificationRateLimit: createLimit(
      "emailAddressVerificationRateLimit",
      5,
      5 * 60 * 1000
    ),
    unverifiedEmailAddressEmailRateLimit: createLimit(
      "unverifiedEmailAddressEmailRateLimit",
      5,
      30 * 60 * 1000,
      true
    ),
    userEmailRateLimit: createLimit("userEmailRateLimit", 5, 5 * 60 * 1000),
    userEmailCodeRateLimit: createLimit("userEmailCodeRateLimit", 5, 5 * 60 * 1000),
    userSetPasswordRateLimit: createLimit("userSetPasswordRateLimit", 5, 5 * 60 * 1000),
    userSetUsernameRateLimit: createLimit("userSetUsernameRateLimit", 5, 5 * 60 * 1000),
    userPhoneCodeVerificationAuthenticationRateLimit: createLimit(
      "userPhoneCodeVerificationAuthenticationRateLimit",
      3,
      60 * 60 * 1000
    ),
    phoneNumberVerificationRateLimit: createLimit(
      "phoneNumberVerificationRateLimit",
      3,
      60 * 60 * 1000
    ),
    unverifiedPhoneNumberMessageRateLimit: createLimit(
      "unverifiedPhoneNumberMessageRateLimit",
      3,
      60 * 60 * 1000
    ),
    userPhoneCodeRateLimit: createLimit("userPhoneCodeRateLimit", 5, 5 * 60 * 1000),
    userPhoneMessageRateLimit: createLimit("userPhoneMessageRateLimit", 5, 5 * 60 * 1000),
    phoneMessageIntervalRateLimit: createLimit("phoneMessageIntervalRateLimit", 1, 30 * 1000),
    userPhoneMessageIntervalRateLimit: createLimit(
      "userPhoneMessageIntervalRateLimit",
      1,
      30 * 1000
    ),
    phoneMessageClientIPAddressRateLimit: createLimit(
      "phoneMessageClientIPAddressRateLimit",
      6,
      45 * 60 * 1000
    ),
    recoveryCodeClientIPAddressRateLimit: createLimit(
      "recoveryCodeClientIPAddressRateLimit",
      5,
      5 * 60 * 1000
    ),
    userRecoveryCodeVerificationRateLimit: createLimit(
      "userRecoveryCodeVerificationRateLimit",
      5,
      5 * 60 * 1000
    ),
    // Six digits can be guessed over time, so these wait longer.
    userTwoFactorCodeVerificationRateLimit: createLimit(
      "userTwoFactorCodeVerificationRateLimit",
      3,
      60 * 60 * 1000
    ),
    userTwoFactorEmailCodeVerificationRateLimit: createLimit(
      "userTwoFactorEmailCodeVerificationRateLimit",
      5,
      5 * 60 * 1000
    ),
    userTwoFactorRegistrationCodeVerificationRateLimit: createLimit(
      "userTwoFactorRegistrationCodeVerificationRateLimit",
      3,
      60 * 60 * 1000
    ),
    userTwoFactorRegistrationEmailCodeVerificationRateLimit: createLimit(
      "userTwoFactorRegistrationEmailCodeVerificationRateLimit",
      5,
      5 * 60 * 1000
    ),
    userTwoFactorEmailRateLimit: createLimit("userTwoFactorEmailRateLimit", 5, 5 * 60 * 1000),
    userTwoFactorPhoneMessageRateLimit: createLimit(
      "userTwoFactorPhoneMessageRateLimit",
      5,
      5 * 60 * 1000
    ),
    userTwoFactorPhoneMessageIntervalRateLimit: createLimit(
      "userTwoFactorPhoneMessageIntervalRateLimit",
      1,
      30 * 1000
    ),
    passkeySigninClientIPAddressRateLimit: createLimit(
      "passkeySigninClientIPAddressRateLimit",
      20,
      5 * 60 * 1000
    ),
    oauthSigninClientIPAddressRateLimit: createLimit(
      "oauthSigninClientIPAddressRateLimit",
      20,
      5 * 60 * 1000
    ),
    requestRateLimit: rateLimit === false ? unlimited : new Limit(10_000, 100, 1000),
    memoryRateLimits,
    rateLimitsInDatabase: rateLimit === "database"
  }
}

// A key that isn't there yet, such as during a build, fails when it is first used instead.
function checkTOTPEncryptionKey(totp: TOTPOptions | undefined): void {
  const encryptionKey = totp?.encryptionKey

  if (encryptionKey === undefined) {
    return
  }

  if (Array.isArray(encryptionKey)) {
    if (encryptionKey.length < 1) {
      throw new Error("password.twoFactor.totp.encryptionKey must not be empty")
    }

    for (let i = 0; i < encryptionKey.length; i++) {
      const key = encryptionKey[i]

      if (!(i in encryptionKey) || typeof key !== "string" || key.length < 32) {
        throw new Error("password.twoFactor.totp.encryptionKey must have at least 32 characters")
      }
    }

    return
  }

  if (typeof encryptionKey !== "string" || encryptionKey.length < 32) {
    throw new Error("password.twoFactor.totp.encryptionKey must have at least 32 characters")
  }
}

const cookieDomainPattern =
  /^\.?(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/

function checkCookieDomain(cookieDomain: string | undefined): void {
  if (cookieDomain === undefined) {
    return
  }

  if (typeof cookieDomain !== "string" || !cookieDomainPattern.test(cookieDomain)) {
    throw new Error("cookies.domain must be a valid domain name")
  }
}

function checkCookiePrefix(cookiePrefix: string | undefined): void {
  if (cookiePrefix === undefined) {
    return
  }

  // Browsers refuse some names that start with `__`, such as `__Host-` on HTTP.
  if (typeof cookiePrefix !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(cookiePrefix)) {
    throw new Error(
      "cookies.prefix must be 1 to 64 letters, digits, hyphens and underscores, and start with a letter or digit"
    )
  }
}

function checkOAuthTokenEncryptionKeys(oauthProviders: Record<string, OAuthProvider>): void {
  for (const [providerName, provider] of Object.entries(oauthProviders)) {
    const { tokenEncryptionKey } = provider

    if (tokenEncryptionKey === undefined) {
      continue
    }

    if (Array.isArray(tokenEncryptionKey)) {
      if (tokenEncryptionKey.length < 1) {
        throw new Error(`oauth.${providerName}.tokenEncryptionKey must not be empty`)
      }

      for (let i = 0; i < tokenEncryptionKey.length; i++) {
        const key = tokenEncryptionKey[i]

        if (!(i in tokenEncryptionKey) || typeof key !== "string" || key.length < 32) {
          throw new Error(
            `oauth.${providerName}.tokenEncryptionKey must have at least 32 characters`
          )
        }
      }

      continue
    }

    if (typeof tokenEncryptionKey !== "string" || tokenEncryptionKey.length < 32) {
      throw new Error(`oauth.${providerName}.tokenEncryptionKey must have at least 32 characters`)
    }
  }
}

export async function resetRateLimit(
  server: ActionServer,
  rateLimit: RateLimiter,
  key: string
): Promise<void> {
  try {
    await rateLimit.reset?.(key)
  } catch (error) {
    logActionInternalError(server, `failed to reset rate limit: ${String(error)}`)
  }
}

export function getWebauthnAuthenticatorName(authenticatorId: Uint8Array): string | null {
  const encodedAuthenticatorId = encodeBase64(authenticatorId)

  return Object.hasOwn(webauthnAuthenticatorsJSON, encodedAuthenticatorId)
    ? webauthnAuthenticatorsJSON[encodedAuthenticatorId]!
    : null
}

export async function createServer(shared: SharedServer, request: Request): Promise<Server> {
  const origin =
    getTrustedOrigin(shared, request) ?? shared.configuredOrigin ?? getRequestOrigin(request)

  return Object.assign(Object.create(shared) as SharedServer, {
    request,
    origin,
    requestOrigin: shared.configuredOrigin ?? getCallbackOrigin(request),
    webauthnRelyingPartyId: new URL(origin).hostname,
    extendedSessionToken: null,
    rememberMe: true,
    sessionCookies: new Map(),
    deviceSessions: null,
    ipAddress: getSessionIPAddress(shared, request),
    ipCountry: getSessionIPCountry(shared, request),
    userAgent: getSessionUserAgent(request),
    https(): boolean {
      if (shared.configuredOrigin !== null) {
        return origin.startsWith("https://") || shared.configuredOrigin.startsWith("https://")
      }

      // Behind a proxy, only these headers show that the site uses HTTPS.
      return (
        request.url.startsWith("https://") ||
        request.headers.get("Origin")?.startsWith("https://") === true ||
        request.headers.get("X-Forwarded-Proto") === "https"
      )
    }
  }) as Server
}

// Each request has its own server, so this never reaches another one. It can't be bound again.
export function bindActionContext(
  server: Server,
  actionContext: ActionContext
): asserts server is ActionServer {
  Object.defineProperty(server, "actionContext", { value: Object.freeze(actionContext) })
}

function getRequestOrigin(request: Request): string {
  const { host, origin } = new URL(request.url)
  const httpsOrigin = `https://${host}`
  // Behind a proxy, the URL can start with http:// when the browser uses https://.
  return request.headers.get("Origin") === httpsOrigin ? httpsOrigin : origin
}

// The provider's redirect has no Origin header, so a proxy has to say when the site uses HTTPS.
function getCallbackOrigin(request: Request): string {
  return request.headers.get("X-Forwarded-Proto") === "https"
    ? `https://${new URL(request.url).host}`
    : getRequestOrigin(request)
}

// Reading a header with any other name throws, which would refuse every request.
function parseHeaderName(name: string, value: string): string {
  if (typeof value !== "string" || !/^[\w!#$%&'*+.^`|~-]+$/.test(value)) {
    throw new Error(`${name} must be the name of a header, such as X-Real-IP`)
  }

  return value
}

function parseTrustedOrigins(values: string[]): string[] {
  if (!Array.isArray(values)) {
    throw new Error("trustedOrigins must be a list of URLs")
  }

  // map skips the holes of a list, and Array.from doesn't.
  return Array.from(values, (value, index) => parseOrigin(`trustedOrigins[${index}]`, value))
}

function parseOrigin(name: string, value: string): string {
  checkURL(name, value)
  const { protocol, host, origin } = new URL(value)
  // App addresses such as capacitor://localhost have the origin "null".
  return origin === "null" ? `${protocol}//${host}` : origin
}

export function getTrustedOrigin(shared: SharedServer, request: Request): string | null {
  const origin = request.headers.get("Origin")
  return origin !== null && shared.trustedOrigins.includes(origin) ? origin : null
}

export function isTrustedRequest(shared: SharedServer, request: Request): boolean {
  return (
    request.headers.get("Sec-Fetch-Site") === "same-origin" ||
    getTrustedOrigin(shared, request) !== null
  )
}

export function getClientIPAddress(shared: SharedServer, request: Request): string {
  return (request.headers.get(shared.clientIPAddressHeader) ?? "").trim().slice(0, 100)
}

// The longest IPv6 address, with an IPv4 address at its end, has 45 characters.
function getSessionIPAddress(shared: SharedServer, request: Request): string | null {
  const clientIPAddress = getClientIPAddress(shared, request)
  return clientIPAddress === "" || clientIPAddress.length > 45 ? null : clientIPAddress
}

function getSessionIPCountry(shared: SharedServer, request: Request): string | null {
  if (shared.clientIPCountryHeader === null) {
    return null
  }

  const country = request.headers.get(shared.clientIPCountryHeader)?.toUpperCase() ?? ""
  // Cloudflare sends XX when it doesn't know the country, and T1 for Tor.
  return /^[A-Z]{2}$/.test(country) && country !== "XX" ? country : null
}

function getSessionUserAgent(request: Request): string | null {
  const userAgent = request.headers.get("User-Agent") ?? ""
  return userAgent === "" ? null : userAgent.slice(0, 512)
}

export async function clearDataBackgroundJob(shared: SharedServer): Promise<void> {
  const runId = generateLongItemId()
  logBackgroundJobRun(shared, runId, backgroundJobClearData)

  for (const rateLimit of shared.memoryRateLimits) {
    rateLimit.clear()
  }

  try {
    await cleanDatabase(shared)

    if (shared.rateLimitsInDatabase) {
      await cleanRateLimits(shared.database)
    }
  } catch (error) {
    logBackgroundJobError(
      shared,
      runId,
      backgroundJobClearData,
      `failed to clean database: ${String(error)}`
    )

    throw error
  }

  logBackgroundJobRunCompletion(shared, runId, backgroundJobClearData)
}
