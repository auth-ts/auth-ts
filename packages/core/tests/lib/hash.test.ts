import { scryptSync } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  constantTimeEqual,
  generateHashingSalt,
  hashCode,
  hexToBytes,
  toHex
} from "../../src/lib/hash"

describe("hashCode", () => {
  it("matches scrypt at N=4096, r=8, p=1 with a 32-byte key", async () => {
    const salt = new Uint8Array(32).fill(7)
    const expected = scryptSync("ABCD2345", salt, 32, { N: 4096, r: 8, p: 1 })
    await expect(hashCode("ABCD2345", salt)).resolves.toEqual(
      new Uint8Array(expected)
    )
  })

  it("depends on the code and on the salt", async () => {
    const salt = generateHashingSalt()
    const hash = await hashCode("ABCD2345", salt)
    expect(hash).toHaveLength(32)
    expect(await hashCode("ABCD2346", salt)).not.toEqual(hash)
    expect(await hashCode("ABCD2345", generateHashingSalt())).not.toEqual(hash)
  })

  it("draws a fresh 32-byte salt each time", () => {
    const first = generateHashingSalt()
    expect(first).toHaveLength(32)
    expect(generateHashingSalt()).not.toEqual(first)
  })
})

describe("constantTimeEqual", () => {
  it("compares equal and unequal digests correctly", () => {
    const bytes = (...values: number[]) => Uint8Array.from(values)
    expect(constantTimeEqual(bytes(1, 2, 3), bytes(1, 2, 3))).toBe(true)
    expect(constantTimeEqual(bytes(1, 2, 3), bytes(1, 2, 4))).toBe(false)
    expect(constantTimeEqual(bytes(1, 2, 3), bytes(1, 2, 3, 0))).toBe(false)
    expect(constantTimeEqual(bytes(), bytes())).toBe(true)
  })
})

describe("hex", () => {
  it("round-trips bytes", () => {
    const bytes = crypto.getRandomValues(new Uint8Array(32))
    expect(toHex(bytes)).toMatch(/^[0-9a-f]{64}$/)
    expect(hexToBytes(toHex(bytes))).toEqual(bytes)
  })
})
