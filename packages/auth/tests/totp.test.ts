import { expect, test, vi } from "vitest"
import { createTOTPKeyURI, generateHOTP, generateTOTPKey, verifyTOTP } from "../src/totp"

const key = new TextEncoder().encode("12345678901234567890")

test.each([
  [59, "94287082"],
  [1111111109, "07081804"],
  [1111111111, "14050471"],
  [1234567890, "89005924"],
  [2000000000, "69279037"],
  [20000000000, "65353130"]
])("matches the RFC 6238 test vector at %i seconds", (seconds, totp) => {
  expect(generateHOTP(key, Math.floor(seconds / 30), 8)).toBe(totp)
  vi.useFakeTimers({ toFake: ["Date"], now: seconds * 1000 })
  expect(verifyTOTP(key, totp.slice(2))).toBe(Math.floor(seconds / 30))
})

test.each([
  [0, 100],
  [29, 100],
  [30, 100],
  [59, 100],
  [-1, null],
  [60, null]
])("a code %i seconds after its time step starts", (seconds, timeStep) => {
  vi.useFakeTimers({ toFake: ["Date"], now: (100 * 30 + seconds) * 1000 })
  expect(verifyTOTP(key, generateHOTP(key, 100, 6))).toBe(timeStep)
})

test.each(["", "12345", "1234567", "abcdef"])("refuses %j", (totp) => {
  expect(verifyTOTP(key, totp)).toBeNull()
})

test("keys have 20 random bytes", () => {
  expect(generateTOTPKey()).toHaveLength(20)
  expect(generateTOTPKey()).not.toEqual(generateTOTPKey())
})

test("the URI has everything authenticator apps read", () => {
  const uri = new URL(createTOTPKeyURI("Acme: Test & Co", "me+you@example.com", key))
  expect(uri.href).toMatch(/^otpauth:\/\/totp\//)
  expect(decodeURIComponent(uri.pathname)).toContain("Acme: Test & Co:me+you@example.com")
  expect(uri.href).not.toContain("+")

  expect(Object.fromEntries(uri.searchParams)).toEqual({
    secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
    issuer: "Acme: Test & Co",
    algorithm: "SHA1",
    digits: "6",
    period: "30"
  })
})
