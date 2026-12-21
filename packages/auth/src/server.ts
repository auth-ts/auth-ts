import { decodeBase64 } from "@oslojs/encoding";
import type { Database } from "./database";
import { cleanDatabase, setUpDatabase } from "./database";
import type { SendEmail } from "./email";
import { stdoutSendEmail } from "./email";
import type { LoggingOptions, RequestContext } from "./logging";
import {
  backgroundJobClearData,
  logBackgroundJobError,
  logBackgroundJobRun,
  logBackgroundJobRunCompletion,
} from "./logging";
import { generateLongItemId } from "./random";
import { Limit } from "./ratelimit";
import { webauthnAuthenticatorsJSON } from "./webauthn_authenticators";

export interface AuthOptions {
  database: Database;
  origin?: string;
  sendEmail?: SendEmail;
  logs?: Partial<LoggingOptions>;
  clientIPAddressHeader?: string;
  requestIdHeader?: string;
}

export interface SharedServer {
  database: Database;
  configuredOrigin: string | null;
  sendEmail: SendEmail;
  logging: LoggingOptions;
  clientIPAddressHeader: string;
  requestIdHeader: string;
  webauthnAuthenticatorNames: Map<string, string>;
  signingKeys: Server["signingKeys"];
  databaseSetUp: Promise<void> | null;

  userEmailCodeVerificationAuthenticationRateLimit: Limit;
  userPasswordAuthenticationRateLimit: Limit;
  userPasswordResetCodeVerificationRateLimit: Limit;
  emailAddressVerificationRateLimit: Limit;
  unverifiedEmailAddressEmailRateLimit: Limit;
  userEmailRateLimit: Limit;
  requestRateLimit: Limit;
}

export interface Server extends SharedServer {
  origin: string;
  webauthnRelyingPartyId: string;
  signingKeys: {
    id: string;
    privateKey: CryptoKey;
    publicKey: CryptoKey;
    publicJWK: JsonWebKey;
  }[];
  https(): boolean;
}

export function createSharedServer(options: AuthOptions): SharedServer {
  const webauthnAuthenticatorNames = new Map<string, string>();
  for (const [encodedAuthenticatorId, authenticatorName] of Object.entries(
    webauthnAuthenticatorsJSON,
  )) {
    const authenticatorId = decodeBase64(encodedAuthenticatorId);
    webauthnAuthenticatorNames.set(authenticatorIdKey(authenticatorId), authenticatorName);
  }

  return {
    database: options.database,
    configuredOrigin: options.origin ?? null,
    sendEmail: options.sendEmail ?? stdoutSendEmail,
    logging: {
      internalError: true,
      backgroundJob: true,
      actionResult: false,
      requestEmail: false,
      requestEvent: false,
      ...options.logs,
    },
    clientIPAddressHeader: options.clientIPAddressHeader ?? "X-Real-IP",
    requestIdHeader: options.requestIdHeader ?? "X-Railway-Request-Id",
    webauthnAuthenticatorNames,
    signingKeys: [],
    databaseSetUp: null,

    userEmailCodeVerificationAuthenticationRateLimit: new Limit(1_000, 5, 60 * 1000),
    userPasswordAuthenticationRateLimit: new Limit(1_000, 5, 60 * 1000),
    userPasswordResetCodeVerificationRateLimit: new Limit(1_000, 5, 60 * 1000),
    emailAddressVerificationRateLimit: new Limit(1_000, 5, 60 * 1000),
    unverifiedEmailAddressEmailRateLimit: new Limit(1_000, 5, 30 * 60 * 1000),
    userEmailRateLimit: new Limit(1_000, 5, 60 * 1000),
    requestRateLimit: new Limit(10_000, 100, 1000),
  };
}

export function authenticatorIdKey(authenticatorId: Uint8Array): string {
  return Array.from(authenticatorId, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function getWebauthnAuthenticatorName(
  server: Server,
  authenticatorId: Uint8Array,
): string | null {
  return server.webauthnAuthenticatorNames.get(authenticatorIdKey(authenticatorId)) ?? null;
}

export async function createServer(shared: SharedServer, request: Request): Promise<Server> {
  if (shared.databaseSetUp === null) {
    shared.databaseSetUp = setUpDatabase(shared.database).catch((error: unknown) => {
      shared.databaseSetUp = null;
      throw error;
    });
  }
  await shared.databaseSetUp;

  const origin = shared.configuredOrigin ?? new URL(request.url).origin;
  return Object.assign(Object.create(shared) as SharedServer, {
    origin,
    webauthnRelyingPartyId: new URL(origin).hostname,
    https(): boolean {
      return origin.startsWith("https://");
    },
  }) as Server;
}

export function getRequestContext(shared: SharedServer, request: Request): RequestContext {
  return {
    requestId: request.headers.get(shared.requestIdHeader) ?? generateLongItemId(),
    clientIPAddress: request.headers.get(shared.clientIPAddressHeader) ?? "",
  };
}

export async function clearDataBackgroundJob(shared: SharedServer): Promise<void> {
  const runId = generateLongItemId();
  logBackgroundJobRun(shared, runId, backgroundJobClearData);

  try {
    await cleanDatabase(shared.database);
  } catch (error) {
    logBackgroundJobError(
      shared,
      runId,
      backgroundJobClearData,
      `failed to clean database: ${String(error)}`,
    );
  }

  shared.userEmailCodeVerificationAuthenticationRateLimit.clear();
  shared.userPasswordAuthenticationRateLimit.clear();
  shared.userPasswordResetCodeVerificationRateLimit.clear();
  shared.emailAddressVerificationRateLimit.clear();
  shared.unverifiedEmailAddressEmailRateLimit.clear();

  logBackgroundJobRunCompletion(shared, runId, backgroundJobClearData);
}
