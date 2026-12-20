import { RATE_LIMIT_NAMES } from "../core/auth-config"
import type { AuthInternals } from "../core/auth-internals"
import type { RateLimitBucket } from "../core/auth-options"
import { insertRow } from "../lib/insert-row"
import { parseDuration } from "../lib/parse-duration"
import { selectOne } from "../lib/select-one"
import { sweepExpired } from "../lib/sweep-expired"
import { AuthApiError } from "./auth-api-error"
import type { MemoryRateLimitName } from "./memory-rate-limit"

const TRIES = 10

/** Matches rows old enough to be full. */
export function fullBuckets({ config }: AuthInternals) {
  const fullAfter = Math.max(
    ...RATE_LIMIT_NAMES.map(
      (name) =>
        config.rateLimit[name].capacity *
        parseDuration(config.rateLimit[name].refill)
    )
  )

  return { updatedAt: { lt: new Date(Date.now() - fullAfter) } }
}

async function consumeRow(
  internals: AuthInternals,
  key: string,
  bucket: RateLimitBucket
) {
  const refillInterval = parseDuration(bucket.refill)

  for (let attempt = 0; attempt < TRIES; attempt++) {
    const now = new Date()
    const node = await selectOne(internals, "rateLimits", { key: { eq: key } })

    if (!node) {
      try {
        await insertRow(internals, "rateLimits", {
          key,
          tokenCount: bucket.capacity - 1,
          lastRefilledAt: now
        })
      } catch (error) {
        if (await selectOne(internals, "rateLimits", { key: { eq: key } })) {
          continue
        }
        throw error
      }
      await sweepExpired(internals, "rateLimits", fullBuckets(internals))

      return { allowed: true, retryAfter: null }
    }

    // A newer request may have stamped it
    const tokenRefillCount = Math.floor(
      Math.max(0, now.getTime() - node.lastRefilledAt.getTime()) /
        refillInterval
    )
    const tokenCount = Math.min(
      node.tokenCount + tokenRefillCount,
      bucket.capacity
    )
    const lastRefilledAt = new Date(
      node.lastRefilledAt.getTime() + refillInterval * tokenRefillCount
    )

    if (tokenCount < 1) {
      return {
        allowed: false,
        retryAfter:
          (lastRefilledAt.getTime() + refillInterval - now.getTime()) / 1000
      }
    }

    // Only writes if the row is unchanged
    const [written] = await internals.db.update({
      table: "rateLimits",
      where: {
        id: { eq: node.id },
        tokenCount: { eq: node.tokenCount },
        lastRefilledAt: { eq: node.lastRefilledAt }
      },
      values: { tokenCount: tokenCount - 1, lastRefilledAt, updatedAt: now }
    })
    if (written) return { allowed: true, retryAfter: null }
    // Random backoff spreads out racing requests
    await new Promise((resolve) =>
      setTimeout(resolve, Math.random() * Math.min(2 ** attempt, 32))
    )
  }

  internals.log.warn("rate limit contended", { key: key.split(":")[0] })
  throw new AuthApiError("rate_limited", { retryAfter: 1 })
}

/** Takes one token, or throws `rate_limited`. */
export async function checkRateLimit(
  internals: AuthInternals,
  name: MemoryRateLimitName,
  key: string
) {
  const { customStorage, storage } = internals.config.rateLimit
  const bucket =
    internals.config.rateLimit[name === "addressGuesses" ? "guesses" : name]
  const { allowed, retryAfter } = customStorage
    ? await customStorage.consume(key, {
        capacity: bucket.capacity,
        refill: parseDuration(bucket.refill) / 1000
      })
    : storage === "database"
      ? await consumeRow(internals, key, bucket)
      : internals.rateLimits.consume(name, key)
  if (allowed) return

  internals.log[name === "requests" ? "debug" : "warn"]("rate limit exceeded", {
    key: key.split(":")[0]
  })
  throw new AuthApiError("rate_limited", {
    retryAfter: Math.max(1, Math.ceil(retryAfter ?? 1))
  })
}
