import type { LocalizationOptions } from "../http/get-error-message"
import type { JwtAlgorithm } from "../jwt/import-signing-key"
import type { Logger, LogLevel } from "../lib/logger"
import type { Duration } from "../lib/parse-duration"
import type {
  AdditionalFieldsSchema,
  AuthDatabase,
  AuthSession,
  AuthTable,
  AuthUser
} from "./auth-database"

/** What `sendCode` is told about the code to deliver. */
export interface SendCodeContext {
  /** The code in plain text. Deliver it; never store it. */
  code: string
  /** The code grouped for reading, e.g. `ABCD-EFGH`. */
  formattedCode: string
  /** The locale this request resolved to, matching its error messages. */
  locale: string
  /** The request's headers, e.g. `Host` for branding or `User-Agent`. */
  headers: Headers
  /** Why the code was sent, so each email can read differently. */
  purpose:
    | "signIn"
    | "identity"
    | "emailChange"
    | "phoneChange"
    | "passwordReset"
}

/** What every changed-identifier notification is told. */
export interface ChangedNotificationContext {
  /** The user, carrying the new identifier. */
  user: AuthUser
  /** The locale this request resolved to. */
  locale: string
  /** The request's headers. */
  headers: Headers
}

/** What an email-changed notification is told. */
export interface EmailChangedNotificationContext
  extends ChangedNotificationContext {
  /** The address that was replaced. */
  emailAddress: string
}

/** What a phone-number-changed notification is told. */
export interface PhoneNumberChangedNotificationContext
  extends ChangedNotificationContext {
  /** The number that was replaced. */
  phoneNumber: string
}

/** What a signed-in notification is told. */
export interface SignedInNotificationContext {
  /** The account's address. */
  emailAddress: string
  /** The user who signed in. */
  user: AuthUser
  /** The new session: `userAgent`, `ipAddress`, `createdAt` and `amr`. */
  session: AuthSession
  /** The locale this request resolved to. */
  locale: string
  /** The request's headers. */
  headers: Headers
}

/** What a passkey notification is told. */
export interface PasskeyNotificationContext {
  /** The account's address. */
  emailAddress: string
  /** The passkey's owner. */
  user: AuthUser
  /** The name the user gave the passkey. */
  passkeyName: string
  /** The locale this request resolved to. */
  locale: string
  /** The request's headers. */
  headers: Headers
}

/** What a password-updated notification is told. */
export interface PasswordUpdatedNotificationContext {
  /** The account's address. */
  emailAddress: string
  /** The user whose password changed. */
  user: AuthUser
  /** The locale this request resolved to. */
  locale: string
  /** The request's headers. */
  headers: Headers
}

/** Email delivery. Setting it enables email sign-in. */
export interface EmailOptions {
  /** Sends a verification code by email. */
  sendCode(
    context: SendCodeContext & { emailAddress: string }
  ): Promise<void> | void
  /** Tells an existing account that someone signed in. A failure is logged. */
  sendSignedInNotification?(
    context: SignedInNotificationContext
  ): Promise<void> | void
  /** Tells the old address it was replaced. A failure is logged. */
  sendEmailChangedNotification?(
    context: EmailChangedNotificationContext
  ): Promise<void> | void
  /** Tells the account a passkey was registered. */
  sendPasskeyRegisteredNotification?(
    context: PasskeyNotificationContext
  ): Promise<void> | void
  /** Tells the account a passkey was deleted. */
  sendPasskeyDeletedNotification?(
    context: PasskeyNotificationContext
  ): Promise<void> | void
  /** Tells the account its password changed. */
  sendPasswordUpdatedNotification?(
    context: PasswordUpdatedNotificationContext
  ): Promise<void> | void
}

/** SMS delivery. Setting it enables phone sign-in. */
export interface SmsOptions {
  /** Sends a verification code by text message. */
  sendCode(
    context: SendCodeContext & { phoneNumber: string }
  ): Promise<void> | void
  /** Tells the old number it was replaced. A failure is logged. */
  sendPhoneNumberChangedNotification?(
    context: PhoneNumberChangedNotificationContext
  ): Promise<void> | void
}

/** Client credentials for one OAuth provider. */
export interface ProviderCredentials {
  /** The OAuth app's client ID. */
  clientId: string
  /** The OAuth app's client secret. */
  clientSecret: string
  /** Scopes to request beyond the ones sign-in needs. */
  scopes?: string[]
  /**
   * Requests a refresh token for later API calls. Google then shows consent on every sign-in.
   * @default false
   */
  offlineAccess?: boolean
}

/** The OAuth providers. */
export interface ProvidersOptions {
  /** Sign in with GitHub. */
  github?: ProviderCredentials
  /** Sign in with Google. */
  google?: ProviderCredentials
}

/**
 * Claims merged into every session token: an object, or a function of the user and session.
 * `sub`, `iat` and `exp` are refused.
 */
export type JwtClaims =
  | Record<string, unknown>
  | ((
      user: AuthUser,
      session: AuthSession
    ) => Record<string, unknown> | Promise<Record<string, unknown>>)

/** Token signing. */
export interface JwtOptions {
  /**
   * PKCS#8 private key PEM. A literal `\n` counts as a newline, so the one-line value `keygen` writes works with any env loader. Construction throws without one, or unless it is a single `PRIVATE KEY` PEM block, with only whitespace around it, whose base64 body is a PKCS#8 key of the kind `alg` needs, exactly as long as its header says. A key that passes with wrong bytes inside still fails on first use.
   * @default process.env.JWT_PRIVATE_KEY
   */
  privateKey?: string
  /**
   * Signing algorithm: `ES256`, `RS256` or `EdDSA`. Match `keygen --alg`.
   * @default "ES256"
   */
  alg?: JwtAlgorithm
  /**
   * Access-token lifetime, which is also the revocation delay. A sliding session caps it at half of `session.ttl` plus a minute; a fixed one, at the time left.
   * @default "1h"
   */
  ttl?: Duration
  /**
   * Claims merged into every token.
   * @default { role: "authenticated" }
   */
  claims?: JwtClaims
  /** Sets `aud` and makes verification require it. */
  audience?: string
}

/** Where the public key set lives, when not at `<origin>/jwks.json`. */
export interface JwksOptions {
  /**
   * The key set's public URL, advertised as `jwks_uri`.
   * @default "<baseURL>/jwks.json"
   */
  url?: string
  /** The parsed `jwks.json`, served at `<basePath>/jwks`. */
  json?: unknown
}

/** Refresh-token lifetime. */
export interface SessionOptions {
  /**
   * How long a session lives past its last use, or past creation without `sliding`.
   * @default "10d"
   */
  ttl?: Duration
  /**
   * Extends expiry on use, so `ttl` measures inactivity. Written hourly, or every half `ttl` if shorter. Access tokens expire by half `ttl` plus a minute after the last write.
   * @default true
   */
  sliding?: boolean
}

/** Refresh-cookie name and scope. `HttpOnly`, `Secure` and `SameSite=Lax` are fixed. */
export interface CookieOptions {
  /**
   * Stored as `__Host-<name>.<userId>.<sessionId>` where the browser allows the prefix.
   * @default "auth-ts.refresh"
   */
  name?: string
  /**
   * Cookie path. Narrowing it to `basePath` stops server-side session reads.
   * @default "/"
   */
  path?: string
  /** Domain for the readable hint cookie, e.g. `"example.com"`. Only for cross-subdomain setups. */
  hintDomain?: string
}

/** User-record options. */
export interface UserOptions<
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
> {
  /** Extra users columns sign-up may set and `updateUser` may edit, e.g. `{ plan: "string" }`. */
  additionalFields?: S
}

/** A token bucket: `capacity` tokens, one back every `refill`. */
export interface RateLimitBucket {
  /** Tokens the bucket holds. */
  capacity: number
  /** Time to refill one token. */
  refill: Duration
}

/** Your own bucket store. */
export interface RateLimitStorage {
  /** Takes one token atomically. `rule.refill` and `retryAfter` are seconds. */
  consume(
    key: string,
    rule: { capacity: number; refill: number }
  ): Promise<{ allowed: boolean; retryAfter: number | null }>
}

/** Built-in limits on sign-in abuse and requests. */
export interface RateLimitOptions {
  /**
   * Where buckets are counted. `"database"` needs the `rateLimits` table.
   * @default "memory"
   */
  storage?: "memory" | "database"
  /** Your own store. `storage` is then ignored. */
  customStorage?: RateLimitStorage
  /**
   * Wrong codes per address or user, from anyone.
   * @default { capacity: 5, refill: "1m" }
   */
  guesses?: RateLimitBucket
  /**
   * Wrong password reset codes per user, separate from `guesses`.
   * @default { capacity: 5, refill: "1m" }
   */
  resetGuesses?: RateLimitBucket
  /**
   * Codes sent to one address, from anyone.
   * @default { capacity: 5, refill: "30m" }
   */
  sends?: RateLimitBucket
  /**
   * "Confirm it's you" codes per user, separate from `sends`.
   * @default { capacity: 5, refill: "1m" }
   */
  identitySends?: RateLimitBucket
  /**
   * Password attempts and sets, per user.
   * @default { capacity: 5, refill: "1m" }
   */
  passwords?: RateLimitBucket
  /**
   * Requests per client IP, across every endpoint.
   * @default { capacity: 100, refill: "1s" }
   */
  requests?: RateLimitBucket
}

/** The name of one built-in limit. */
export type RateLimitName = Exclude<
  keyof RateLimitOptions,
  "storage" | "customStorage"
>

/** The shape of the codes `sendCode` delivers. */
export interface VerificationCodeOptions {
  /**
   * `alphanumeric` is A–Z and 2–9 without I, O, 0 and 1. `numeric` suits phone autofill.
   * @default "alphanumeric"
   */
  alphabet?: "alphanumeric" | "numeric"
  /**
   * Symbols per code, 6 to 12.
   * @default 8
   */
  length?: number
}

/** Where passkeys are used. */
export interface PasskeyOptions {
  /**
   * The WebAuthn RP ID.
   * @default The origin's host.
   */
  relyingPartyId?: string
}

/** How codes and passwords are hashed. */
export interface HashOptions {
  /**
   * Changing it rehashes each password at sign-in.
   * @default "scrypt"
   */
  algorithm?: "scrypt" | "argon2id"
  /**
   * scrypt: log2 of N, 12 to 20.
   * @default 12
   */
  cost?: number
  /**
   * argon2id: KiB, 16384 to 1048576.
   * @default 16384
   */
  memory?: number
  /**
   * Computes Argon2id where the runtime cannot.
   * @default `node:crypto`'s `argon2`
   */
  argon2id?: (parameters: {
    message: Uint8Array
    nonce: Uint8Array
    memory: number
    passes: number
    parallelism: number
    tagLength: number
  }) => Promise<Uint8Array> | Uint8Array
}

/** How passwords are checked. */
export interface PasswordOptions {
  /**
   * Whether to accept a new password.
   * @default Pwned Passwords range API
   */
  verifyPasswordStrength?(password: string): Promise<boolean> | boolean
}

/** Options accepted by `createAuth`. */
export interface AuthOptions<
  S extends AdditionalFieldsSchema = AdditionalFieldsSchema
> {
  /**
   * The four functions that read and write your tables.
   * @remarks `AuthDatabase`
   */
  database: AuthDatabase<NoInfer<S>>
  /**
   * Mints row ids. Leave unset to let your column defaults fill them.
   * A session id MUST be 1 to 128 characters, whether this or your
   * database makes it, so a native app can send several stored credentials
   * in one `X-Auth-Sessions` header. Sign-in checks the stored id; an empty
   * or longer one throws `AuthConfigError`, and the session is deleted.
   */
  generateId?: (table: AuthTable) => string | Promise<string>
  /** Email code sign-in. */
  email?: EmailOptions
  /** SMS code sign-in. */
  sms?: SmsOptions
  /**
   * Anonymous guest sign-in.
   * @default false
   */
  guest?: boolean
  /**
   * Password sign-in, beside emailed codes. Needs `email`.
   * @default false
   */
  password?: boolean | PasswordOptions
  /** GitHub and Google sign-in. */
  providers?: ProvidersOptions
  /**
   * Encrypts provider tokens. Required with `providers`.
   * @default process.env.AUTH_SECRET
   */
  secret?: string
  /** Token signing, lifetime and claims. */
  jwt?: JwtOptions
  /** Where the public key set lives. */
  jwks?: JwksOptions
  /**
   * Where the handler is mounted. OAuth callback URLs derive from it.
   * @default "/api/auth"
   */
  basePath?: string
  /**
   * This server's origin, e.g. `https://app.example.com`. Required for `iss` and discovery.
   * When set, it decides whether cookies are `Secure`; otherwise each request does.
   */
  baseURL?: string
  /**
   * Reads the origin from `X-Forwarded-Host` and `X-Forwarded-Proto`. Only behind a proxy that sets both.
   * @default false
   */
  trustedProxyHeaders?: boolean
  /** Refresh-token lifetime. */
  session?: SessionOptions
  /** Refresh-cookie name and scope. */
  cookie?: CookieOptions
  /** Additional user fields. */
  user?: UserOptions<S>
  /** Built-in rate limits. They cannot be switched off. */
  rateLimit?: RateLimitOptions
  /** Code alphabet and length. */
  verificationCode?: VerificationCodeOptions
  /** How codes and passwords are hashed. */
  hash?: HashOptions
  /** The passkey relying party. */
  passkey?: PasskeyOptions
  /**
   * Several users signed in to one browser, with account switching.
   * @default false
   */
  multiUser?: boolean
  /** Translated error messages. Codes stay the same. */
  localization?: LocalizationOptions
  /**
   * Your platform's client IP header.
   * @default "cf-connecting-ip"
   */
  ipAddressHeader?: string
  /** Exact origins, besides this one, allowed to make state-changing requests and use passkeys. Never `*`. */
  trustedOrigins?: string[]
  /**
   * Your platform's request id header, like `cf-ray`. A value counts only if
   * it is 1 to 128 ASCII letters, digits, `_`, `.`, `:` or `-`; any other gets a
   * random id.
   */
  requestIdHeader?: string
  /**
   * Serves `{basePath}/openapi.json` and a browsable `{basePath}/reference`.
   * @default false
   */
  openapi?: boolean
  /**
   * Minimum level logged.
   * @default "warn"
   */
  logLevel?: LogLevel
  /**
   * Log sink, e.g. pino.
   * @default One JSON object per line on `console`.
   */
  logger?: Logger
  /**
   * `"manual"` leaves cleanup to `auth.cleanup()`.
   * @default "auto"
   */
  cleanup?: "auto" | "manual"
  /** Runs cleanup after the response, e.g. Cloudflare's `ctx.waitUntil`. */
  waitUntil?: (promise: Promise<unknown>) => void
}
