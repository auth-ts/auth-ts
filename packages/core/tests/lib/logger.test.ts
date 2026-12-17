import { describe, expect, it, vi } from "vitest"
import { createLogger } from "../../src/lib/logger"

describe("createLogger", () => {
  it("emits nothing at silent", () => {
    const sink = vi.fn()
    const log = createLogger("silent", sink)
    log.error("boom")
    log.warn("hmm")
    log.info("fyi")
    log.debug("trace")
    expect(sink).not.toHaveBeenCalled()
  })

  it("filters by level, defaulting to warn", () => {
    const sink = vi.fn()
    const log = createLogger("warn", sink)
    log.error("boom")
    log.warn("hmm")
    log.info("fyi")
    log.debug("trace")
    expect(sink.mock.calls.map((call) => call[0])).toEqual(["error", "warn"])
  })

  it("passes message and structured data through to a custom sink", () => {
    const sink = vi.fn()
    createLogger("debug", sink).debug("resolved session", {
      path: "/api/auth/user"
    })
    expect(sink).toHaveBeenCalledWith("debug", "resolved session", {
      path: "/api/auth/user"
    })
  })

  it("emits every level at debug", () => {
    const sink = vi.fn()
    const log = createLogger("debug", sink)
    log.error("a")
    log.warn("b")
    log.info("c")
    log.debug("d")
    expect(sink).toHaveBeenCalledTimes(4)
  })

  it("puts its context on every line, under the line's own data", () => {
    const sink = vi.fn()
    const log = createLogger("info", sink, {
      requestId: "r1",
      clientIpAddress: ""
    })
    log.info("signupStarted", { signupSessionId: "s1" })
    log.warn("rate limit exceeded")

    expect(sink.mock.calls).toEqual([
      [
        "info",
        "signupStarted",
        { requestId: "r1", clientIpAddress: "", signupSessionId: "s1" }
      ],
      ["warn", "rate limit exceeded", { requestId: "r1", clientIpAddress: "" }]
    ])
  })

  it("writes one JSON object per line by default", () => {
    vi.useFakeTimers({ now: new Date("2026-12-16T00:00:00Z") })
    const written = (["error", "warn", "info", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {})
    )
    const log = createLogger("debug", undefined, {
      requestId: "r1",
      clientIpAddress: "203.0.113.7"
    })
    log.error("requestError", { action: "POST /token", error: "Error: a\nb" })
    log.warn("rate limit exceeded", { key: "request" })
    log.info("signupStarted", { signupSessionId: "s1" })
    log.debug("actionSuccessResult", { action: "POST /token" })

    const lines = written.map((spy) => spy.mock.calls)
    vi.restoreAllMocks()
    vi.useRealTimers()

    for (const calls of lines) {
      expect(calls).toHaveLength(1)
      expect(calls[0]).toHaveLength(1)
      expect(calls[0]?.[0]).not.toContain("\n")
    }
    expect(lines.map((calls) => JSON.parse(calls[0]?.[0]))).toEqual(
      [
        [
          "error",
          "requestError",
          { action: "POST /token", error: "Error: a\nb" }
        ],
        ["warn", "rate limit exceeded", { key: "request" }],
        ["info", "signupStarted", { signupSessionId: "s1" }],
        ["debug", "actionSuccessResult", { action: "POST /token" }]
      ].map(([level, message, data]) => ({
        level,
        timestamp: 1797379200,
        message,
        requestId: "r1",
        clientIpAddress: "203.0.113.7",
        ...(data as object)
      }))
    )
  })
})
