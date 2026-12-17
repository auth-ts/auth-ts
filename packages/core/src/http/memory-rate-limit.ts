/** One limit's buckets, held in memory. */
export interface MemoryRateLimit {
  consume(key: string): { allowed: boolean; retryAfter: number | null }
  clear(): void
}

/** A token bucket per key, in memory. */
export function createMemoryRateLimit(
  maxItemCount: number,
  maxTokenCount: number,
  refillInterval: number
): MemoryRateLimit {
  // Insertion order is oldest to newest
  const nodes = new Map<
    string,
    { tokenCount: number; lastRefilledAt: number }
  >()

  return {
    consume(key) {
      const now = Date.now()
      const node = nodes.get(key)
      if (!node) {
        if (nodes.size === maxItemCount) {
          const oldest = nodes.keys().next()
          if (!oldest.done) nodes.delete(oldest.value)
        }
        nodes.set(key, { tokenCount: maxTokenCount - 1, lastRefilledAt: now })

        return { allowed: true, retryAfter: null }
      }

      const tokenRefillCount = Math.floor(
        (now - node.lastRefilledAt) / refillInterval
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
    clear() {
      nodes.clear()
    }
  }
}
