import { AuthConfigError } from "../http/auth-config-error"
import type { LocalizationOptions } from "../http/get-error-message"
import { assertNoReservedFields } from "../http/validate-additional-fields"
import type { HashParameters } from "../lib/hash"
import { hasBuiltinArgon2id } from "../lib/hash"
import type { Logger, LogLevel } from "../lib/logger"
import type { Duration } from "../lib/parse-duration"
import { parseDuration } from "../lib/parse-duration"
import { verifyUserPasswordStrength } from "../password/password"
import { normalizeBasePath } from "../shared/base-path"
import type {
  AdditionalFieldsSchema,
  AuthDatabase,
  AuthTable
} from "./auth-database"
import type {
  AuthOptions,
  EmailOptions,
  HashOptions,
  JwksOptions,
  JwtClaims,
  JwtOptions,
  PasskeyOptions,
  PasswordOptions,
  ProviderCredentials,
  ProvidersOptions,
  RateLimitBucket,
  RateLimitName,
  RateLimitOptions,
  SessionOptions,
  SmsOptions,
  VerificationCodeOptions
} from "./auth-options"

/**
 * The configuration the server runs on: {@link AuthOptions} after
 * defaults, environment lookups, and validation.
 *
 * Options are what you pass; this is what resolving them produces. The
 * difference is the point of having two types: every optional field here is
 * optional because it is genuinely absent from the deployment — no
 * `baseURL` — never because a default has not been applied yet. Exposed as
 * `auth.config`, and carried on the internals as `config`, so nothing
 * downstream of construction ever re-derives a default or re-checks a value.
 */
export interface AuthConfig {
  db: AuthDatabase
  generateId?: (table: AuthTable) => string | Promise<string>
  email?: EmailOptions
  sms?: SmsOptions
  guest: boolean
  password: Required<PasswordOptions> & { enabled: boolean }
  providers: ProvidersOptions
  secret?: string
  jwt: Required<Pick<JwtOptions, "privateKey" | "alg" | "ttl" | "claims">> &
    Pick<JwtOptions, "audience">
  jwks?: JwksOptions
  basePath: string
  baseURL?: string
  trustedProxyHeaders: boolean
  issuer?: string
  session: Required<SessionOptions>
  cookie: {
    name: string
    path: string
    /** Set only for a cross-subdomain deployment; see {@link CookieOptions.hintDomain}. */
    hintDomain?: string
    stateName: string
  }
  user: {
    additionalFields: AdditionalFieldsSchema
  }
  rateLimit: Required<Omit<RateLimitOptions, "customStorage">> &
    Pick<RateLimitOptions, "customStorage">
  verificationCode: Required<VerificationCodeOptions>
  hash: HashParameters & Pick<HashOptions, "argon2id">
  passkey: PasskeyOptions
  multiUser: boolean
  localization?: LocalizationOptions
  ipAddressHeader: string
  trustedOrigins: string[]
  requestIdHeader?: string
  openapi: boolean
  logLevel: LogLevel
  logger?: Logger
  cleanup: "auto" | "manual"
  waitUntil?: (promise: Promise<unknown>) => void
}

/**
 * Field names core owns, which therefore cannot be declared as additional fields.
 *
 * `name` and `image` are included because `POST /user` takes a flat body: if
 * an additional field shared one of those names, the two would collide silently.
 * `locale` is deliberately *not* reserved — core stores no locale, so declaring
 * one as an additional field is exactly how you persist a preference.
 */
const RESERVED_USER_FIELDS = [
  "id",
  "emailAddress",
  "phoneNumber",
  "type",
  "primaryUserId",
  "name",
  "image"
] as const

const DEFAULT_RATE_LIMIT: Record<RateLimitName, RateLimitBucket> = {
  guesses: { capacity: 5, refill: "1m" },
  resetGuesses: { capacity: 5, refill: "1m" },
  sends: { capacity: 5, refill: "30m" },
  identitySends: { capacity: 5, refill: "1m" },
  passwords: { capacity: 5, refill: "1m" },
  requests: { capacity: 100, refill: "1s" }
}

/** Every built-in limit's name. */
export const RATE_LIMIT_NAMES = Object.keys(
  DEFAULT_RATE_LIMIT
) as RateLimitName[]

function resolveVerificationCode(
  options: VerificationCodeOptions | undefined
): Required<VerificationCodeOptions> {
  const alphabet = options?.alphabet ?? "alphanumeric"
  const length = options?.length ?? 8

  if (alphabet !== "alphanumeric" && alphabet !== "numeric") {
    throw new AuthConfigError(
      `verificationCode.alphabet must be "alphanumeric" or "numeric".`
    )
  }
  if (!Number.isInteger(length) || length < 6 || length > 12) {
    throw new AuthConfigError(
      "verificationCode.length must be an integer from 6 to 12."
    )
  }

  return { alphabet, length }
}

function resolvePassword(
  options: AuthOptions["password"],
  email: EmailOptions | undefined
): AuthConfig["password"] {
  const { verifyPasswordStrength = verifyUserPasswordStrength } =
    typeof options === "object" ? options : {}

  if (options && !email) {
    throw new AuthConfigError(
      "password needs email: a code verifies the address at sign-up and resets a forgotten password."
    )
  }

  return { enabled: Boolean(options), verifyPasswordStrength }
}

function resolveHash(options: HashOptions = {}): AuthConfig["hash"] {
  const { algorithm = "scrypt", argon2id } = options
  const supplied = argon2id ? { argon2id } : {}

  if (argon2id !== undefined && typeof argon2id !== "function") {
    throw new AuthConfigError("hash.argon2id must be a function.")
  }
  if (algorithm === "scrypt") {
    if (options.memory !== undefined || options.passes !== undefined) {
      throw new AuthConfigError(
        "hash.memory and hash.passes belong to argon2id. With scrypt, set hash.cost."
      )
    }
    const cost = options.cost ?? 12
    if (!Number.isInteger(cost) || cost < 12 || cost > 20) {
      throw new AuthConfigError("hash.cost must be an integer from 12 to 20.")
    }

    return { algorithm, cost, ...supplied }
  }
  if (algorithm !== "argon2id") {
    throw new AuthConfigError(`hash.algorithm must be "scrypt" or "argon2id".`)
  }
  if (options.cost !== undefined) {
    throw new AuthConfigError(
      "hash.cost belongs to scrypt. With argon2id, set hash.memory and hash.passes."
    )
  }
  const memory = options.memory ?? 16384
  const passes = options.passes ?? 3
  if (!Number.isInteger(memory) || memory < 16384 || memory > 1048576) {
    throw new AuthConfigError(
      "hash.memory must be an integer from 16384 to 1048576, in KiB."
    )
  }
  if (!Number.isInteger(passes) || passes < 3 || passes > 10) {
    throw new AuthConfigError("hash.passes must be an integer from 3 to 10.")
  }
  if (!argon2id && !hasBuiltinArgon2id()) {
    throw new AuthConfigError(
      "This runtime has no built-in Argon2id. Set hash.argon2id to a function that computes it."
    )
  }

  return { algorithm, memory, passes, ...supplied }
}

/** What a missing `AUTH_SECRET` is told. */
export const MISSING_SECRET =
  "Missing AUTH_SECRET. Provider tokens are stored encrypted with it. Set secret or the AUTH_SECRET environment variable; `npx @auth-ts/cli keygen` prints one."

/** Reads an environment variable without assuming a Node-style global exists. */
function readEnvironmentVariable(name: string) {
  if (typeof process === "undefined") return undefined
  return process.env?.[name]
}

/**
 * Validates a duration option, returning it unchanged.
 *
 * `parseDuration` accepts a leading `-`, which is right for a general parser but
 * never right here: a negative TTL issues sessions and tokens that expired
 * before they were handed out, and a negative rate-limit window puts the window
 * start in the future. Both fail at runtime rather than at startup, which is
 * the trade this function exists to reverse.
 */
function requireDuration(value: Duration, optionName: string) {
  let milliseconds: number
  try {
    milliseconds = parseDuration(value)
  } catch (error) {
    throw new AuthConfigError(`${optionName}: ${(error as Error).message}`)
  }

  if (milliseconds < 0) {
    throw new AuthConfigError(
      `${optionName}: must not be negative. ${JSON.stringify(value)} would place every expiry it governs in the past.`
    )
  }

  return value
}

/**
 * Validates a lifetime — a duration something must stay valid for.
 *
 * Stricter than {@link requireDuration}: zero is never a setting here, only a
 * mistake, and the bound is a whole second rather than zero because that is the
 * precision these lifetimes actually get. A token's `exp` and a cookie's
 * `Max-Age` are whole seconds, rounded down, so anything under one second
 * mints a token with `exp === iat` or a cookie the browser deletes on arrival —
 * and nothing fails until the first request with it.
 */
function requireLifetime(value: Duration, optionName: string) {
  requireDuration(value, optionName)

  if (parseDuration(value) < 1000) {
    throw new AuthConfigError(
      `${optionName}: must be at least one second. ${JSON.stringify(value)} rounds down to zero whole seconds, so everything it governs would expire the moment it was issued.`
    )
  }

  return value
}

/** Claims `signToken` owns outright; a configured default for one is a misconfiguration. */
const SERVER_OWNED_CLAIMS = ["sub", "iat", "exp"] as const

/**
 * Refuses claims that `signToken` owns.
 *
 * Configured claims sit under the caller's, but `sub`, `iat`, and `exp` are
 * not the caller's either — they are set by the signer from `userId`, the
 * clock, and `ttl`. A configured `sub` in particular would become the subject
 * of every token minted without a `userId`, which is a service token that
 * quietly claims to be a user.
 *
 * Exported because a `jwt.claims` function cannot be inspected at construction,
 * so the same rule has to be applied to whatever it returns.
 */
export function requireOwnedClaimsAbsent(claims: Record<string, unknown>) {
  for (const owned of SERVER_OWNED_CLAIMS) {
    if (owned in claims) {
      throw new AuthConfigError(
        `jwt.claims cannot set "${owned}": it is always derived by the signer (${SERVER_OWNED_CLAIMS.join(", ")} are server-owned).`
      )
    }
  }
  return claims
}

/** Applies the default claims, checking the object form while it can. */
function requireClaims(claims: JwtClaims | undefined): JwtClaims {
  if (claims === undefined) return { role: "authenticated" }

  return typeof claims === "function"
    ? claims
    : requireOwnedClaimsAbsent(claims)
}

function requireOrigins(origins: string[] | undefined) {
  for (const origin of origins ?? []) {
    if (!URL.canParse(origin)) {
      throw new AuthConfigError(
        `trustedOrigins entries must be absolute origins such as https://app.example.com, not ${JSON.stringify(origin)}. A value with no scheme never equals an Origin header, so every state-changing request from it would be refused.`
      )
    }
    if (
      origin.startsWith("android:") &&
      !/^android:apk-key-hash:[A-Za-z0-9_-]{43}$/.test(origin)
    ) {
      throw new AuthConfigError(
        `trustedOrigins: an Android app is android:apk-key-hash: followed by the unpadded base64url SHA-256 of its signing certificate (43 characters), not ${JSON.stringify(origin)}.`
      )
    }
  }

  return origins ?? []
}

function requirePasskey(
  options: PasskeyOptions | undefined,
  baseURL: string | undefined,
  trustedOrigins: string[]
): PasskeyOptions {
  const relyingPartyId = options?.relyingPartyId
  if (relyingPartyId === undefined) return {}

  const url = `https://${relyingPartyId}`
  if (!URL.canParse(url) || new URL(url).hostname !== relyingPartyId) {
    throw new AuthConfigError(
      `passkey.relyingPartyId must be a lowercase domain such as example.com, with no scheme, port or path, not ${JSON.stringify(relyingPartyId)}.`
    )
  }
  if (
    baseURL &&
    ![baseURL, ...trustedOrigins].some((origin) => {
      const { protocol, hostname } = new URL(origin)
      return (
        !/^https?:$/.test(protocol) ||
        hostname === relyingPartyId ||
        hostname.endsWith(`.${relyingPartyId}`)
      )
    })
  ) {
    throw new AuthConfigError(
      `passkey.relyingPartyId ${JSON.stringify(relyingPartyId)} covers neither baseURL nor any trustedOrigins entry, so no passkey could be used. A web origin's host must be the RP ID or a subdomain of it.`
    )
  }

  return { relyingPartyId }
}

/**
 * Refuses a provider whose credentials are missing or empty.
 *
 * The documented way to configure one is `process.env.GITHUB_CLIENT_ID as
 * string`, and an unset variable makes that `undefined` without a word from
 * the type checker. Left alone it becomes `client_id=undefined` in the
 * authorize URL — a round-trip to the provider and an error page there,
 * nowhere near the `.env` line that caused it.
 */
function requireProviders(providers: ProvidersOptions) {
  for (const [name, credentials] of Object.entries(providers) as Array<
    [string, ProviderCredentials | undefined]
  >) {
    if (!credentials) continue
    if (name === "password") {
      throw new AuthConfigError(
        'providers.password is reserved. An identities row with provider "password" holds an account\'s password.'
      )
    }
    for (const field of ["clientId", "clientSecret"] as const) {
      const value = credentials[field]
      if (typeof value !== "string" || value.length === 0) {
        throw new AuthConfigError(
          `providers.${name}.${field} is missing or empty. Set it to the value from the provider's developer console; an unset environment variable is the usual cause.`
        )
      }
    }
  }
  return providers
}

/**
 * Merges rate-limit overrides over the defaults and validates the result.
 *
 * Two things a plain spread gets wrong. An explicit `undefined` — easy to
 * produce from `{ sends: process.env.X ? ... : undefined }` — would
 * overwrite the default with nothing, and the limiter would then read
 * `.capacity` off `undefined` on the first request. And the durations inside each bucket
 * would skip the validation every other duration option receives, so a typo
 * like `"10 minutes"` would be accepted here and explode at request time,
 * which is exactly what this function exists to prevent.
 */
function resolveRateLimit(
  overrides: RateLimitOptions | undefined
): AuthConfig["rateLimit"] {
  const { storage = "memory", customStorage, ...buckets } = overrides ?? {}
  if (storage !== "memory" && storage !== "database") {
    throw new AuthConfigError(
      `rateLimit.storage must be "memory" or "database".`
    )
  }
  if (customStorage && typeof customStorage.consume !== "function") {
    throw new AuthConfigError(
      "rateLimit.customStorage must have a consume function."
    )
  }
  const defined = Object.fromEntries(
    Object.entries(buckets).filter(([, value]) => value !== undefined)
  ) as Partial<typeof DEFAULT_RATE_LIMIT>
  const merged = { ...DEFAULT_RATE_LIMIT, ...defined }

  for (const [name, bucket] of Object.entries(merged)) {
    if (!Number.isInteger(bucket.capacity) || bucket.capacity < 1) {
      throw new AuthConfigError(
        `rateLimit.${name}.capacity must be a positive integer.`
      )
    }
    requireDuration(bucket.refill, `rateLimit.${name}.refill`)
    // A refill that takes no time keeps the bucket full, so the limit never
    // fires — silently. Below a millisecond rounds to the same thing once it
    // is added to a `Date`, so the bound is one millisecond, not zero.
    if (parseDuration(bucket.refill) < 1) {
      throw new AuthConfigError(
        `rateLimit.${name}.refill must be a positive duration. ${JSON.stringify(bucket.refill)} refills the bucket the moment a token is taken, so the limit would never fire.`
      )
    }
  }

  return { ...merged, storage, ...(customStorage ? { customStorage } : {}) }
}

/**
 * Applies defaults, reads the signing key from the environment, and validates.
 *
 * Synchronous and free of input/output, so constructing a server is cheap enough
 * to memoize per tenant. Everything that can be wrong with a configuration is
 * rejected here rather than on the first request, with the offending option
 * named in the message.
 *
 * @throws {AuthConfigError} On any invalid or incomplete configuration.
 */
export function resolveAuthConfig(options: AuthOptions): AuthConfig {
  const basePath = normalizeBasePath(options.basePath ?? "/api/auth")
  const providers = requireProviders(options.providers ?? {})
  const guest = options.guest ?? false

  const hasSignInMethod =
    Boolean(options.email) ||
    Boolean(options.sms) ||
    guest ||
    Object.keys(providers).length > 0
  if (!hasSignInMethod) {
    throw new AuthConfigError(
      "No sign-in method configured. Provide at least one of: email, sms, guest: true, or providers."
    )
  }

  const privateKey =
    options.jwt?.privateKey ?? readEnvironmentVariable("JWT_PRIVATE_KEY")
  if (!privateKey) {
    throw new AuthConfigError(
      "Missing signing key. Set jwt.privateKey or the JWT_PRIVATE_KEY environment variable."
    )
  }

  const secret = options.secret ?? readEnvironmentVariable("AUTH_SECRET")
  if (Object.keys(providers).length > 0) {
    if (!secret) throw new AuthConfigError(MISSING_SECRET)
    if (secret.length < 32) {
      throw new AuthConfigError(
        "AUTH_SECRET must be at least 32 characters. `npx @auth-ts/cli keygen` prints one."
      )
    }
  }

  const baseURL = options.baseURL?.replace(/\/+$/, "")
  if (baseURL && !URL.canParse(baseURL)) {
    throw new AuthConfigError(
      `baseURL must be an absolute URL such as https://app.example.com, not ${JSON.stringify(options.baseURL)}.`
    )
  }

  const trustedOrigins = requireOrigins(options.trustedOrigins)

  const additionalFields = options.user?.additionalFields ?? {}
  assertNoReservedFields(additionalFields, RESERVED_USER_FIELDS)

  const cookieName = options.cookie?.name ?? "auth-ts.refresh"

  const cleanup = options.cleanup ?? "auto"
  if (cleanup !== "auto" && cleanup !== "manual") {
    throw new AuthConfigError(`cleanup must be "auto" or "manual".`)
  }

  return {
    db: options.database,
    ...(options.generateId ? { generateId: options.generateId } : {}),
    ...(options.email ? { email: options.email } : {}),
    ...(options.sms ? { sms: options.sms } : {}),
    guest,
    password: resolvePassword(options.password, options.email),
    providers,
    ...(secret ? { secret } : {}),
    jwt: {
      privateKey,
      alg: options.jwt?.alg ?? "ES256",
      ttl: requireLifetime(options.jwt?.ttl ?? "1h", "jwt.ttl"),
      claims: requireClaims(options.jwt?.claims),
      ...(options.jwt?.audience ? { audience: options.jwt.audience } : {})
    },
    ...(options.jwks ? { jwks: requireJwks(options.jwks) } : {}),
    basePath,
    ...(baseURL ? { baseURL, issuer: `${baseURL}${basePath}` } : {}),
    trustedProxyHeaders: options.trustedProxyHeaders ?? false,
    session: {
      ttl: requireLifetime(options.session?.ttl ?? "10d", "session.ttl"),
      sliding: options.session?.sliding ?? true
    },
    cookie: {
      name: cookieName,
      path: options.cookie?.path ?? "/",
      ...(options.cookie?.hintDomain
        ? { hintDomain: options.cookie.hintDomain }
        : {}),
      stateName: "auth-ts.state"
    },
    user: { additionalFields },
    rateLimit: resolveRateLimit(options.rateLimit),
    verificationCode: resolveVerificationCode(options.verificationCode),
    hash: resolveHash(options.hash),
    passkey: requirePasskey(options.passkey, baseURL, trustedOrigins),
    multiUser: options.multiUser ?? false,
    ...(options.localization ? { localization: options.localization } : {}),
    ipAddressHeader: (
      options.ipAddressHeader ?? "cf-connecting-ip"
    ).toLowerCase(),
    trustedOrigins,
    ...(options.requestIdHeader
      ? { requestIdHeader: options.requestIdHeader.toLowerCase() }
      : {}),
    openapi: options.openapi ?? false,
    logLevel: options.logLevel ?? "warn",
    ...(options.logger ? { logger: options.logger } : {}),
    cleanup,
    ...(options.waitUntil ? { waitUntil: options.waitUntil } : {})
  }
}

/**
 * Checks that `jwks.json`, when given, is a key set and not the path to one.
 *
 * Served verbatim, so only the shape is checked: an object with a `keys` array.
 * The natural slip is passing the file's text, or its path, rather than the
 * parsed document, and a verifier would report that as "no key matched" a long
 * way from the mistake.
 */
function requireJwks(jwks: JwksOptions): JwksOptions {
  const { json } = jwks
  if (json === undefined) return jwks

  const isKeySet =
    typeof json === "object" &&
    json !== null &&
    Array.isArray((json as { keys?: unknown }).keys)
  if (!isKeySet) {
    throw new AuthConfigError(
      "jwks.json must be the parsed key set — an object with a keys array — not its text or path."
    )
  }

  const leaksPrivateKey = (json as { keys: unknown[] }).keys.some(
    (key) =>
      typeof key === "object" &&
      key !== null &&
      PRIVATE_JWK_MEMBERS.some((member) => member in key)
  )
  if (leaksPrivateKey) {
    throw new AuthConfigError(
      "jwks.json must hold public keys only. A key carrying d, p, q, dp, dq, qi, oth, or k is a private key, and /jwks would publish it."
    )
  }

  return jwks
}

const PRIVATE_JWK_MEMBERS = ["d", "p", "q", "dp", "dq", "qi", "oth", "k"]
