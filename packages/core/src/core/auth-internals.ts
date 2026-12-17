import { AuthConfigError } from "../http/auth-config-error"
import type { MemoryRateLimit } from "../http/memory-rate-limit"
import { createMemoryRateLimit } from "../http/memory-rate-limit"
import type { SigningKeyMaterial } from "../jwt/import-signing-key"
import { importSigningKey } from "../jwt/import-signing-key"
import type { VerificationKeySet } from "../jwt/verify-token"
import { createVerificationKeySet } from "../jwt/verify-token"
import { deriveEncryptionKey } from "../lib/encrypt"
import { randomRequestId } from "../lib/generate-random"
import { getRequestOrigin } from "../lib/get-base-url"
import { getIpAddress } from "../lib/ip-address"
import type { LeveledLogger } from "../lib/logger"
import { createLogger } from "../lib/logger"
import { parseDuration } from "../lib/parse-duration"
import { shouldUseSecureCookies } from "../lib/serialize-cookie"
import type { AuthConfig } from "./auth-config"
import { MISSING_SECRET, RATE_LIMIT_NAMES } from "./auth-config"
import type {
  AdditionalFieldsSchema,
  AuthDatabase,
  AuthIdentity,
  AuthTable,
  AuthWhere
} from "./auth-database"
import type { RateLimitName } from "./auth-options"

/** Key material, imported once on first use. */
export interface KeyMaterial extends SigningKeyMaterial {
  /**
   * What local verification accepts: the signing key's public half, as the
   * one-key set the published `jwks.json` is — so what the server accepts and
   * what it tells remote verifiers to accept cannot drift apart.
   */
  verificationKeys: VerificationKeySet
}

/**
 * The five things every internal function needs, passed as one argument.
 *
 * A plain struct, not a framework concept: nothing is provided or consumed, and
 * there is no lifecycle. It exists because `issueSession(internals, …)` reads
 * better than four separate parameters threaded through every call, and because
 * having it in a leaf module lets the endpoints import the type without a cycle
 * back to `createAuth`.
 */
export interface AuthInternals {
  /** The resolved configuration — options after defaults and validation. */
  config: AuthConfig
  db: AuthDatabase
  log: LeveledLogger
  /** Memory storage, one limiter per limit. */
  rateLimits: Record<RateLimitName, MemoryRateLimit>
  /** Set while a request is served. */
  requestId?: string
  /** False only on plain-HTTP localhost. */
  secureCookies: boolean
  /**
   * Imports the key material, memoized.
   *
   * Lazy because importing a PKCS#8 key is asynchronous while construction is
   * not: `createAuth` stays a synchronous call that does no input/output,
   * and the key is imported on the first sign or verify.
   */
  keys(): Promise<KeyMaterial>
  /** Derives the provider-token key, memoized. */
  encryptionKey(): Promise<CryptoKey>
}

// Password columns MUST NOT leave core
function hidePasswordColumns<Row>(table: AuthTable, row: Row) {
  if (table !== "identities" || !row) return row
  const { passwordHash, passwordSalt, ...identity } = row as Row & AuthIdentity

  return identity as Row
}

// Driver errors can quote query parameters
async function guardPasswordWrite<Result>(
  input: { table: AuthTable; values: object; where?: object },
  write: () => Promise<Result>
) {
  try {
    return await write()
  } catch (error) {
    if (input.table !== "identities") throw error
    const { passwordHash, passwordSalt } = input.values as Partial<AuthIdentity>
    const where = input.where as
      | AuthWhere<"date", AdditionalFieldsSchema, "identities">
      | undefined
    const secrets = [passwordHash, passwordSalt, where?.passwordHash?.eq]
    if (!secrets.some(Boolean)) throw error

    // A cause chain can be cyclic
    const chain: unknown[] = []
    for (
      let link: unknown = error;
      link !== undefined && chain.length < 8;
      link = link instanceof Error ? link.cause : undefined
    ) {
      chain.push(link)
    }
    throw chain.reduceRight<Error | undefined>((cause, link) => {
      let message = link instanceof Error ? link.message : String(link)
      for (const secret of secrets) {
        if (secret) message = message.replaceAll(secret, "[redacted]")
      }
      const clean = new Error(message, { cause })
      if (link instanceof Error) clean.name = link.name

      return clean
    }, undefined)
  }
}

/** Builds the internals struct from the resolved configuration. */
export function createAuthInternals(config: AuthConfig): AuthInternals {
  const log = createLogger(config.logLevel, config.logger)
  let keyMaterial: Promise<KeyMaterial> | undefined

  const loadKeys = () => {
    keyMaterial ??= (async () => {
      const material = await importSigningKey(
        config.jwt.privateKey,
        config.jwt.alg
      )

      return {
        ...material,
        verificationKeys: createVerificationKeySet(material.publicJwk)
      }
    })()

    return keyMaterial
  }

  let encryptionKey: Promise<CryptoKey> | undefined

  return {
    config,
    db: {
      select: async (input) =>
        (await config.db.select(input)).map((row) =>
          hidePasswordColumns(input.table, row)
        ),
      insert: async (input) =>
        hidePasswordColumns(
          input.table,
          await guardPasswordWrite(input, () => config.db.insert(input))
        ),
      update: async (input) =>
        (await guardPasswordWrite(input, () => config.db.update(input))).map(
          (row) => hidePasswordColumns(input.table, row)
        ),
      delete: async (input) =>
        (await config.db.delete(input)).map((row) =>
          hidePasswordColumns(input.table, row)
        )
    },
    log,
    rateLimits: Object.fromEntries(
      RATE_LIMIT_NAMES.map((name) => [
        name,
        createMemoryRateLimit(
          name === "requests" ? 10_000 : 1_000,
          config.rateLimit[name].capacity,
          parseDuration(config.rateLimit[name].refill)
        )
      ])
    ) as Record<RateLimitName, MemoryRateLimit>,
    secureCookies: shouldUseSecureCookies(config.baseURL),
    keys: loadKeys,
    encryptionKey() {
      if (!config.secret) throw new AuthConfigError(MISSING_SECRET)
      encryptionKey ??= deriveEncryptionKey(config.secret)

      return encryptionKey
    }
  }
}

/** Binds one request's id, client IP, `Secure`. */
export function scopeToRequest(
  internals: AuthInternals,
  headers?: Headers,
  requestURL?: string
): AuthInternals & { requestId: string } {
  const { config } = internals
  const requestId =
    (config.requestIdHeader && headers?.get(config.requestIdHeader)) ||
    randomRequestId()
  const scoped = {
    ...internals,
    requestId,
    log: createLogger(config.logLevel, config.logger, {
      requestId,
      clientIpAddress:
        (headers && getIpAddress(headers, config.ipAddressHeader)) ?? ""
    })
  }
  if (config.baseURL) return scoped

  // In-process calls carry no URL
  const host = headers?.get("host")
  const url = requestURL ?? (host ? `http://${host}` : undefined)
  const secureCookies = shouldUseSecureCookies(
    url && getRequestOrigin(url, headers, config.trustedProxyHeaders)
  )

  return { ...scoped, secureCookies }
}
