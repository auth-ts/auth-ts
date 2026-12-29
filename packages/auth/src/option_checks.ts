import type { KeyOfUnion } from "./client_types"
import type { CodeOptions } from "./code_delivery"
import type { CookiesOptions } from "./cookies"
import type { DrizzleDatabaseOptions } from "./drizzle"
import type { EmailAddressOptions, PasskeyOptions } from "./emails"
import { checkSwitch, isFeatureConfigured, isPlainObject } from "./feature_options"
import type { LoggingOptions } from "./logging"
import type { OAuthProvider } from "./oauth"
import type { PhoneNumberOptions } from "./phone_messages"
import type { AuthOptions, PasswordOptions, UsernameOptions } from "./server"
import type { SessionOptions } from "./session"
import type { SessionJWTOptions } from "./session_jwt"
import type { TOTPOptions, TwoFactorOptions } from "./two_factor_options"

// What a setting takes. An object is an option with settings of its own, and null is for what is checked
// where it's used, or not at all.
type Check = "switch" | "function" | "switch or function" | { [name: string]: Check } | null

// TypeScript asks for a new setting here too. createAuth refuses every other one.
type Checks<Options> = Record<KeyOfUnion<Options>, Check>

const codes: Checks<CodeOptions> = {
  enabled: "switch",
  emailAddress: "switch",
  phoneNumber: "switch"
}

const emailAddress: Checks<EmailAddressOptions> = {
  sendCode: null,
  sendSignedInNotificationEmail: "function",
  sendEmailAddressUpdatedNotificationEmail: "function",
  sendEmailAddressRemovedNotificationEmail: "function",
  sendRecoveryCodesGeneratedNotificationEmail: "function",
  sendOAuthAccountConnectedNotificationEmail: "function",
  sendOAuthAccountDisconnectedNotificationEmail: "function"
}

const phoneNumber: Checks<PhoneNumberOptions> = { sendCode: null }
const totp: Checks<TOTPOptions> = { issuer: null, encryptionKey: null }

const twoFactor: Checks<TwoFactorOptions> = {
  enabled: "switch",
  allowRememberDevice: "switch",
  emailAddress: "switch",
  phoneNumber: "switch",
  totp,
  identityVerification: codes,
  sendTwoFactorRegisteredNotificationEmail: "function",
  sendTwoFactorDeletedNotificationEmail: "function",
  sendRecoveryCodeUsedNotificationEmail: "function"
}

const password: Checks<PasswordOptions> = {
  enabled: "switch",
  reset: codes,
  validate: "function",
  twoFactor,
  sendPasswordUpdatedEmail: "function",
  sendPasswordRemovedEmail: "function"
}

const passkey: Checks<PasskeyOptions> = {
  enabled: "switch",
  allowPasskeyOnly: "switch",
  sendPasskeyRegisteredNotificationEmail: "function",
  sendPasskeyDeletedNotificationEmail: "function",
  sendPasskeyOnlyUpdatedNotificationEmail: "function",
  sendAccountRecoveredNotificationEmail: "function"
}

const username: Checks<UsernameOptions> = { enabled: "switch" }

const session: Checks<SessionOptions> = {
  expiresIn: null,
  updateAge: null,
  maxAge: null,
  accountSwitching: "switch"
}

const jwt: Checks<SessionJWTOptions> = {
  enabled: "switch",
  algorithm: null,
  key: null,
  expirationTime: null,
  issuer: null,
  audience: null
}

const cookies: Checks<CookiesOptions> = { prefix: null, domain: null }

const logs: Checks<LoggingOptions> = {
  internalError: "switch",
  backgroundJob: "switch",
  actionResult: "switch",
  requestEmail: "switch",
  requestPhoneMessage: "switch",
  requestEvent: "switch"
}

const options: Checks<AuthOptions> = {
  database: null,
  origin: null,
  trustedOrigins: null,
  basePath: null,
  clientIPAddressHeader: null,
  clientIPCountryHeader: null,
  applicationActions: null,
  rateLimit: null,
  signinCode: codes,
  oauth: null,
  setCookie: "function",
  allowSignup: "switch or function",
  allowSignin: "switch or function",
  onSignup: "function",
  onSignin: "function",
  onAccountDeleted: "function",
  emailAddress,
  phoneNumber,
  password,
  passkey,
  username,
  session,
  jwt,
  cookies,
  logs
}

const drizzle: Checks<DrizzleDatabaseOptions> = {
  db: null,
  id: null,
  plural: "switch",
  camelCase: "switch"
}

const provider: Checks<OAuthProvider> = {
  enabled: "switch",
  automaticLinking: "switch",
  clientId: null,
  clientSecret: null,
  tokenEncryptionKey: null,
  authorizationURL: null,
  tokenURL: null,
  scopes: null,
  authorizationParams: null,
  tokenEndpointAuthMethod: null,
  callbackURL: null,
  getUser: "function"
}

/**
 * Checks what TypeScript would refuse, for JavaScript and for values that aren't what their type says.
 * Never calls a function of the app. Returns a copy with the values that were checked, because a getter
 * could give another one later. The database and the providers belong to the app, so they stay the same.
 */
export function checkAuthOptions(authOptions: AuthOptions): AuthOptions {
  if (!isPlainObject(authOptions)) {
    throw new Error("createAuth needs an object with your options")
  }

  const settings = checkSettings<AuthOptions>("", authOptions, options)

  for (const name of ["session", "cookies", "logs"] as const) {
    if (isFeatureConfigured(settings[name]) && !isPlainObject(settings[name])) {
      throw new Error(`${name} must be an object`)
    }
  }

  const { applicationActions } = settings

  if (isFeatureConfigured(applicationActions) && !isStringList(applicationActions)) {
    throw new Error("applicationActions must be a list of names")
  }

  checkOAuthProviders(settings.oauth)
  return { ...settings, database: checkDatabase(settings.database) }
}

function checkDatabase(database: AuthOptions["database"]): AuthOptions["database"] {
  if (isObject(database) && "findOne" in database) {
    checkMethods("database must be a database adapter", database, [
      "findOne",
      "findMany",
      "count",
      "insert",
      "update",
      "delete",
      "transaction"
    ])

    return database
  }

  if (!isPlainObject(database)) {
    throw new Error("database must be { db } with your Drizzle connection, or a database adapter")
  }

  const settings = checkSettings("database", database as DrizzleDatabaseOptions, drizzle)

  // createDrizzleAuthDatabase also uses execute to tell Postgres from SQLite.
  checkMethods(
    "database.db must be your Drizzle connection",
    settings.db,
    "execute" in Object(settings.db) ? ["execute", "transaction"] : ["all", "run", "transaction"]
  )

  return settings
}

function checkMethods(message: string, value: unknown, methods: string[]): void {
  const missing = methods.find((method) => typeof Object(value)[method] !== "function")

  if (missing !== undefined) {
    throw new Error(`${message}, but it has no ${missing} function`)
  }
}

// A provider that is off needs its settings too, for the accounts that are connected.
function checkOAuthProviders(oauth: unknown): void {
  if (!isFeatureConfigured(oauth)) {
    return
  }

  if (!isPlainObject(oauth)) {
    throw new Error("oauth must be an object with a provider for each name")
  }

  for (const [name, configured] of Object.entries(oauth)) {
    const path = `oauth.${name}`

    if (!isObject(configured)) {
      throw new Error(
        `${path} must be a provider. To turn it off, set enabled to false in its options`
      )
    }

    const value = checkSettings(path, configured, provider)

    if (typeof value.getUser !== "function") {
      throw new Error(`${path}.getUser must be a function`)
    }

    for (const setting of ["clientId", "clientSecret"]) {
      if (!isSetLater(value, setting) && typeof value[setting] !== "string") {
        throw new Error(`${path}.${setting} must be a string`)
      }
    }

    for (const setting of ["authorizationURL", "tokenURL"]) {
      if (!isSetLater(value, setting)) {
        checkURL(`${path}.${setting}`, value[setting], true)
      }
    }

    const { authorizationParams, callbackURL, scopes, tokenEndpointAuthMethod } = value

    if (isFeatureConfigured(authorizationParams)) {
      checkAuthorizationParams(`${path}.authorizationParams`, authorizationParams)
    }

    if (isFeatureConfigured(callbackURL)) {
      checkURL(`${path}.callbackURL`, callbackURL, true)
    }

    if (!isSetLater(value, "scopes") && !isStringList(scopes)) {
      throw new Error(`${path}.scopes must be a list of strings`)
    }

    if (
      tokenEndpointAuthMethod !== undefined &&
      tokenEndpointAuthMethod !== "client_secret_post" &&
      tokenEndpointAuthMethod !== "client_secret_basic"
    ) {
      throw new Error(
        `${path}.tokenEndpointAuthMethod must be client_secret_post or client_secret_basic`
      )
    }
  }
}

// Their names are up to the provider.
function checkAuthorizationParams(path: string, params: unknown): void {
  if (!isPlainObject(params)) {
    throw new Error(`${path} must be an object, such as { prompt: "login" }`)
  }

  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && typeof value !== "string") {
      throw new Error(`${path}.${name} must be a string`)
    }
  }
}

// Opening one runs or shows what is in it, instead of a website or an app.
const unsafeProtocols = ["javascript:", "data:", "blob:", "file:"]

/**
 * Whether text is a URL with its host written right after `://`, and without a username or password.
 * `new URL` alone turns `https:///token` into `https://token`, for example, and ignores spaces around it.
 */
function isURL(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[a-z][a-z\d+.-]*:\/\/[^\s\p{Cc}/\\?#@]+([/?#][^\s\p{Cc}]*)?$/iu.test(value) &&
    URL.canParse(value)
  )
}

/** Apps have their own protocols, such as capacitor://localhost, but a provider is always a website. */
export function checkURL(name: string, value: unknown, isWebsite = false): asserts value is string {
  const protocol = isURL(value) ? new URL(value).protocol : null

  if (
    protocol === null ||
    unsafeProtocols.includes(protocol) ||
    (isWebsite && !["https:", "http:"].includes(protocol))
  ) {
    // Without the value, because a URL can have a password.
    throw new Error(`${name} must be a URL, such as https://example.com`)
  }
}

/** Fails when the settings are needed, because a build may not have the environment variables. */
export function checkOAuthSettingsAreSet(
  name: string,
  value: OAuthProvider,
  settings: (keyof OAuthProvider)[]
): void {
  for (const setting of settings) {
    // Apps use "" for a variable that is missing too.
    if (value[setting] === undefined || value[setting] === "") {
      throw new Error(`oauth.${name}.${setting} is not set`)
    }
  }
}

/**
 * Whether a setting is there without a value, such as an environment variable during a build. That fails
 * when it's first used instead. A setting that isn't there at all was forgotten.
 */
function isSetLater(option: object, name: string): boolean {
  return name in option && (option as Record<string, unknown>)[name] === undefined
}

// Reads each setting once, and returns a copy with what it read. Text, numbers and booleans have their own
// error where the option is resolved.
function checkSettings<T>(path: string, option: T, checks: Record<string, Check>): T {
  if (!isObject(option) && typeof option !== "function") {
    return option
  }

  // Others can inherit settings, or have them in getters of a class, so a misspelled one would be ignored.
  if (!isPlainObject(option)) {
    throw new Error(`${path} must be a plain object, not a class, list or function`)
  }

  const prefix = path && `${path}.`
  const settings: Record<string, unknown> = {}

  // Also has the ones that Object.keys leaves out, such as from Object.defineProperty.
  for (const name of Object.getOwnPropertyNames(option)) {
    if (!Object.hasOwn(checks, name)) {
      const takes = path && `. ${path} takes ${Object.keys(checks).join(", ")}`
      throw new Error(`Unknown option "${prefix}${name}"${takes}`)
    }

    settings[name] = checkSetting(`${prefix}${name}`, option[name], checks[name]!)
  }

  return settings as T
}

function checkSetting(path: string, value: unknown, check: Check): unknown {
  if (check === "switch") {
    checkSwitch(path, value)
  } else if (check === "function") {
    // JavaScript can also pass null.
    if (isFeatureConfigured(value) && typeof value !== "function") {
      throw new Error(`${path} must be a function`)
    }
  } else if (check === "switch or function") {
    if (value !== undefined && typeof value !== "boolean" && typeof value !== "function") {
      throw new Error(`${path} must be true, false or a function`)
    }
  } else if (check !== null) {
    return checkSettings(path, value, check)
  }

  return value
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

// every skips the holes of a list, and Array.from doesn't.
function isStringList(value: unknown): boolean {
  return Array.isArray(value) && Array.from(value).every((item) => typeof item === "string")
}
