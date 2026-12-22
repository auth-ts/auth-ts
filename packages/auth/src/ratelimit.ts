import type { AuthDatabase } from "./database"

export interface RateLimiter {
  // Missing for custom functions, which can't check a limit without counting.
  check?(key: string): boolean | Promise<boolean>
  consume(key: string): boolean | Promise<boolean>
  // Missing for custom functions too.
  reset?(key: string): void | Promise<void>
}

export type RateLimitConfig =
  | "memory"
  | "database"
  | false
  | ((key: string) => boolean | Promise<boolean>)

export const unlimited: RateLimiter = { check: () => true, consume: () => true }

interface BucketNode {
  newerNode: BucketNode | null
  olderNode: BucketNode | null
  key: string
  tokenCount: number
  lastRefilledAt: number
}

export class Limit {
  private nodes = new Map<string, BucketNode>()
  private newestNode: BucketNode | null = null
  private oldestNode: BucketNode | null = null
  private maxItemCount: number
  private maxTokenCount: number
  private refillIntervalMilliseconds: number

  constructor(maxItemCount: number, maxTokenCount: number, refillIntervalMilliseconds: number) {
    if (maxItemCount < 1) {
      throw new Error("maxItemCount must be greater than 0")
    }

    if (maxTokenCount < 1) {
      throw new Error("maxTokenCount must be greater than 0")
    }

    if (refillIntervalMilliseconds <= 0) {
      throw new Error("refillInterval must be positive")
    }

    this.maxItemCount = maxItemCount
    this.maxTokenCount = maxTokenCount
    this.refillIntervalMilliseconds = refillIntervalMilliseconds
  }

  check(key: string): boolean {
    const node = this.nodes.get(key)

    return (
      node === undefined ||
      node.tokenCount > 0 ||
      Date.now() - node.lastRefilledAt >= this.refillIntervalMilliseconds
    )
  }

  consume(key: string): boolean {
    const now = Date.now()

    const node = this.nodes.get(key)

    if (node === undefined) {
      const newNode: BucketNode = {
        newerNode: null,
        olderNode: null,
        key,
        tokenCount: this.maxTokenCount - 1,
        lastRefilledAt: now
      }

      if (this.nodes.size === this.maxItemCount && this.oldestNode !== null) {
        if (this.newestNode === this.oldestNode) {
          this.nodes.delete(this.oldestNode.key)
          this.newestNode = null
          this.oldestNode = null
        } else {
          this.nodes.delete(this.oldestNode.key)
          this.oldestNode.newerNode!.olderNode = null
          this.oldestNode = this.oldestNode.newerNode
        }
      }

      if (this.newestNode !== null) {
        this.newestNode.newerNode = newNode
        newNode.olderNode = this.newestNode
      }

      this.nodes.set(key, newNode)
      this.newestNode = newNode

      if (this.oldestNode === null) {
        this.oldestNode = newNode
      }

      return true
    }

    const tokenRefillCount = Math.floor(
      (now - node.lastRefilledAt) / this.refillIntervalMilliseconds
    )

    node.tokenCount += tokenRefillCount

    if (node.tokenCount > this.maxTokenCount) {
      node.tokenCount = this.maxTokenCount
    }

    node.lastRefilledAt += this.refillIntervalMilliseconds * tokenRefillCount

    if (node !== this.newestNode) {
      if (node === this.oldestNode) {
        node.newerNode!.olderNode = null
        this.oldestNode = node.newerNode
      } else {
        node.newerNode!.olderNode = node.olderNode
        node.olderNode!.newerNode = node.newerNode
      }

      node.newerNode = null
      this.newestNode!.newerNode = node
      node.olderNode = this.newestNode
      this.newestNode = node

      if (this.oldestNode === null) {
        this.oldestNode = node
      }
    }

    if (node.tokenCount < 1) {
      return false
    }

    // With a single token, the interval starts when it is used.
    if (this.maxTokenCount === 1) {
      node.lastRefilledAt = now
    }

    node.tokenCount--
    return true
  }

  reset(key: string): void {
    const node = this.nodes.get(key)

    if (node !== undefined) {
      node.tokenCount = this.maxTokenCount
    }
  }

  clear(): void {
    this.nodes = new Map()
    this.newestNode = null
    this.oldestNode = null
  }
}

export class DatabaseLimit {
  private database: AuthDatabase
  private name: string
  private maxTokenCount: number
  private refillIntervalMilliseconds: number

  constructor(
    database: AuthDatabase,
    name: string,
    maxTokenCount: number,
    refillIntervalMilliseconds: number
  ) {
    this.database = database
    this.name = name
    this.maxTokenCount = maxTokenCount
    this.refillIntervalMilliseconds = refillIntervalMilliseconds
  }

  async check(key: string): Promise<boolean> {
    const row = await this.database.queryOne(
      "SELECT key FROM rate_limit WHERE key = ? AND token_count < 1 AND last_refilled_at > ?",
      [`${this.name}:${key}`, Date.now() - this.refillIntervalMilliseconds]
    )

    return row === null
  }

  async consume(key: string): Promise<boolean> {
    const now = Date.now()
    const refillCount = `CAST((? - rate_limit.last_refilled_at) / ${this.refillIntervalMilliseconds} AS BIGINT)`
    const tokenCount = `rate_limit.token_count + ${refillCount}`

    // With a single token, the interval starts when it is used.
    const lastRefilledAt =
      this.maxTokenCount === 1
        ? "?"
        : `rate_limit.last_refilled_at + ${refillCount} * ${this.refillIntervalMilliseconds}`

    const row = await this.database.queryOne(
      `INSERT INTO rate_limit (key, token_count, last_refilled_at) VALUES (?, ?, ?)
ON CONFLICT (key) DO UPDATE SET
token_count = CASE WHEN ${tokenCount} > ${this.maxTokenCount} THEN ${this.maxTokenCount} ELSE ${tokenCount} END - 1,
last_refilled_at = ${lastRefilledAt}
WHERE ${tokenCount} >= 1
RETURNING token_count`,
      [`${this.name}:${key}`, this.maxTokenCount - 1, now, now, now, now, now]
    )

    return row !== null
  }

  async reset(key: string): Promise<void> {
    await this.database.execute("DELETE FROM rate_limit WHERE key = ?", [`${this.name}:${key}`])
  }
}

// Anyone on an IPv6 network can switch between its addresses, so the network is counted as one.
export function getClientIPAddressRateLimitKey(clientIPAddress: string): string {
  if (!clientIPAddress.includes(":")) {
    return clientIPAddress
  }

  let hostname: string

  try {
    // The URL parser shortens IPv6 addresses the same way every time.
    hostname = new URL(`http://[${clientIPAddress}]`).hostname
  } catch {
    return clientIPAddress
  }

  // An IPv4 address written as IPv6.
  if (hostname.startsWith("[::ffff:")) {
    return clientIPAddress
  }

  const [start = "", end = ""] = hostname.slice(1, -1).split("::")
  const groups = start.split(":").filter(Boolean)
  const endGroups = end.split(":").filter(Boolean)

  while (groups.length + endGroups.length < 8) {
    groups.push("0")
  }

  return `${[...groups, ...endGroups].slice(0, 4).join(":")}::/64`
}
