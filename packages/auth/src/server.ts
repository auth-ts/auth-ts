import { decodeBase64 } from "@oslojs/encoding"
import type { AuthMethod } from "./action_definitions"
import { type AuthDatabase, cleanDatabase, cleanRateLimits } from "./database"
import { createDrizzleAuthDatabase, type DrizzleDatabaseOptions } from "./drizzle"
import type { SendEmail } from "./email"
import { stdoutSendEmail } from "./email"
import type { LoggingOptions } from "./logging"
import {
  backgroundJobClearData,
  logBackgroundJobError,
  logBackgroundJobRun,
  logBackgroundJobRunCompletion
} from "./logging"
import { generateLongItemId } from "./random"
import { DatabaseLimit, Limit, type RateLimitConfig, type RateLimiter } from "./ratelimit"
import { Semaphore } from "./semaphore"
import { webauthnAuthenticatorsJSON } from "./webauthn_authenticators"

export interface AuthOptions {
  database: DrizzleDatabaseOptions | AuthDatabase
  password?: boolean
  passkey?: boolean
  emailCode?: boolean
  origin?: string
  basePath?: string
  sendEmail?: SendEmail
  rateLimit?: RateLimitConfig
  logs?: Partial<LoggingOptions>
  clientIPAddressHeader?: string
  requestIdHeader?: string
}

export interface SharedServer {
  database: AuthDatabase
  authMethods: Record<AuthMethod, boolean>
  identityVerification: boolean
  configuredOrigin: string | null
  basePath: string
  sendEmail: SendEmail
  logging: LoggingOptions
  clientIPAddressHeader: string
  requestIdHeader: string
  webauthnAuthenticatorNames: Map<string, string>
  cpuIntensiveSemaphore: Semaphore

  userEmailCodeVerificationAuthenticationRateLimit: RateLimiter
  userPasswordAuthenticationRateLimit: RateLimiter
  userPasswordResetCodeVerificationRateLimit: RateLimiter
  emailAddressVerificationRateLimit: RateLimiter
  unverifiedEmailAddressEmailRateLimit: RateLimiter
  userEmailRateLimit: RateLimiter
  userSetPasswordRateLimit: RateLimiter
  requestRateLimit: Limit
  rateLimitsInDatabase: boolean
  clearDataLimit: Limit
}

export interface Server extends SharedServer {
  origin: string
  webauthnRelyingPartyId: string
  https(): boolean
}

export function getAuthDatabase({ database }: AuthOptions): AuthDatabase {
  return "db" in database ? createDrizzleAuthDatabase(database) : database
}

export function createSharedServer(options: AuthOptions): SharedServer {
  const { password = false, passkey = false, emailCode = false } = options
  if (!password && !emailCode) {
    throw new Error("password or emailCode must be turned on")
  }

  const database = getAuthDatabase(options)

  const webauthnAuthenticatorNames = new Map<string, string>()
  for (const [encodedAuthenticatorId, authenticatorName] of Object.entries(
    webauthnAuthenticatorsJSON
  )) {
    const authenticatorId = decodeBase64(encodedAuthenticatorId)
    webauthnAuthenticatorNames.set(authenticatorIdKey(authenticatorId), authenticatorName)
  }

  function createLimit(
    name: string,
    maxTokenCount: number,
    refillIntervalMilliseconds: number
  ): RateLimiter {
    const { rateLimit = "memory" } = options
    if (rateLimit === "database") {
      return new DatabaseLimit(database, name, maxTokenCount, refillIntervalMilliseconds)
    }
    if (rateLimit === "memory") {
      return new Limit(1_000, maxTokenCount, refillIntervalMilliseconds)
    }
    return {
      consume: (key) => rateLimit.consume(`${name}:${key}`)
    }
  }

  return {
    database,
    authMethods: { password, passkey, emailCode },
    identityVerification: passkey || emailCode,
    configuredOrigin: options.origin === undefined ? null : new URL(options.origin).origin,
    basePath: options.basePath ?? "/auth",
    sendEmail: options.sendEmail ?? stdoutSendEmail,
    logging: {
      internalError: true,
      backgroundJob: true,
      actionResult: false,
      requestEmail: false,
      requestEvent: false,
      ...options.logs
    },
    clientIPAddressHeader: options.clientIPAddressHeader ?? "X-Real-IP",
    requestIdHeader: options.requestIdHeader ?? "X-Railway-Request-Id",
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
    userSetPasswordRateLimit: createLimit("userSetPasswordRateLimit", 5, 60 * 1000),
    requestRateLimit: new Limit(10_000, 100, 1000),
    rateLimitsInDatabase: options.rateLimit === "database",
    clearDataLimit: new Limit(1, 1, 24 * 60 * 60 * 1000)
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
  const origin = shared.configuredOrigin ?? new URL(request.url).origin
  return Object.assign(Object.create(shared) as SharedServer, {
    origin,
    webauthnRelyingPartyId: new URL(origin).hostname,
    https(): boolean {
      return origin.startsWith("https://")
    }
  }) as Server
}

export function getRequestId(shared: SharedServer, request: Request): string {
  const requestId = request.headers.get(shared.requestIdHeader) ?? ""
  return requestId === "" ? generateLongItemId() : requestId
}

export function getClientIPAddress(shared: SharedServer, request: Request): string {
  return request.headers.get(shared.clientIPAddressHeader) ?? ""
}

export async function clearDataBackgroundJob(shared: SharedServer): Promise<void> {
  if (!shared.clearDataLimit.consume(backgroundJobClearData)) {
    return
  }

  const runId = generateLongItemId()

  try {
    logBackgroundJobRun(shared, runId, backgroundJobClearData)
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
  }

  logBackgroundJobRunCompletion(shared, runId, backgroundJobClearData)
}
