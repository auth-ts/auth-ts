import { afterEach, describe, expect, it, vi } from "vitest"
import { createTestInternals } from "../helpers/create-test-internals"

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("memory rate limits at the UTC date change", () => {
  it("drops full buckets in every map and keeps spent ones", async () => {
    vi.useFakeTimers({ now: new Date("2026-03-04T23:59:00.000Z") })
    const { internals } = await createTestInternals({
      rateLimit: {
        guesses: { capacity: 2, refill: "48h" },
        sends: { capacity: 1, refill: "30s" },
        requests: { capacity: 1, refill: "30s" }
      }
    })
    const limits = internals.rateLimits
    limits.consume("guesses", "victim")
    limits.consume("guesses", "victim")
    limits.consume("sends", "refilled-send")
    limits.consume("requests", "refilled-address")
    expect(limits.consume("guesses", "victim").allowed).toBe(false)

    vi.setSystemTime(new Date("2026-03-05T00:00:00.000Z"))
    const deleted = vi.spyOn(Map.prototype, "delete")

    expect(limits.consume("guesses", "victim").allowed).toBe(false)
    const keys = deleted.mock.calls.map(([key]) => key)
    expect(keys).toContain("refilled-send")
    expect(keys).toContain("refilled-address")
    expect(keys.filter((key) => key === "victim")).toHaveLength(1)
  })
})
