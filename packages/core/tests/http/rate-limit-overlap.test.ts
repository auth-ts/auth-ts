import { afterEach, expect, it, vi } from "vitest"
import { checkRateLimit } from "../../src/http/check-rate-limit"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { createTestInternals } from "../helpers/create-test-internals"

afterEach(() => {
  vi.useRealTimers()
})

it.each([
  [2, [true, true]],
  [1, [3601, true]]
])(
  "counts a read that a newer request overtook (capacity %i)",
  async (capacity, expected) => {
    vi.useFakeTimers({ now: new Date("2026-01-01T12:00:00.000Z") })
    const database = createMemoryDatabase()
    let release = () => {}
    let held = false
    const delayed: MemoryDatabase = {
      ...database,
      select: async (input) => {
        if (input.table === "rateLimits" && !held) {
          held = true
          await new Promise<void>((resolve) => {
            release = resolve
          })
        }
        return database.select(input)
      }
    }
    const { internals } = await createTestInternals({
      database: delayed,
      rateLimit: { storage: "database", sends: { capacity, refill: "1h" } }
    })
    const consume = () =>
      checkRateLimit(internals, "sends", "send:ada@example.com").then(
        () => true,
        (error: { retryAfter?: number }) => error.retryAfter ?? false
      )

    const first = consume()
    await vi.advanceTimersByTimeAsync(5)
    const second = await consume()
    release()

    expect([await first, second]).toEqual(expected)
  }
)

it("refuses a request that loses every write race", async () => {
  const database = createMemoryDatabase()
  const contended: MemoryDatabase = {
    ...database,
    update: async (input) =>
      input.table === "rateLimits" ? [] : database.update(input)
  }
  const { internals } = await createTestInternals({
    database: contended,
    rateLimit: { storage: "database", sends: { capacity: 100, refill: "1h" } }
  })
  const warn = vi.spyOn(internals.log, "warn")

  await checkRateLimit(internals, "sends", "send:ada@example.com")
  await expect(
    checkRateLimit(internals, "sends", "send:ada@example.com")
  ).rejects.toMatchObject({ errorCode: "rate_limited" })
  expect(warn).toHaveBeenCalledWith("rate limit contended", { key: "send" })
})

it.each([10, 100])(
  "admits no more than a bucket of %i holds in a concurrent burst",
  async (capacity) => {
    vi.useFakeTimers({
      now: new Date("2026-01-01T12:00:00.000Z"),
      toFake: ["Date"]
    })
    const { internals } = await createTestInternals({
      rateLimit: { storage: "database", sends: { capacity, refill: "1h" } }
    })
    const results = await Promise.all(
      Array.from({ length: 128 }, () =>
        checkRateLimit(internals, "sends", "send:ada@example.com").then(
          () => true,
          () => false
        )
      )
    )

    expect(results.filter(Boolean).length).toBeLessThanOrEqual(capacity)
  }
)
