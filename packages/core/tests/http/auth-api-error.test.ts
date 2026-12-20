import { describe, expect, it } from "vitest"
import { AuthApiError } from "../../src/http/auth-api-error"
import { ERROR_STATUS } from "../../src/http/error-response"

describe("AuthApiError", () => {
  it("derives the status from the code", () => {
    expect(new AuthApiError("not_found").status).toBe(404)
    expect(new AuthApiError("rate_limited").status).toBe(
      ERROR_STATUS.rate_limited
    )
  })

  it("lets a caller override the status", () => {
    expect(new AuthApiError("not_found", { status: 410 }).status).toBe(410)
  })

  it("interpolates retryAfter into the message", () => {
    expect(
      new AuthApiError("rate_limited", { retryAfter: 7 }).message
    ).toContain("7")
  })
})
