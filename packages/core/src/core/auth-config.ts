import { AuthConfigError } from "../http/auth-config-error"
import type { LocalizationOptions } from "../http/get-error-message"
import { assertNoReservedFields } from "../http/validate-additional-fields"
import { requireKeyFitsAlgorithm } from "../jwt/import-signing-key"
import type { HashParameters } from "../lib/hash"
import { hasBuiltinArgon2id } from "../lib/hash"
import type { Logger, LogLevel } from "../lib/logger"
import type { Duration } from "../lib/parse-duration"
import { parseDuration } from "../lib/parse-duration"
import { joinBasePath, normalizeBasePath } from "../shared/base-path"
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

/** {@link AuthOptions} after defaults, environment lookups and validation. Exposed as `auth.config`. */
export interface AuthConfig {
  db: AuthDatabase
  generateId?: (table: AuthTable) => string | Promise<string>
  email?: EmailOptions
  sms?: SmsOptions
  guest: boolean
  password: PasswordOptions & { enabled: boolean }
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
    /** Set only for cross-subdomain deployments. */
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

// `POST /user` is flat, so these collide.
const RESERVED_USER_FIELDS = [
  "id",
  "emailAddress",
  "phoneNumber",
  "type",
  "primaryUserId",
  "name",
  "image",
  "headers",
  "token",
  "requestURL"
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
  const { verifyPasswordStrength } = typeof options === "object" ? options : {}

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
    if (options.memory !== undefined) {
      throw new AuthConfigError(
        "hash.memory belongs to argon2id. With scrypt, set hash.cost."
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
      "hash.cost belongs to scrypt. With argon2id, set hash.memory."
    )
  }
  const memory = options.memory ?? 16384
  if (!Number.isInteger(memory) || memory < 16384 || memory > 1048576) {
    throw new AuthConfigError(
      "hash.memory must be an integer from 16384 to 1048576, in KiB."
    )
  }
  if (!argon2id && !hasBuiltinArgon2id()) {
    throw new AuthConfigError(
      "This runtime has no built-in Argon2id. Set hash.argon2id to a function that computes it."
    )
  }

  return { algorithm, memory, ...supplied }
}

/** What a missing `AUTH_SECRET` is told. */
export const MISSING_SECRET =
  "Missing AUTH_SECRET. Provider tokens are stored encrypted with it. Set secret or the AUTH_SECRET environment variable; `npx @auth-ts/cli keygen` prints one."

function readEnvironmentVariable(name: string) {
  if (typeof process === "undefined") return undefined
  return process.env?.[name]
}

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

function requireLifetime(value: Duration, optionName: string) {
  requireDuration(value, optionName)

  if (parseDuration(value) < 1000) {
    throw new AuthConfigError(
      `${optionName}: must be at least one second. ${JSON.stringify(value)} rounds down to zero whole seconds, so everything it governs would expire the moment it was issued.`
    )
  }

  return value
}

const SERVER_OWNED_CLAIMS = ["sub", "iat", "exp"] as const

/** Refuses `sub`, `iat` and `exp` in claims. */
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

function requireProviders(providers: ProvidersOptions): ProvidersOptions {
  const configured = (
    Object.entries(providers) as Array<[string, ProviderCredentials | null]>
  ).filter((entry): entry is [string, ProviderCredentials] => !!entry[1])
  for (const [name, credentials] of configured) {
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
  return Object.fromEntries(configured)
}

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
    // Sub-millisecond rounds to zero on a Date.
    if (parseDuration(bucket.refill) < 1) {
      throw new AuthConfigError(
        `rateLimit.${name}.refill must be a positive duration. ${JSON.stringify(bucket.refill)} refills the bucket the moment a token is taken, so the limit would never fire.`
      )
    }
  }

  return { ...merged, storage, ...(customStorage ? { customStorage } : {}) }
}

/** Applies defaults and validates; throws on misconfiguration. */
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

  const privateKey = (
    options.jwt?.privateKey ?? readEnvironmentVariable("JWT_PRIVATE_KEY")
  )
    ?.replaceAll("\\n", "\n")
    .trim()
  if (!privateKey) {
    throw new AuthConfigError(
      "Missing signing key. Set jwt.privateKey or the JWT_PRIVATE_KEY environment variable."
    )
  }
  const alg = options.jwt?.alg ?? "ES256"
  requireKeyFitsAlgorithm(
    privateKey,
    alg,
    options.jwt?.privateKey ? "jwt.privateKey" : "JWT_PRIVATE_KEY"
  )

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
      alg,
      ttl: requireLifetime(options.jwt?.ttl ?? "1h", "jwt.ttl"),
      claims: requireClaims(options.jwt?.claims),
      ...(options.jwt?.audience ? { audience: options.jwt.audience } : {})
    },
    ...(options.jwks ? { jwks: requireJwks(options.jwks) } : {}),
    basePath,
    ...(baseURL
      ? { baseURL, issuer: `${baseURL}${joinBasePath(basePath, "")}` }
      : {}),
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
