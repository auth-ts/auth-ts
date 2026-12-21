import { decodeBase64 } from "@oslojs/encoding"
import { type AuthDatabase, cleanDatabase } from "./database"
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
import { DatabaseLimit, Limit } from "./ratelimit"
import { Semaphore } from "./semaphore"
import { webauthnAuthenticatorsJSON } from "./webauthn_authenticators"

export interface AuthOptions {
  database: AuthDatabase
  origin?: string
  basePath?: string
  sendEmail?: SendEmail
  logs?: Partial<LoggingOptions>
  clientIPAddressHeader?: string
  requestIdHeader?: string
}

export interface SharedServer {
  database: AuthDatabase
  configuredOrigin: string | null
  basePath: string
  sendEmail: SendEmail
  logging: LoggingOptions
  clientIPAddressHeader: string
  requestIdHeader: string
  webauthnAuthenticatorNames: Map<string, string>
  cpuIntensiveSemaphore: Semaphore

  userEmailCodeVerificationAuthenticationRateLimit: DatabaseLimit
  userPasswordAuthenticationRateLimit: DatabaseLimit
  userPasswordResetCodeVerificationRateLimit: DatabaseLimit
  emailAddressVerificationRateLimit: DatabaseLimit
  unverifiedEmailAddressEmailRateLimit: DatabaseLimit
  userEmailRateLimit: DatabaseLimit
  userSetPasswordRateLimit: DatabaseLimit
  requestRateLimit: Limit
  clearDataLimit: DatabaseLimit
  clearDataCheckLimit: Limit
}

export interface Server extends SharedServer {
  origin: string
  webauthnRelyingPartyId: string
  https(): boolean
}

export function createSharedServer(options: AuthOptions): SharedServer {
  const webauthnAuthenticatorNames = new Map<string, string>()
  for (const [encodedAuthenticatorId, authenticatorName] of Object.entries(
    webauthnAuthenticatorsJSON
  )) {
    const authenticatorId = decodeBase64(encodedAuthenticatorId)
    webauthnAuthenticatorNames.set(authenticatorIdKey(authenticatorId), authenticatorName)
  }

  const database = options.database

  return {
    database,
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

    userEmailCodeVerificationAuthenticationRateLimit: new DatabaseLimit(
      database,
      "userEmailCodeVerificationAuthenticationRateLimit",
      5,
      60 * 1000
    ),
    userPasswordAuthenticationRateLimit: new DatabaseLimit(
      database,
      "userPasswordAuthenticationRateLimit",
      5,
      60 * 1000
    ),
    userPasswordResetCodeVerificationRateLimit: new DatabaseLimit(
      database,
      "userPasswordResetCodeVerificationRateLimit",
      5,
      60 * 1000
    ),
    emailAddressVerificationRateLimit: new DatabaseLimit(
      database,
      "emailAddressVerificationRateLimit",
      5,
      60 * 1000
    ),
    unverifiedEmailAddressEmailRateLimit: new DatabaseLimit(
      database,
      "unverifiedEmailAddressEmailRateLimit",
      5,
      30 * 60 * 1000
    ),
    userEmailRateLimit: new DatabaseLimit(database, "userEmailRateLimit", 5, 60 * 1000),
    userSetPasswordRateLimit: new DatabaseLimit(database, "userSetPasswordRateLimit", 5, 60 * 1000),
    requestRateLimit: new Limit(10_000, 100, 1000),
    clearDataLimit: new DatabaseLimit(database, "clearDataLimit", 1, 24 * 60 * 60 * 1000),
    clearDataCheckLimit: new Limit(1, 1, 60 * 60 * 1000)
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
  if (!shared.clearDataCheckLimit.consume(backgroundJobClearData)) {
    return
  }

  const runId = generateLongItemId()

  try {
    if (!(await shared.clearDataLimit.consume(backgroundJobClearData))) {
      return
    }
    logBackgroundJobRun(shared, runId, backgroundJobClearData)
    await cleanDatabase(shared.database)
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
