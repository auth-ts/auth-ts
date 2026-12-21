import { decodeBase64 } from "@oslojs/encoding"
import type { AuthMethod } from "./action_definitions"
import { type AuthDatabase, cleanDatabase, cleanRateLimits } from "./database"
import { createDrizzleAuthDatabase, type DrizzleDatabaseOptions } from "./drizzle"
import type {
  EmailAddressOptions,
  Emails,
  IdentityVerificationEmailOptions,
  PasskeyOptions,
  PasswordOptions,
  SigninCodeOptions
} from "./emails"
import type { LoggingOptions } from "./logging"
import {
  backgroundJobClearData,
  logBackgroundJobError,
  logBackgroundJobRun,
  logBackgroundJobRunCompletion
} from "./logging"
import type { OAuthProvider } from "./oauth"
import { generateLongItemId } from "./random"
import {
  DatabaseLimit,
  Limit,
  type RateLimitConfig,
  type RateLimiter,
  unlimited
} from "./ratelimit"
import type { SetCookie } from "./cookies"
import { Semaphore } from "./semaphore"
import { webauthnAuthenticatorsJSON } from "./webauthn_authenticators"

interface BaseAuthOptions {
  database: DrizzleDatabaseOptions | AuthDatabase
  trustedOrigins?: string[]
  cookieDomain?: string
  setCookie?: SetCookie
  basePath?: string
  rateLimit?: RateLimitConfig
  logs?: Partial<LoggingOptions>
  clientIPAddressHeader?: string
}

export type AuthOptions = BaseAuthOptions &
  (
    | {
        emailAddress: EmailAddressOptions & IdentityVerificationEmailOptions
        password?: PasswordOptions
        passkey?: PasskeyOptions
        signinCode?: SigninCodeOptions
        oauth?: Record<string, OAuthProvider>
      }
    | {
        emailAddress: EmailAddressOptions & Partial<IdentityVerificationEmailOptions>
        password: PasswordOptions
        passkey?: undefined
        signinCode?: undefined
        oauth?: undefined
      }
    | {
        emailAddress?: undefined
        password?: undefined
        passkey?: Pick<PasskeyOptions, "enabled">
        signinCode?: undefined
        oauth: Record<string, OAuthProvider>
      }
  )

export interface SharedServer {
  database: AuthDatabase
  authMethods: Record<AuthMethod, boolean>
  enabledAuthMethods: Record<AuthMethod, boolean>
  emailAddress: boolean
  identityVerification: boolean
  identityVerificationTable: boolean
  oauthProviders: Record<string, OAuthProvider>
  trustedOrigins: string[]
  cookieDomain: string | null
  setCookie: SetCookie | null
  basePath: string
  emails: Emails
  logging: LoggingOptions
  clientIPAddressHeader: string
  webauthnAuthenticatorNames: Map<string, string>
  cpuIntensiveSemaphore: Semaphore

  userEmailCodeVerificationAuthenticationRateLimit: RateLimiter
  userPasswordAuthenticationRateLimit: RateLimiter
  userPasswordResetCodeVerificationRateLimit: RateLimiter
  emailAddressVerificationRateLimit: RateLimiter
  unverifiedEmailAddressEmailRateLimit: RateLimiter
  userEmailRateLimit: RateLimiter
  userEmailCodeRateLimit: RateLimiter
  userSetPasswordRateLimit: RateLimiter
  requestRateLimit: RateLimiter
  memoryRateLimits: Limit[]
  rateLimitsInDatabase: boolean
}

export interface Server extends SharedServer {
  origin: string
  requestOrigin: string
  webauthnRelyingPartyId: string
  extendedAuthSessionToken: string | null
  https(): boolean
}

export function getAuthDatabase({ database }: AuthOptions): AuthDatabase {
  return "db" in database ? createDrizzleAuthDatabase(database) : database
}

export function createSharedServer(options: AuthOptions): SharedServer {
  const password = Boolean(options.password)
  const passkey = Boolean(options.passkey)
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

  if ((password || signinCode) && !options.emailAddress) {
    throw new Error("password and signinCode need the emailAddress functions")
  }

  const database = getAuthDatabase(options)

  const webauthnAuthenticatorNames = new Map<string, string>()

  for (const [encodedAuthenticatorId, authenticatorName] of Object.entries(
    webauthnAuthenticatorsJSON
  )) {
    const authenticatorId = decodeBase64(encodedAuthenticatorId)
    webauthnAuthenticatorNames.set(authenticatorIdKey(authenticatorId), authenticatorName)
  }

  const memoryRateLimits: Limit[] = []

  function createLimit(
    name: string,
    maxTokenCount: number,
    refillIntervalMilliseconds: number
  ): RateLimiter {
    const { rateLimit = "database" } = options

    if (rateLimit === false) {
      return unlimited
    }

    if (rateLimit === "database") {
      return new DatabaseLimit(database, name, maxTokenCount, refillIntervalMilliseconds)
    }

    if (rateLimit === "memory") {
      const limit = new Limit(1_000, maxTokenCount, refillIntervalMilliseconds)
      memoryRateLimits.push(limit)
      return limit
    }

    return {
      consume: (key) => rateLimit(`${name}:${key}`)
    }
  }

  return {
    database,
    authMethods: { password, passkey, signinCode, oauth },
    enabledAuthMethods,
    emailAddress: Boolean(options.emailAddress),
    identityVerification:
      enabledAuthMethods.passkey || enabledAuthMethods.signinCode || enabledAuthMethods.oauth,
    identityVerificationTable: passkey || signinCode || oauth,
    oauthProviders,
    trustedOrigins: (options.trustedOrigins ?? []).map(parseOrigin),
    cookieDomain: options.cookieDomain ?? null,
    setCookie: options.setCookie ?? null,
    basePath: options.basePath ?? "/auth",
    emails: (options.emailAddress
      ? {
          ...options.emailAddress,
          ...options.password,
          ...options.passkey,
          ...options.signinCode
        }
      : {}) as Emails,
    logging: {
      internalError: true,
      backgroundJob: true,
      actionResult: false,
      requestEmail: false,
      requestEvent: false,
      ...options.logs
    },
    clientIPAddressHeader: options.clientIPAddressHeader ?? "X-Real-IP",
    webauthnAuthenticatorNames,
    cpuIntensiveSemaphore: new Semaphore(navigator.hardwareConcurrency),
    userEmailCodeVerificationAuthenticationRateLimit: createLimit(
      "userEmailCodeVerificationAuthenticationRateLimit",
      5,
      60 * 1000
    ),
    userPasswordAuthenticationRateLimit: createLimit(
      "userPasswordAuthenticationRateLimit",
      5,
      60 * 1000
    ),
    userPasswordResetCodeVerificationRateLimit: createLimit(
      "userPasswordResetCodeVerificationRateLimit",
      5,
      60 * 1000
    ),
    emailAddressVerificationRateLimit: createLimit(
      "emailAddressVerificationRateLimit",
      5,
      60 * 1000
    ),
    unverifiedEmailAddressEmailRateLimit: createLimit(
      "unverifiedEmailAddressEmailRateLimit",
      5,
      30 * 60 * 1000
    ),
    userEmailRateLimit: createLimit("userEmailRateLimit", 5, 60 * 1000),
    userEmailCodeRateLimit: createLimit("userEmailCodeRateLimit", 5, 60 * 1000),
    userSetPasswordRateLimit: createLimit("userSetPasswordRateLimit", 5, 60 * 1000),
    requestRateLimit: options.rateLimit === false ? unlimited : new Limit(10_000, 100, 1000),
    memoryRateLimits,
    rateLimitsInDatabase: (options.rateLimit ?? "database") === "database"
  }
}

export function authenticatorIdKey(authenticatorId: Uint8Array): string {
  return Array.from(authenticatorId, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export function getWebauthnAuthenticatorName(
  server: SharedServer,
  authenticatorId: Uint8Array
): string | null {
  return server.webauthnAuthenticatorNames.get(authenticatorIdKey(authenticatorId)) ?? null
}

export async function createServer(shared: SharedServer, request: Request): Promise<Server> {
  const origin = getTrustedOrigin(shared, request) ?? getRequestOrigin(request)
  return Object.assign(Object.create(shared) as SharedServer, {
    origin,
    requestOrigin: getCallbackOrigin(request),
    webauthnRelyingPartyId: new URL(origin).hostname,
    extendedAuthSessionToken: null,
    https(): boolean {
      // Behind a proxy, only these headers show that the site uses HTTPS.
      return (
        request.url.startsWith("https://") ||
        request.headers.get("Origin")?.startsWith("https://") === true ||
        request.headers.get("X-Forwarded-Proto") === "https"
      )
    }
  }) as Server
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

export function getClientIPAddress(shared: SharedServer, request: Request): string {
  return request.headers.get(shared.clientIPAddressHeader) ?? ""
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
