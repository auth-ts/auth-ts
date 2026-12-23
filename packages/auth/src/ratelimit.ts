import type { DatabaseAdapter } from "./database_adapter"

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

    node.tokenCount--
    return true
  }

  clear(): void {
    this.nodes = new Map()
    this.newestNode = null
    this.oldestNode = null
  }
}

// Counts requests until there were none for the whole window. Refused ones don't extend it.
export class MemoryLimit {
  private requests = new Map<string, { count: number; lastRequest: number }>()
  private maxItemCount: number
  private maxCount: number
  private windowMilliseconds: number

  constructor(maxItemCount: number, maxCount: number, windowMilliseconds: number) {
    this.maxItemCount = maxItemCount
    this.maxCount = maxCount
    this.windowMilliseconds = windowMilliseconds
  }

  check(key: string): boolean {
    const request = this.requests.get(key)
    return request === undefined || this.count(request, Date.now()) !== null
  }

  consume(key: string): boolean {
    const now = Date.now()
    const request = this.requests.get(key)
    const count = request === undefined ? 1 : this.count(request, now)
    const lastRequest = Math.max(request?.lastRequest ?? 0, now)
    const next = count === null ? request! : { count, lastRequest }

    // The oldest key comes first.
    this.requests.delete(key)

    if (this.requests.size >= this.maxItemCount) {
      this.requests.delete(this.requests.keys().next().value!)
    }

    this.requests.set(key, next)
    return count !== null
  }

  reset(key: string): void {
    this.requests.delete(key)
  }

  clear(): void {
    this.requests.clear()
  }

  // Null if there can't be another one.
  private count(
    { count, lastRequest }: { count: number; lastRequest: number },
    now: number
  ): number | null {
    if (lastRequest <= now - this.windowMilliseconds) {
      return 1
    }

    return count < this.maxCount ? count + 1 : null
  }
}

// Works like MemoryLimit, in one conditional write.
export class DatabaseLimit {
  private database: DatabaseAdapter
  private name: string
  private maxCount: number
  private windowMilliseconds: number

  constructor(
    database: DatabaseAdapter,
    name: string,
    maxCount: number,
    windowMilliseconds: number
  ) {
    this.database = database
    this.name = name
    this.maxCount = maxCount
    this.windowMilliseconds = windowMilliseconds
  }

  async check(key: string): Promise<boolean> {
    const now = Date.now()

    const refused = await this.database.count("rateLimit", {
      where: {
        key: `${this.name}:${key}`,
        lastRequest: { gt: now - this.windowMilliseconds },
        count: { gte: this.maxCount }
      }
    })

    return refused < 1
  }

  async consume(key: string): Promise<boolean> {
    const now = Date.now()

    const count = await this.database.insert("rateLimit", {
      values: { key: `${this.name}:${key}`, count: 1, lastRequest: now },
      onConflict: [
        {
          where: { lastRequest: { lte: now - this.windowMilliseconds } },
          set: { count: 1, lastRequest: now }
        },
        // Requests that arrive together can be saved in another order.
        {
          where: { count: { lt: this.maxCount } },
          set: { count: { increment: 1 }, lastRequest: { max: now } }
        }
      ]
    })

    return count > 0
  }

  async reset(key: string): Promise<void> {
    await this.database.delete("rateLimit", { where: { key: `${this.name}:${key}` } })
  }
}

// Gives back one request at a time like Limit, in one conditional write. `lastRequest` is when the
// last request would have been if they were one interval apart, so it can be in the future.
export class DatabaseRefillLimit {
  private database: DatabaseAdapter
  private name: string
  private maxCount: number
  private refillIntervalMilliseconds: number

  constructor(
    database: DatabaseAdapter,
    name: string,
    maxCount: number,
    refillIntervalMilliseconds: number
  ) {
    this.database = database
    this.name = name
    this.maxCount = maxCount
    this.refillIntervalMilliseconds = refillIntervalMilliseconds
  }

  async consume(key: string): Promise<boolean> {
    const now = Date.now()
    const interval = this.refillIntervalMilliseconds

    const count = await this.database.insert("rateLimit", {
      // DatabaseLimit can have a row for the same key, with a real time in it.
      values: { key: `${this.name}:refill:${key}`, count: 1, lastRequest: now },
      onConflict: [
        // Every request was given back.
        { where: { lastRequest: { lte: now - interval } }, set: { count: 1, lastRequest: now } },
        {
          where: { lastRequest: { lte: now + (this.maxCount - 2) * interval } },
          set: { count: { increment: 1 }, lastRequest: { increment: interval } }
        }
      ]
    })

    return count > 0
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
