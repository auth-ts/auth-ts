import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AuthInternals } from "../../src/core/auth-internals"
import type { AuthOptions } from "../../src/core/auth-options"
import { checkRateLimit } from "../../src/http/check-rate-limit"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { createTestInternals } from "../helpers/create-test-internals"
import { createTestServer } from "../helpers/create-test-server"
import { request } from "../helpers/request"
import { required } from "../helpers/required"
import { selectRow, selectRows } from "../helpers/rows"

const KEY = "send:ada@example.com"
const BUCKET = { capacity: 3, refill: "1m" } as const
const STORAGES = ["memory", "database"] as const

const limited = (rateLimit: AuthOptions["rateLimit"]) =>
  createTestInternals({ rateLimit: { sends: BUCKET, ...rateLimit } })

const consume = (internals: AuthInternals, key = KEY) =>
  checkRateLimit(internals, "sends", key).then(
    () => null,
    (error: { code: string; retryAfter: number }) => {
      expect(error.code).toBe("rateLimited")
      return error.retryAfter
    }
  )

describe.each(STORAGES)("checkRateLimit, %s storage", (storage) => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-01-01T12:00:00.000Z") })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("hands out capacity tokens, then refuses with the time to the next one", async () => {
    const { internals } = await limited({ storage })

    for (let attempt = 0; attempt < 3; attempt++) {
      expect(await consume(internals)).toBeNull()
    }
    vi.advanceTimersByTime(15_000)
    expect(await consume(internals)).toBe(45)
    vi.advanceTimersByTime(44_500)
    expect(await consume(internals)).toBe(1)
  })

  it("refills one token per interval and never past capacity", async () => {
    const { internals } = await limited({ storage })
    for (let attempt = 0; attempt < 3; attempt++) await consume(internals)

    vi.advanceTimersByTime(60_000)
    expect(await consume(internals)).toBeNull()
    expect(await consume(internals)).toBe(60)

    vi.advanceTimersByTime(60 * 60_000)
    for (let attempt = 0; attempt < 3; attempt++) {
      expect(await consume(internals)).toBeNull()
    }
    expect(await consume(internals)).toBe(60)
  })

  it("keeps part of an interval towards the next token", async () => {
    const { internals } = await limited({ storage })
    for (let attempt = 0; attempt < 3; attempt++) await consume(internals)

    vi.advanceTimersByTime(90_000)
    expect(await consume(internals)).toBeNull()
    expect(await consume(internals)).toBe(30)
  })

  it("counts each key apart", async () => {
    const { internals } = await limited({ storage })
    for (let attempt = 0; attempt < 3; attempt++) await consume(internals)

    expect(await consume(internals)).toBe(60)
    expect(await consume(internals, "send:grace@example.com")).toBeNull()
  })

  it("logs a refusal under the key's prefix only", async () => {
    const { internals, logCalls } = await limited({ storage })
    for (let attempt = 0; attempt < 4; attempt++) await consume(internals)

    expect(logCalls).toContainEqual({
      level: "warn",
      message: "rate limit exceeded",
      data: { key: "send" }
    })
  })
})

it("gives the same answers from memory and the database", async () => {
  vi.useFakeTimers()
  try {
    const steps: Array<[wait: number, key: string]> = [
      [0, KEY],
      [0, KEY],
      [1_500, "send:grace@example.com"],
      [0, KEY],
      [0, KEY],
      [14_000, KEY],
      [44_499, KEY],
      [1, KEY],
      [0, KEY],
      [0, "send:grace@example.com"],
      [59_999, KEY],
      [1, KEY],
      [150_000, KEY],
      [0, KEY],
      [0, KEY],
      [0, KEY],
      [3 * 60 * 60_000, KEY],
      [0, KEY],
      [0, KEY],
      [0, KEY]
    ]
    const answers = []
    for (const storage of STORAGES) {
      vi.setSystemTime(new Date("2026-01-01T00:00:00.250Z"))
      const { internals } = await limited({ storage })
      const answer = []
      for (const [wait, key] of steps) {
        vi.advanceTimersByTime(wait)
        answer.push(await consume(internals, key))
      }
      answers.push(answer)
    }

    expect(answers[0]).toEqual(answers[1])
    expect(answers[0]).toEqual([
      null,
      null,
      null,
      null,
      59,
      45,
      1,
      null,
      60,
      null,
      1,
      null,
      null,
      null,
      30,
      30,
      null,
      null,
      null,
      30
    ])
  } finally {
    vi.useRealTimers()
  }
})

describe("checkRateLimit, memory storage", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("is the default, and never touches the database", async () => {
    const { internals, db } = await createTestInternals({
      rateLimit: { sends: BUCKET }
    })
    const calls = (["select", "insert", "update", "delete"] as const).map(
      (method) => vi.spyOn(db, method)
    )

    for (let attempt = 0; attempt < 3; attempt++) await consume(internals)
    expect(await consume(internals)).toBe(60)

    expect(internals.config.rateLimit.storage).toBe("memory")
    for (const call of calls) expect(call).not.toHaveBeenCalled()
  })

  it("needs no rateLimits table, for requests or for cleanup", async () => {
    const database = createMemoryDatabase()
    const refuse = (input: { table: string }) => {
      if (input.table === "rateLimits") throw new Error("no such table")
    }
    const { auth, sentCodes } = await createTestServer({
      database: {
        ...database,
        select: async (input) => {
          refuse(input)
          return database.select(input)
        },
        insert: async (input) => {
          refuse(input)
          return database.insert(input)
        },
        update: async (input) => {
          refuse(input)
          return database.update(input)
        },
        delete: async (input) => {
          refuse(input)
          return database.delete(input)
        }
      }
    })
    const headers = { "cf-connecting-ip": "203.0.113.7" }

    await auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" },
        headers
      })
    )
    const signedIn = await auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: { code: required(sentCodes.at(-1), "code").code },
        headers
      })
    )

    expect(signedIn.status).toBe(200)
    await expect(auth.cleanup()).resolves.toBeUndefined()
  })

  it("keeps buckets per server, never shared between two", async () => {
    const [first, second] = await Promise.all([
      limited({ storage: "memory" }),
      limited({ storage: "memory" })
    ])
    for (let attempt = 0; attempt < 3; attempt++) await consume(first.internals)

    expect(await consume(first.internals)).toBe(60)
    expect(await consume(second.internals)).toBeNull()
  })

  it("keeps an emptied bucket however many other keys are touched", async () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T12:00:00.000Z") })
    const { internals } = await createTestInternals({
      rateLimit: { sends: { capacity: 2, refill: "1h" } }
    })
    const other = (index: number) => `send:${index}@example.com`

    await consume(internals)
    await consume(internals)
    expect(await consume(internals)).toBe(3600)
    for (let index = 0; index < 2000; index++) {
      expect(await consume(internals, other(index))).toBeNull()
    }

    expect(await consume(internals)).toBe(3600)
  })

  it("lets a new address in after one client touched 1,000", async () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T12:00:00.000Z") })
    const { internals } = await createTestInternals()
    const other = (index: number) => `send:${index}@example.com`

    for (let index = 0; index < 1000; index++) {
      expect(await consume(internals, other(index))).toBeNull()
    }

    expect(await consume(internals)).toBeNull()
  })

  it("drops the bucket with the most tokens, oldest first among equals", async () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T12:00:00.000Z") })
    const { internals } = await createTestInternals({
      rateLimit: { sends: { capacity: 3, refill: "1h" } }
    })
    const other = (index: number) => `send:${index}@example.com`

    for (let attempt = 0; attempt < 3; attempt++) {
      await consume(internals, other(0))
    }
    for (let index = 1; index < 1000; index++) {
      await consume(internals, other(index))
    }

    expect(await consume(internals, other(1000))).toBeNull()
    expect(await consume(internals, other(0))).toBe(3600)
    expect(await consume(internals, other(999))).toBeNull()
    expect(await consume(internals, other(999))).toBeNull()
    expect(await consume(internals, other(999))).toBe(3600)
    expect(await consume(internals, other(1))).toBeNull()
    expect(await consume(internals, other(1))).toBeNull()
    expect(await consume(internals, other(1))).toBeNull()
  })

  it("drops the oldest bucket when every bucket is empty", async () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T12:00:00.000Z") })
    const { internals } = await createTestInternals({
      rateLimit: { sends: { capacity: 1, refill: "1h" } }
    })
    const other = (index: number) => `send:${index}@example.com`

    for (let index = 0; index < 1000; index++) {
      await consume(internals, other(index))
    }
    expect(await consume(internals, other(0))).toBe(3600)

    expect(await consume(internals, other(1000))).toBeNull()
    expect(await consume(internals, other(1))).toBeNull()
    expect(await consume(internals, other(0))).toBe(3600)
    expect(await consume(internals, other(2))).toBeNull()
  })

  it("still evicts after the clock moves back", async () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T12:00:00.000Z") })
    const { internals } = await createTestInternals({
      rateLimit: { sends: { capacity: 1, refill: "1h" } }
    })
    const other = (index: number) => `send:${index}@example.com`
    for (let index = 0; index < 1000; index++) {
      await consume(internals, other(index))
    }

    vi.setSystemTime(Date.now() - 1000)

    expect(await consume(internals, other(1000))).toBeNull()
    expect(await consume(internals, other(0))).toBeNull()
    expect(await consume(internals, other(2))).toBe(3601)
  })

  it("holds code guesses per user and per address in separate 1,000-key maps", async () => {
    const { internals } = await createTestInternals({
      rateLimit: { guesses: { capacity: 1, refill: "1h" } }
    })
    const guess = (name: "guesses" | "addressGuesses", key: string) =>
      checkRateLimit(internals, name, key).then(
        () => true,
        () => false
      )

    expect(await guess("guesses", "guess:user_1")).toBe(true)
    for (let index = 0; index < 1000; index++) {
      expect(await guess("addressGuesses", `guess:${index}@example.com`)).toBe(
        true
      )
    }
    expect(await guess("addressGuesses", "guess:1000@example.com")).toBe(true)
    expect(await guess("guesses", "guess:user_2")).toBe(true)
    expect(await guess("guesses", "guess:user_1")).toBe(false)
  })

  it("counts one key apart in the two guess maps", async () => {
    const { internals } = await createTestInternals({
      rateLimit: { guesses: { capacity: 1, refill: "1h" } }
    })
    const guess = (name: "guesses" | "addressGuesses") =>
      checkRateLimit(internals, name, "guess:same").then(
        () => true,
        () => false
      )

    expect(await guess("guesses")).toBe(true)
    expect(await guess("guesses")).toBe(false)
    expect(await guess("addressGuesses")).toBe(true)
    expect(await guess("addressGuesses")).toBe(false)
  })

  it("keeps both kinds of guess in one database bucket per key", async () => {
    const { internals, db } = await createTestInternals({
      rateLimit: { storage: "database", guesses: { capacity: 2, refill: "1h" } }
    })
    const guess = (name: "guesses" | "addressGuesses") =>
      checkRateLimit(internals, name, "guess:same").then(
        () => true,
        () => false
      )

    expect(await guess("guesses")).toBe(true)
    expect(await guess("addressGuesses")).toBe(true)
    expect(await guess("guesses")).toBe(false)
    expect((await selectRows(db, "rateLimits")).map(({ key }) => key)).toEqual([
      "guess:same"
    ])
  })

  it("holds 10,000 keys for the per-request limit", async () => {
    const { internals } = await createTestInternals({
      rateLimit: { requests: { capacity: 1, refill: "1h" } }
    })
    const from = (index: number) =>
      checkRateLimit(internals, "requests", `request:${index}`).then(
        () => true,
        () => false
      )

    for (let index = 0; index < 10_000; index++) {
      expect(await from(index)).toBe(true)
    }
    expect(await from(10_000)).toBe(true)
    expect(await from(1)).toBe(false)
    expect(await from(0)).toBe(true)
  })
})

describe("checkRateLimit, database storage", () => {
  const database = () => limited({ storage: "database" })

  it("keeps one row per bucket, however many requests", async () => {
    const { internals, db } = await database()

    for (let attempt = 0; attempt < 4; attempt++) await consume(internals)

    const rows = await selectRows(db, "rateLimits")
    expect(rows).toHaveLength(1)
    expect(required(rows[0], "bucket")).toMatchObject({
      key: KEY,
      tokenCount: 0
    })
  })

  it("writes nothing when it refuses", async () => {
    const { internals, db } = await database()
    for (let attempt = 0; attempt < 3; attempt++) await consume(internals)
    const updates = vi.spyOn(db, "update")
    const inserts = vi.spyOn(db, "insert")

    expect(await consume(internals)).toBe(60)

    expect(updates).not.toHaveBeenCalled()
    expect(inserts).not.toHaveBeenCalled()
  })

  it("never hands out more than capacity under concurrency", async () => {
    const { internals, db } = await database()
    const originalUpdate = db.update.bind(db)
    db.update = async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 2))
      return originalUpdate(input)
    }
    await consume(internals)

    const results = await Promise.all(
      Array.from({ length: 10 }, () => consume(internals))
    )

    const admitted = results.filter((result) => result === null)
    expect(admitted.length).toBeGreaterThanOrEqual(1)
    expect(admitted.length).toBeLessThanOrEqual(2)
    expect(
      required(
        await selectRow(db, "rateLimits", { key: { eq: KEY } }),
        "bucket"
      ).tokenCount
    ).toBe(2 - admitted.length)
  })

  it("settles two first requests on a fresh key through the unique key", async () => {
    const { internals, db } = await database()
    const originalInsert = db.insert.bind(db)
    db.insert = async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 2))
      return originalInsert(input)
    }

    const results = await Promise.all(
      Array.from({ length: 5 }, () => consume(internals))
    )

    expect(
      results.filter((result) => result === null).length
    ).toBeGreaterThanOrEqual(1)
    expect(await selectRows(db, "rateLimits")).toHaveLength(1)
  })

  it("sweeps full buckets on a fresh key only, so a flood cannot amplify it", async () => {
    vi.useFakeTimers()
    try {
      const { internals, db } = await database()
      const deletes = vi.spyOn(db, "delete")

      for (let attempt = 0; attempt < 3; attempt++) await consume(internals)
      expect(
        deletes.mock.calls.filter(([input]) => input.table === "rateLimits")
      ).toHaveLength(1)

      vi.advanceTimersByTime(3 * 60 * 60_000)
      await consume(internals, "send:grace@example.com")

      const keys = (await selectRows(db, "rateLimits")).map((row) => row.key)
      expect(keys).toEqual(["send:grace@example.com"])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("checkRateLimit, custom storage", () => {
  it("asks the store with the key and the rule in seconds", async () => {
    const consumed = vi.fn(async () => ({ allowed: true, retryAfter: null }))
    const { internals, db } = await limited({
      storage: "database",
      customStorage: { consume: consumed }
    })
    const calls = (["select", "insert", "update", "delete"] as const).map(
      (method) => vi.spyOn(db, method)
    )

    for (let attempt = 0; attempt < 10; attempt++) {
      expect(await consume(internals)).toBeNull()
    }

    expect(consumed).toHaveBeenCalledTimes(10)
    expect(consumed).toHaveBeenCalledWith(KEY, { capacity: 3, refill: 60 })
    for (const call of calls) expect(call).not.toHaveBeenCalled()
  })

  it.each([
    [12.2, 13],
    [0, 1],
    [null, 1]
  ])(
    "refuses with retryAfter %s as %s seconds",
    async (retryAfter, expected) => {
      const { internals } = await limited({
        customStorage: { consume: async () => ({ allowed: false, retryAfter }) }
      })

      expect(await consume(internals)).toBe(expected)
    }
  )

  it("is asked for every bucket a request spends", async () => {
    const keys: string[] = []
    const { auth, db } = await createTestServer({
      rateLimit: {
        customStorage: {
          consume: async (key) => {
            keys.push(key)
            return { allowed: !key.startsWith("send:"), retryAfter: 90 }
          }
        }
      }
    })

    const response = await auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" },
        headers: { "cf-connecting-ip": "203.0.113.7" }
      })
    )

    expect(keys).toEqual(["request:203.0.113.7", "send:ada@example.com"])
    expect(response.status).toBe(429)
    expect(response.headers.get("retry-after")).toBe("90")
    expect(await response.json()).toMatchObject({
      code: "rateLimited",
      retryAfter: 90
    })
    expect(db.rows("rateLimits")).toHaveLength(0)
  })
})
