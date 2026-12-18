import type { AuthConfig } from "../core/auth-config"
import { RATE_LIMIT_NAMES } from "../core/auth-config"
import type { RateLimitName } from "../core/auth-options"
import { parseDuration } from "../lib/parse-duration"

/** Address guesses get their own memory map. */
export type MemoryRateLimitName = RateLimitName | "addressGuesses"

/** Every limit's buckets, held in memory. */
export interface MemoryRateLimits {
  consume(
    name: MemoryRateLimitName,
    key: string
  ): { allowed: boolean; retryAfter: number | null }
  /** Drops buckets refilled to capacity. */
  prune(): void
}

const DAY = 86_400_000

/** One memory map per limit. */
export function createMemoryRateLimits(config: AuthConfig): MemoryRateLimits {
  const names: MemoryRateLimitName[] = [...RATE_LIMIT_NAMES, "addressGuesses"]
  const limits = Object.fromEntries(
    names.map((name) => {
      const bucket =
        config.rateLimit[name === "addressGuesses" ? "guesses" : name]

      return [
        name,
        createMemoryRateLimit(
          name === "requests" ? 10_000 : 1_000,
          bucket.capacity,
          parseDuration(bucket.refill)
        )
      ]
    })
  ) as Record<MemoryRateLimitName, ReturnType<typeof createMemoryRateLimit>>
  const prune = () => {
    for (const name of names) limits[name].prune()
  }
  let day = Math.floor(Date.now() / DAY)

  return {
    consume(name, key) {
      const today = Math.floor(Date.now() / DAY)
      if (config.cleanup === "auto" && today !== day) {
        day = today
        prune()
      }

      return limits[name].consume(key)
    },
    prune
  }
}

function createMemoryRateLimit(
  maxItemCount: number,
  maxTokenCount: number,
  refillInterval: number
) {
  // Insertion order is oldest to newest
  const nodes = new Map<
    string,
    { tokenCount: number; lastRefilledAt: number }
  >()
  const tokensAt = (
    node: { tokenCount: number; lastRefilledAt: number },
    now: number
  ) =>
    node.tokenCount +
    Math.floor(Math.max(0, now - node.lastRefilledAt) / refillInterval)

  return {
    consume(key: string) {
      const now = Date.now()
      const node = nodes.get(key)
      if (!node) {
        if (nodes.size >= maxItemCount) {
          let evicted = ""
          let mostTokens = Number.NEGATIVE_INFINITY
          for (const [oldKey, old] of nodes) {
            const tokens = tokensAt(old, now)
            if (tokens > mostTokens) {
              evicted = oldKey
              mostTokens = tokens
              if (tokens >= maxTokenCount) break
            }
          }
          nodes.delete(evicted)
        }
        nodes.set(key, { tokenCount: maxTokenCount - 1, lastRefilledAt: now })

        return { allowed: true, retryAfter: null }
      }

      // A clock moved back refills nothing
      const tokenRefillCount = Math.floor(
        Math.max(0, now - node.lastRefilledAt) / refillInterval
      )
      node.tokenCount = Math.min(
        node.tokenCount + tokenRefillCount,
        maxTokenCount
      )
      node.lastRefilledAt += refillInterval * tokenRefillCount

      nodes.delete(key)
      nodes.set(key, node)

      if (node.tokenCount < 1) {
        return {
          allowed: false,
          retryAfter: (node.lastRefilledAt + refillInterval - now) / 1000
        }
      }

      node.tokenCount--

      return { allowed: true, retryAfter: null }
    },
    prune() {
      const now = Date.now()
      for (const [key, node] of nodes) {
        if (tokensAt(node, now) >= maxTokenCount) nodes.delete(key)
      }
    }
  }
}
