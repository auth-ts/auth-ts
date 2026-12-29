import type { KeyOfUnion } from "./client_types"
import type { CookiesOptions } from "./cookies"
import type { DrizzleDatabaseOptions } from "./drizzle"
import type { EmailAddressOptions, PasskeyOptions } from "./emails"
import { checkSwitch, isFeatureConfigured } from "./feature_options"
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

// TypeScript asks for a new setting here too, so a misspelling of it is found.
type Checks<Options> = Record<KeyOfUnion<Options>, Check>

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
  identityVerification: null,
  sendTwoFactorRegisteredNotificationEmail: "function",
  sendTwoFactorDeletedNotificationEmail: "function",
  sendRecoveryCodeUsedNotificationEmail: "function"
}

const password: Checks<PasswordOptions> = {
  enabled: "switch",
  reset: null,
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
  signinCode: null,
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

// Settings that would change nothing in another place, such as two-step verification that stays off. Only
// those that can't mean anything else, because names such as key or reset can be the app's own.
const settingPaths: Record<string, string> = {
  twoFactor: "password.twoFactor",
  totp: "password.twoFactor.totp",
  allowRememberDevice: "password.twoFactor.allowRememberDevice",
  allowPasskeyOnly: "passkey.allowPasskeyOnly",
  accountSwitching: "session.accountSwitching",
  automaticLinking: "automaticLinking in a provider of oauth"
}

/**
 * Checks what TypeScript would refuse, for JavaScript and for values that aren't what their type says.
 * Never calls a function of the app.
 */
export function checkAuthOptions(authOptions: AuthOptions): void {
  if (!isObject(authOptions)) {
    throw new Error("createAuth needs an object with your options")
  }

  if (!isObject(authOptions.database)) {
    throw new Error("database must be { db } with your Drizzle connection, or a database adapter")
  }

  checkSettings("", authOptions, options)

  for (const name of ["session", "cookies", "logs"] as const) {
    if (isFeatureConfigured(authOptions[name]) && !isObject(authOptions[name])) {
      throw new Error(`${name} must be an object`)
    }
  }

  // An adapter can have anything.
  if (!("findOne" in authOptions.database)) {
    checkSettings("database.", authOptions.database, drizzle)

    if (!isFeatureConfigured(authOptions.database.db)) {
      throw new Error("database.db must be your Drizzle connection")
    }
  }

  const { applicationActions } = authOptions

  if (
    isFeatureConfigured(applicationActions) &&
    !(Array.isArray(applicationActions) && applicationActions.every(isString))
  ) {
    throw new Error("applicationActions must be a list of names")
  }

  checkOAuthProviders(authOptions.oauth)
}

// A provider that is off needs its settings too, for the accounts that are connected.
function checkOAuthProviders(oauth: unknown): void {
  if (!isFeatureConfigured(oauth)) {
    return
  }

  if (!isObject(oauth) || Array.isArray(oauth)) {
    throw new Error("oauth must be an object with a provider for each name")
  }

  for (const [name, value] of Object.entries(oauth)) {
    const path = `oauth.${name}`

    if (!isObject(value)) {
      throw new Error(
        `${path} must be a provider. To turn it off, set enabled to false in its options`
      )
    }

    checkSettings(`${path}.`, value, provider)

    if (typeof value.getUser !== "function") {
      throw new Error(`${path}.getUser must be a function`)
    }

    for (const setting of oauthTextSettings) {
      if (!isSetLater(value, setting) && !isString(value[setting])) {
        throw new Error(`${path}.${setting} must be a string`)
      }
    }

    const { scopes, tokenEndpointAuthMethod } = value

    if (!isSetLater(value, "scopes") && !(Array.isArray(scopes) && scopes.every(isString))) {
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

const oauthTextSettings = ["clientId", "clientSecret", "authorizationURL", "tokenURL"] as const

/** Fails when someone signs in, because a build may not have the environment variables. */
export function checkOAuthSettingsAreSet(name: string, value: OAuthProvider): void {
  for (const setting of [...oauthTextSettings, "scopes"] as const) {
    if (value[setting] === undefined) {
      throw new Error(`oauth.${name}.${setting} is not set`)
    }
  }
}

/**
 * Whether a setting is there without a value, such as an environment variable during a build. That fails
 * when it's first used instead. A setting that isn't there at all was forgotten.
 */
export function isSetLater(option: object, name: string): boolean {
  return name in option && (option as Record<string, unknown>)[name] === undefined
}

// What isn't an object has its own error where the option is resolved.
function checkSettings(path: string, option: unknown, checks: Record<string, Check>): void {
  if (!isObject(option)) {
    return
  }

  // A variable can have the app's own fields, which TypeScript allows too. So this only refuses those
  // that look like a mistake.
  for (const name of Object.keys(option)) {
    if (Object.hasOwn(checks, name)) {
      continue
    }

    const intended = Object.hasOwn(settingPaths, name)
      ? settingPaths[name]
      : Object.keys(checks).find((known) => isMisspelling(name, known))

    if (intended !== undefined) {
      throw new Error(`${path}${name} isn't an option. Did you mean ${intended}?`)
    }
  }

  for (const [name, check] of Object.entries(checks)) {
    const value = option[name]

    if (check === "switch") {
      checkSwitch(`${path}${name}`, value)
    } else if (check === "function") {
      // JavaScript can also pass null.
      if (isFeatureConfigured(value) && typeof value !== "function") {
        throw new Error(`${path}${name} must be a function`)
      }
    } else if (check === "switch or function") {
      if (value !== undefined && typeof value !== "boolean" && typeof value !== "function") {
        throw new Error(`${path}${name} must be true, false or a function`)
      }
    } else if (check !== null) {
      checkSettings(`${path}${name}.`, value, check)
    }
  }
}

/** Whether they only differ in case, or by one letter that is wrong, missing, added or swapped. */
function isMisspelling(name: string, known: string): boolean {
  const a = name.toLowerCase()
  const b = known.toLowerCase()

  if (a === b) {
    return true
  }

  // Short names are too close to the app's own, such as auth to oauth.
  if (known.length < 6) {
    return false
  }

  let i = 0

  while (a[i] === b[i]) {
    i++
  }

  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    a.slice(i) === b.slice(i + 1) ||
    a.slice(i + 1) === b.slice(i) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  )
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

const isString = (value: unknown): value is string => typeof value === "string"
