import { describe, expect, it } from "vitest"
import { validateRedirect } from "../../src/lib/validate-redirect"
import {
  REDIRECT_INPUTS,
  TRUSTED_REDIRECT_ORIGIN
} from "../helpers/redirect-inputs"

describe("validateRedirect", () => {
  it("keeps same-origin relative paths", () => {
    expect(validateRedirect("/dashboard")).toBe("/dashboard")
    expect(validateRedirect("/a/b?c=d#e")).toBe("/a/b?c=d#e")
  })

  it("falls back to / when absent", () => {
    expect(validateRedirect(null)).toBe("/")
    expect(validateRedirect(undefined)).toBe("/")
    expect(validateRedirect("")).toBe("/")
  })

  it("rejects absolute urls", () => {
    expect(validateRedirect("https://evil.example/steal")).toBe("/")
    expect(validateRedirect("javascript:alert(1)")).toBe("/")
    expect(validateRedirect("HTTPS://evil.example")).toBe("/")
  })

  it("rejects protocol-relative urls, which browsers treat as absolute", () => {
    expect(validateRedirect("//evil.example/steal")).toBe("/")
  })

  it("rejects control characters the URL parser would strip, which smuggle a host", () => {
    // The URL parser strips tab, CR, LF.
    for (const smuggled of [
      "/\t/evil.com",
      "/\n/evil.com",
      "/\r/evil.com",
      "/\u0000/evil.com",
      "/\u007f/evil.com"
    ]) {
      expect(validateRedirect(smuggled)).toBe("/")
    }
  })

  it("rejects backslash tricks", () => {
    expect(validateRedirect("/\\evil.example")).toBe("/")
  })

  it.each(REDIRECT_INPUTS)(
    "returns a path or URL that stays on the origin for %j",
    (input, validated) => {
      const origins = new Set([TRUSTED_REDIRECT_ORIGIN])
      const result = validateRedirect(input, origins)

      expect(result).toBe(validated)
      expect(validateRedirect(result, origins)).toBe(result)
      expect(
        new URL(result, "https://auth.example.com/api/auth/callback/github")
          .origin
      ).toBe(
        result.startsWith("/")
          ? "https://auth.example.com"
          : TRUSTED_REDIRECT_ORIGIN
      )
    }
  )

  it("accepts no absolute URL without trusted origins", () => {
    expect(validateRedirect("https://app.example.com/dashboard")).toBe("/")
  })
})
