import { describe, expect, it } from "vitest"
import { getIpAddress, isIpAddress } from "../../src/lib/ip-address"

describe("isIpAddress", () => {
  it("refuses an address wrapped in brackets or carrying a port", () => {
    for (const wrapped of [
      "[2001:db8::1]",
      "[2001:db8::1]:443",
      "203.0.113.7:54321"
    ]) {
      expect(isIpAddress(wrapped), wrapped).toBe(false)
    }
  })

  it("accepts valid IPv4 and IPv6, including compression and v4-mapped", () => {
    for (const valid of [
      "1.2.3.4",
      "0.0.0.0",
      "255.255.255.255",
      "::1",
      "::",
      "2001:db8::1",
      "2001:db8:1:2:3:4:5:6",
      "::ffff:1.2.3.4",
      "64:ff9b::1.2.3.4"
    ]) {
      expect(isIpAddress(valid), valid).toBe(true)
    }
  })

  it("rejects out-of-range octets, leading zeros, junk, and oversized strings", () => {
    for (const invalid of [
      "256.1.1.1",
      "01.2.3.4",
      "1.2.3",
      "1.2.3.4.5",
      "",
      "gggg::1",
      "::1::2",
      "1.2.3.4::",
      "1.2.3.4::5",
      "1:2:3:4:5:6:7:1.2.3.4",
      "1:2:3:4:5:6:7",
      "1:2:3:4:5:6:7:8:9",
      "1::2:3:4:5:6:7:8",
      "::1.2.3",
      "x".repeat(60)
    ]) {
      expect(isIpAddress(invalid), invalid).toBe(false)
    }
  })
})

describe("getIpAddress", () => {
  it("reads the one named header", () => {
    const headers = new Headers({
      "cf-connecting-ip": "203.0.113.7",
      "x-forwarded-for": "9.9.9.9",
      "x-real-ip": "2001:db8::1"
    })

    expect(getIpAddress(headers, "cf-connecting-ip")).toBe("203.0.113.7")
    expect(getIpAddress(headers, "x-real-ip")).toBe("2001:db8::1")
  })

  it("has no address when the header is missing or empty", () => {
    expect(getIpAddress(new Headers(), "cf-connecting-ip")).toBeUndefined()
    expect(
      getIpAddress(new Headers({ "cf-connecting-ip": "" }), "cf-connecting-ip")
    ).toBeUndefined()
    expect(
      getIpAddress(
        new Headers({ "x-forwarded-for": "203.0.113.7" }),
        "cf-connecting-ip"
      )
    ).toBeUndefined()
  })

  it("has no address when the header is not one address", () => {
    for (const invalid of [
      "junk",
      "9.9.9.9, 203.0.113.7",
      "203.0.113.7:54321",
      "<b>203.0.113.7</b>"
    ]) {
      expect(
        getIpAddress(
          new Headers({ "cf-connecting-ip": invalid }),
          "cf-connecting-ip"
        ),
        invalid
      ).toBeUndefined()
    }
  })
})
