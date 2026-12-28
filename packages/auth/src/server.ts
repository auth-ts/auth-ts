import { encodeBase64 } from "@oslojs/encoding"
import type { ActionOption, AuthMethod } from "./action_definitions"
import { type ResolvedSessionOptions, resolveSessionOptions, type SessionOptions } from "./session"
import {
  type ResolvedSessionJWTOptions,
  resolveSessionJWTOptions,
  type SessionJWTOptions
} from "./session_jwt"
import { AuthDatabase, cleanDatabase, cleanRateLimits } from "./database"
import type { DatabaseAdapter } from "./database_adapter"
import type { DeviceSession } from "./device_session"
import { createDrizzleAuthDatabase, type DrizzleDatabaseOptions } from "./drizzle"
import {
  type EmailAddressOptions,
  emailOptionNames,
  type Emails,
  type IdentityVerificationEmailOptions,
  type PasskeyOptions,
  type PasswordEmailSenders,
  type SigninCodeOptions
} from "./emails"
import {
  type IdentityVerificationPhoneOptions,
  type PasswordPhoneSenders,
  type PhoneMessages,
  phoneMessageOptionNames,
  type PhoneNumberOptions,
  type SigninPhoneCodeOptions
} from "./phone_messages"
import type {
  TOTPOptions,
  TwoFactorEmailAndPhoneOptions,
  TwoFactorEmailOptions,
  TwoFactorPhoneOptions,
  TwoFactorSenders
} from "./two_factor_options"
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
import { generateLongItemId } from "./random"
import {
  DatabaseLimit,
  DatabaseRefillLimit,
  Limit,
  MemoryLimit,
  type RateLimitConfig,
  type RateLimiter,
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
  /** Lets your server check who the user is without reading the database. Off by default. */
  jwt?: SessionJWTOptions
  basePath?: string
  rateLimit?: RateLimitConfig
  allowSignup?: AllowSignup
  allowSignin?: AllowSignin
  logs?: Partial<LoggingOptions>
  clientIPAddressHeader?: string
  clientIPCountryHeader?: string
  username?: Record<string, never>
  /** Names of your own sensitive operations, for startApplicationAction. */
  applicationActions?: readonly string[]
}

type AtLeastOne<A, B> = (A & Partial<B>) | (Partial<A> & B)

export interface PasswordOptions extends PasswordEmailSenders {
  twoFactor?: TwoFactorEmailOptions
  validate?: ValidatePassword
}

export interface PasswordPhoneOptions extends PasswordPhoneSenders {
  twoFactor?: TwoFactorPhoneOptions
  validate?: ValidatePassword
}

export type PasswordEmailAndPhoneOptions = AtLeastOne<
  PasswordEmailSenders,
  PasswordPhoneSenders
> & {
  twoFactor?: TwoFactorEmailAndPhoneOptions
  validate?: ValidatePassword
}

export type AuthOptions = BaseAuthOptions &
  (
    | {
        emailAddress: EmailAddressOptions & IdentityVerificationEmailOptions
        password?: PasswordOptions
        passkey?: PasskeyOptions
        signinCode?: SigninCodeOptions
        oauth?: Record<string, OAuthProvider>
        phoneNumber?: undefined
      }
    | {
        emailAddress: EmailAddressOptions & Partial<IdentityVerificationEmailOptions>
        password: PasswordOptions
        passkey?: undefined
        signinCode?: undefined
        oauth?: undefined
        phoneNumber?: undefined
      }
    | {
        phoneNumber: PhoneNumberOptions & IdentityVerificationPhoneOptions
        password?: PasswordPhoneOptions
        passkey?: Pick<PasskeyOptions, "enabled" | "allowPasskeyOnly">
        signinCode?: SigninPhoneCodeOptions
        oauth?: Record<string, OAuthProvider>
        emailAddress?: undefined
      }
    | {
        phoneNumber: PhoneNumberOptions & Partial<IdentityVerificationPhoneOptions>
        password: PasswordPhoneOptions
        passkey?: undefined
        signinCode?: undefined
        oauth?: undefined
        emailAddress?: undefined
      }
    | {
        emailAddress: EmailAddressOptions & IdentityVerificationEmailOptions
        phoneNumber: PhoneNumberOptions & IdentityVerificationPhoneOptions
        password?: PasswordEmailAndPhoneOptions
        passkey?: PasskeyOptions
        signinCode?: AtLeastOne<SigninCodeOptions, SigninPhoneCodeOptions>
        oauth?: Record<string, OAuthProvider>
      }
    | {
        emailAddress: EmailAddressOptions & Partial<IdentityVerificationEmailOptions>
        phoneNumber: PhoneNumberOptions & Partial<IdentityVerificationPhoneOptions>
        password: PasswordEmailAndPhoneOptions
        passkey?: undefined
        signinCode?: undefined
        oauth?: undefined
      }
    | {
        emailAddress?: undefined
        phoneNumber?: undefined
        password?: undefined
        passkey?: Pick<PasskeyOptions, "enabled" | "allowPasskeyOnly">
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
  phoneMessages: PhoneMessages
  twoFactorSenders: TwoFactorSenders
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

// A variable can also have functions of another option, which TypeScript only refuses in a literal. Those
// must not turn anything on, or replace the ones in the right place.
function getSenders<T>(
  options: AuthOptions,
  optionNames: Record<keyof T & string, keyof AuthOptions>
): T {
  const senders: Record<string, unknown> = {}

  for (const [name, optionName] of Object.entries<keyof AuthOptions>(optionNames)) {
    const option = options[optionName] as Record<string, unknown> | undefined
    const send = option?.[name]

    if (typeof send === "function") {
      // It can use the other fields of its option.
      senders[name] = send.bind(option)
    }
  }

  return senders as T
}

export function createSharedServer(options: AuthOptions): SharedServer {
  const session = resolveSessionOptions(options.session)
  const password = Boolean(options.password)
  const passkey = Boolean(options.passkey)
  const passkeyOnly = options.passkey?.allowPasskeyOnly === true
  const signinCode = Boolean(options.signinCode)
  const oauthProviders = options.oauth ?? {}
  const oauth = Object.keys(oauthProviders).length > 0

  // Connected accounts can still be managed while every provider is off.
  const enabledAuthMethods = {
    password: password && options.password?.enabled !== false,
    passkey: passkey && options.passkey?.enabled !== false,
    signinCode: signinCode && options.signinCode?.enabled !== false,
    oauth
  }

  if (
    !enabledAuthMethods.password &&
    !enabledAuthMethods.signinCode &&
    !Object.values(oauthProviders).some((provider) => provider.enabled !== false)
  ) {
    throw new Error("password, signinCode or an oauth provider must be turned on")
  }

  if ((password || signinCode) && !options.emailAddress && !options.phoneNumber) {
    throw new Error("password and signinCode need the emailAddress or phoneNumber functions")
  }

  const emails = options.emailAddress
    ? getSenders<Emails>(options, emailOptionNames)
    : ({} as Emails)

  const phoneMessages = options.phoneNumber
    ? getSenders<PhoneMessages>(options, phoneMessageOptionNames)
    : ({} as PhoneMessages)

  const emailAddress = Boolean(options.emailAddress)
  const phoneNumber = Boolean(options.phoneNumber)
  const signinEmailCode = enabledAuthMethods.signinCode && Boolean(emails.sendSigninEmailCode)

  const signinPhoneCode =
    enabledAuthMethods.signinCode && Boolean(phoneMessages.sendSigninPhoneCode)

  const twoFactorOptions:
    | (TwoFactorSenders & { enabled?: boolean; allowRememberDevice?: boolean; totp?: TOTPOptions })
    | undefined = options.password?.twoFactor

  const twoFactor = twoFactorOptions !== undefined
  const twoFactorEmailCode = typeof twoFactorOptions?.sendTwoFactorEmailCode === "function"
  const twoFactorPhoneCode = typeof twoFactorOptions?.sendTwoFactorPhoneCode === "function"
  const twoFactorTOTP = Boolean(twoFactorOptions?.totp)

  if (twoFactor && !twoFactorEmailCode && !twoFactorPhoneCode && !twoFactorTOTP) {
    throw new Error("password.twoFactor needs an email, phone or totp method")
  }

  if ((twoFactorEmailCode && !emailAddress) || (twoFactorPhoneCode && !phoneNumber)) {
    throw new Error(
      "password.twoFactor can only send codes with the emailAddress or phoneNumber functions"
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
      (twoFactor && (twoFactorEmailCode || Boolean(emails.sendIdentityVerificationEmailCode))))

  const identityVerificationPhoneCode =
    phoneNumber &&
    (passwordlessIdentityVerification ||
      (twoFactor &&
        (twoFactorPhoneCode || Boolean(phoneMessages.sendIdentityVerificationPhoneCode))))

  // Without these, the identity check would only fail once a user asks for a code.
  if (
    identityVerificationEmailCode &&
    !twoFactorEmailCode &&
    !emails.sendIdentityVerificationEmailCode
  ) {
    throw new Error(
      "emailAddress needs sendIdentityVerificationEmailCode when passkey, signinCode or oauth is turned on"
    )
  }

  if (
    identityVerificationPhoneCode &&
    !twoFactorPhoneCode &&
    !phoneMessages.sendIdentityVerificationPhoneCode
  ) {
    throw new Error(
      "phoneNumber needs sendIdentityVerificationPhoneCode when passkey, signinCode or oauth is turned on"
    )
  }

  // Otherwise a stolen password would be enough to register an authenticator app and lock out the user.
  if (
    twoFactorRegistration &&
    !passwordlessIdentityVerification &&
    !identityVerificationEmailCode &&
    !identityVerificationPhoneCode
  ) {
    throw new Error(
      "password.twoFactor needs sendIdentityVerificationEmailCode or sendIdentityVerificationPhoneCode when totp is the only method"
    )
  }

  // Nobody can sign up with something they can't sign in with later.
  const passwordOrPasskey = enabledAuthMethods.password || enabledAuthMethods.passkey

  const database = getAuthDatabase(options)

  const ids = database instanceof AuthDatabase ? database.ids : resolveIds(database.id)

  const memoryRateLimits: (Limit | MemoryLimit)[] = []

  function createLimit(
    name: string,
    maxCount: number,
    milliseconds: number,
    refills = false
  ): RateLimiter {
    const { rateLimit = "database" } = options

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
    username: Boolean(options.username),
    applicationActions: (options.applicationActions ?? []).length > 0,
    applicationActionNames: options.applicationActions ?? [],
    accountSwitching: session.accountSwitching,
    signupEmailAddress: emailAddress && (passwordOrPasskey || signinEmailCode),
    signupPhoneNumber: phoneNumber && (passwordOrPasskey || signinPhoneCode),
    signinEmailCode,
    signinPhoneCode,
    passwordResetEmailCode:
      enabledAuthMethods.password && Boolean(emails.sendPasswordResetEmailCodeEmail),
    passwordResetPhoneCode:
      enabledAuthMethods.password && Boolean(phoneMessages.sendPasswordResetPhoneCode),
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
    twoFactorSenders: twoFactorOptions ?? {},
    passwordlessIdentityVerification,
    identityVerification: passwordlessIdentityVerification || twoFactor,
    identityVerificationEmailCode,
    identityVerificationPhoneCode,
    passkeyOnly: enabledAuthMethods.passkey && passkeyOnly,
    passkeyOnlyTables: passkeyOnly,
    recoveryCodes: (enabledAuthMethods.passkey && passkeyOnly) || twoFactor,
    recoveryCodeTables: passkeyOnly || twoFactor,
    oauthProviders,
    configuredOrigin: options.origin === undefined ? null : parseOrigin(options.origin),
    trustedOrigins: (options.trustedOrigins ?? []).map(parseOrigin),
    cookieDomain: options.cookies?.domain ?? null,
    cookiePrefix: options.cookies?.prefix ?? null,
    setCookie: options.setCookie ?? null,
    validatePassword: options.password?.validate ?? null,
    allowSignup: options.allowSignup ?? true,
    allowSignin: options.allowSignin ?? true,
    onSignup: options.onSignup,
    onSignin: options.onSignin,
    onAccountDeleted: options.onAccountDeleted,
    session,
    jwt: resolveSessionJWTOptions(options.jwt),
    basePath: options.basePath ?? "/api/auth",
    emails,
    phoneMessages,
    logging: {
      internalError: true,
      backgroundJob: true,
      actionResult: false,
      requestEmail: false,
      requestPhoneMessage: false,
      requestEvent: false,
      ...options.logs
    },
    // With true they are in the JSON logs, and with false the app doesn't want them.
    explainRejections: options.logs?.actionResult === undefined && isDevelopment(),
    clientIPAddressHeader: options.clientIPAddressHeader ?? "X-Real-IP",
    clientIPCountryHeader: options.clientIPCountryHeader || null,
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
    requestRateLimit: options.rateLimit === false ? unlimited : new Limit(10_000, 100, 1000),
    memoryRateLimits,
    rateLimitsInDatabase: (options.rateLimit ?? "database") === "database"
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

function parseOrigin(value: string): string {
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
