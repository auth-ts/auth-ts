import type { KeyOfUnion } from "./client_types"
import type { CodeOptions } from "./code_delivery"
import type { CookiesOptions } from "./cookies"
import type { DrizzleDatabaseOptions } from "./drizzle"
import type { EmailAddressOptions, PasskeyOptions } from "./emails"
import {
  checkSwitch,
  isFeatureConfigured,
  getMethod,
  isPlainObject,
  mapProperties
} from "./feature_options"
import type { LoggingOptions } from "./logging"
import type { OAuthProvider } from "./oauth"
import type { PhoneNumberOptions } from "./phone_messages"
import type { AuthOptions, PasswordOptions, UsernameOptions } from "./server"
import type { SessionOptions } from "./session"
import type { SessionJWTOptions } from "./session_jwt"
import type { TOTPOptions, TwoFactorOptions } from "./two_factor_options"

// What a setting takes. An object is an option with settings of its own. Text, also in a list or an object,
// numbers and null are checked where they're used, or not at all.
type Check =
  | "switch"
  | "function"
  | "switch or function"
  | "text"
  | "number"
  | { [name: string]: Check }
  | null

/** Gets each value when it's read, and returns the one to use instead. */
export type ReadOption = (path: string, value: unknown, check: Check) => unknown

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
const totp: Checks<TOTPOptions> = { issuer: "text", encryptionKey: "text" }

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
  expiresIn: "number",
  updateAge: "number",
  maxAge: "number",
  accountSwitching: "switch"
}

const jwt: Checks<SessionJWTOptions> = {
  enabled: "switch",
  algorithm: "text",
  key: "text",
  expirationTime: "text",
  issuer: "text",
  audience: "text"
}

const cookies: Checks<CookiesOptions> = { prefix: "text", domain: "text" }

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
  origin: "text",
  trustedOrigins: "text",
  basePath: "text",
  clientIPAddressHeader: "text",
  clientIPCountryHeader: "text",
  applicationActions: "text",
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
  clientId: "text",
  clientSecret: "text",
  tokenEncryptionKey: "text",
  authorizationURL: "text",
  tokenURL: "text",
  scopes: "text",
  authorizationParams: "text",
  tokenEndpointAuthMethod: "text",
  callbackURL: "text",
  getUser: null
}

/**
 * Checks what TypeScript would refuse, for JavaScript and for values that aren't what their type says.
 * Never calls a function of the app. Returns a copy with the values that were checked, because a getter
 * could give another one later. Only the database itself is still the one of the app.
 */
export function checkAuthOptions(
  authOptions: AuthOptions,
  read: ReadOption = (_, value) => value
): AuthOptions {
  if (!isPlainObject(authOptions)) {
    throw new Error("createAuth needs an object with your options")
  }

  const settings = checkSettings<AuthOptions>("", authOptions, options, read)

  for (const name of ["session", "cookies", "logs"] as const) {
    if (isFeatureConfigured(settings[name]) && !isPlainObject(settings[name])) {
      throw new Error(`${name} must be an object`)
    }
  }

  const { applicationActions } = settings

  if (isFeatureConfigured(applicationActions) && !isStringList(applicationActions)) {
    throw new Error("applicationActions must be a list of names")
  }

  const checked = {
    ...settings,
    oauth: checkOAuthProviders(settings.oauth, read),
    database: checkDatabase(settings.database)
  } as AuthOptions

  return freezeOption(checked, false)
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

  return checkSettings("database", database as DrizzleDatabaseOptions, drizzle)
}

function checkMethods(message: string, value: unknown, methods: string[]): void {
  const missing = methods.find((method) => getMethod(value, method) === null)

  if (missing !== undefined) {
    throw new Error(`${message}, but it has no ${missing} function`)
  }
}

// A provider that is off needs its settings too, for the accounts that are connected.
function checkOAuthProviders(oauth: unknown, read: ReadOption): AuthOptions["oauth"] {
  if (!isFeatureConfigured(oauth)) {
    return undefined
  }

  if (!isPlainObject(oauth)) {
    throw new Error("oauth must be an object with a provider for each name")
  }

  const providers = mapProperties(oauth, (name, configured) => {
    const path = `oauth.${name}`

    // Left to the app by generate, like any other text.
    const callbackName = read(`${path} name`, name, "text")

    // A URL leaves these out or changes them, so its callback would never be found.
    if (typeof callbackName === "string" && /^\.{0,2}$|\p{Cs}/u.test(callbackName)) {
      throw new Error(`oauth can't have a provider named ${JSON.stringify(name)}`)
    }

    if (!isObject(configured)) {
      throw new Error(
        `${path} must be a provider. To turn it off, set enabled to false in its options`
      )
    }

    const value = checkSettings(path, configured, provider, read)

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

    const { callbackURL, scopes, tokenEndpointAuthMethod } = value

    const authorizationParams = checkAuthorizationParams(
      `${path}.authorizationParams`,
      value.authorizationParams
    )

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

    return freezeOption({ ...value, authorizationParams })
  })

  return providers as AuthOptions["oauth"]
}

// Their names are up to the provider.
function checkAuthorizationParams(path: string, params: unknown): unknown {
  if (!isFeatureConfigured(params)) {
    return undefined
  }

  if (!isPlainObject(params)) {
    throw new Error(`${path} must be an object, such as { prompt: "login" }`)
  }

  return mapProperties(params, (name, value) => {
    if (value !== undefined && typeof value !== "string") {
      throw new Error(`${path}.${name} must be a string`)
    }

    return value
  })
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

/** An issuer can also be a name without a host, such as urn:example:auth. */
export function checkIssuer(name: string, value: unknown): void {
  const isName =
    typeof value === "string" &&
    /^[^:\s\p{Cc}]+:[^\s\p{Cc}/\\][^\s\p{Cc}\\]*$/u.test(value) &&
    URL.canParse(value) &&
    new URL(value).host === "" &&
    !unsafeProtocols.includes(new URL(value).protocol)

  if (!isName) {
    checkURL(name, value)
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
function checkSettings<T>(
  path: string,
  option: T,
  checks: Record<string, Check>,
  read: ReadOption = (_, value) => value
): T {
  if (!isObject(option) && typeof option !== "function") {
    return option
  }

  // Others can inherit settings, or have them in getters of a class, so a misspelled one would be ignored.
  if (!isPlainObject(option)) {
    throw new Error(`${path} must be a plain object, not a class, list or function`)
  }

  const prefix = path && `${path}.`

  return mapProperties(option, (name, value) => {
    if (!Object.hasOwn(checks, name)) {
      const takes = path && `. ${path} takes ${Object.keys(checks).join(", ")}`
      throw new Error(`Unknown option "${prefix}${name}"${takes}`)
    }

    return checkSetting(`${prefix}${name}`, value, checks[name]!, read)
  }) as T
}

function checkSetting(path: string, option: unknown, check: Check, read: ReadOption): unknown {
  const value = read(
    path,
    Array.isArray(option) ? Object.freeze(Array.from(option)) : option,
    check
  )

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
  } else if (typeof check === "object" && check !== null) {
    const settings = checkSettings(path, value, check, read)
    return isObject(settings) ? freezeOption(settings) : settings
  }

  return value
}

// Its functions can read their other settings with `this`, but nobody can change one that was checked. The
// ones next to all options, such as onSignin, get nothing.
function freezeOption<T extends object>(settings: T, hasThis = true): T {
  const option: Record<string, unknown> = {}

  for (const [name, value] of Object.entries(settings)) {
    option[name] = typeof value === "function" ? value.bind(hasThis ? option : undefined) : value
  }

  return Object.freeze(option) as T
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isStringList(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
}
