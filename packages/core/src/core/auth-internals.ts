import { AuthConfigError } from "../http/auth-config-error"
import type { MemoryRateLimits } from "../http/memory-rate-limit"
import { createMemoryRateLimits } from "../http/memory-rate-limit"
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
import { readCookie } from "../lib/parse-cookies"
import { shouldUseSecureCookies } from "../lib/serialize-cookie"
import type { AuthConfig } from "./auth-config"
import { MISSING_SECRET } from "./auth-config"
import type {
  AdditionalFieldsSchema,
  AuthDatabase,
  AuthIdentity,
  AuthTable,
  AuthWhere,
  AuthWrite
} from "./auth-database"

/** Key material, imported once on first use. */
export interface KeyMaterial extends SigningKeyMaterial {
  /** The same one-key set `jwks.json` publishes. */
  verificationKeys: VerificationKeySet
}

/** Shared state every internal function takes. */
export interface AuthInternals {
  config: AuthConfig
  db: AuthDatabase
  log: LeveledLogger
  rateLimits: MemoryRateLimits
  /** Set while a request is served. */
  requestId?: string
  /** False only on plain-HTTP localhost. */
  secureCookies: boolean
  /** Lazy: key import is async, construction isn't. */
  keys(): Promise<KeyMaterial>
  encryptionKey(): Promise<CryptoKey>
}

// Password columns MUST NOT leave core
function hidePasswordColumns<Row>(table: AuthTable, row: Row) {
  if (table !== "identities" || !row) return row
  const { passwordHash, passwordSalt, ...identity } = row as Row & AuthIdentity

  return identity as Row
}

type WriteInput = { table: AuthTable; values?: object; where?: object }

const inputOf = (write: AuthWrite): WriteInput =>
  "insert" in write
    ? write.insert
    : "update" in write
      ? write.update
      : write.delete

// Driver errors can quote query parameters
async function guardPasswordWrite<Result>(
  inputs: WriteInput[],
  write: () => Promise<Result>
) {
  try {
    return await write()
  } catch (error) {
    const secrets = inputs
      .filter((input) => input.table === "identities")
      .flatMap((input) => {
        const { passwordHash, passwordSalt } = (input.values ??
          {}) as Partial<AuthIdentity>
        const where = input.where as
          | AuthWhere<"date", AdditionalFieldsSchema, "identities">
          | undefined
        return [passwordHash, passwordSalt, where?.passwordHash?.eq]
      })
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

/** Builds the internals from resolved configuration. */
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
  const { transaction } = config.db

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
          await guardPasswordWrite([input], () => config.db.insert(input))
        ),
      update: async (input) =>
        (await guardPasswordWrite([input], () => config.db.update(input))).map(
          (row) => hidePasswordColumns(input.table, row)
        ),
      delete: async (input) =>
        (await config.db.delete(input)).map((row) =>
          hidePasswordColumns(input.table, row)
        ),
      ...(transaction && {
        transaction: async (writes) => {
          const inputs = writes.map(inputOf)
          const results = await guardPasswordWrite(inputs, () =>
            transaction.call(config.db, writes)
          )

          return inputs.map(({ table }, index) => {
            const result = results[index]
            return Array.isArray(result)
              ? result.map((row) => hidePasswordColumns(table, row))
              : hidePasswordColumns(table, result)
          })
        }
      })
    },
    log,
    rateLimits: createMemoryRateLimits(config),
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
  const platformId =
    config.requestIdHeader && headers?.get(config.requestIdHeader)
  const requestId =
    platformId && /^[\w.:-]{1,128}$/.test(platformId)
      ? platformId
      : randomRequestId()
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
  const browserOrigin = headers?.get("origin")
  // A proxy forwards the page's https Origin
  const secureCookies =
    shouldUseSecureCookies(
      url && getRequestOrigin(url, headers, config.trustedProxyHeaders)
    ) ||
    (browserOrigin != null && shouldUseSecureCookies(browserOrigin)) ||
    // Callbacks lack Origin; the state cookie decides
    (headers && readCookie(headers, `__Host-${config.cookie.stateName}`)) !==
      undefined

  return { ...scoped, secureCookies }
}
