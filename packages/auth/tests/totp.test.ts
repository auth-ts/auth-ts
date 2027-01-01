import { describe, expect, test, vi } from "vitest"
import {
  createTOTPKeyURI,
  generateHOTP,
  generateTOTPCredential,
  type TOTPCredential,
  verifyTOTP
} from "../src/totp"
import { decryptTOTPCredential, encryptTOTPCredential } from "../src/totp_key_encryption"
import type { SharedServer } from "../src/server"

const encode = (text: string) => new TextEncoder().encode(text)
const sha1: TOTPCredential = { algorithm: "SHA1", key: encode("12345678901234567890") }

const sha256: TOTPCredential = {
  algorithm: "SHA256",
  key: encode("12345678901234567890123456789012")
}

test.each([
  [59, "94287082", "46119246"],
  [1111111109, "07081804", "68084774"],
  [1111111111, "14050471", "67062674"],
  [1234567890, "89005924", "91819424"],
  [2000000000, "69279037", "90698825"],
  [20000000000, "65353130", "77737706"]
])("matches the RFC 6238 test vectors at %i seconds", (seconds, sha1TOTP, sha256TOTP) => {
  vi.useFakeTimers({ toFake: ["Date"], now: seconds * 1000 })

  for (const [credential, totp, otherTOTP] of [
    [sha1, sha1TOTP, sha256TOTP],
    [sha256, sha256TOTP, sha1TOTP]
  ] as const) {
    expect(generateHOTP(credential, Math.floor(seconds / 30), 8)).toBe(totp)
    expect(verifyTOTP(credential, totp.slice(2))).toBe(Math.floor(seconds / 30))
    expect(verifyTOTP(credential, otherTOTP.slice(2))).toBeNull()
  }
})

describe.each([sha1, sha256])("$algorithm", (credential) => {
  test.each([
    [0, 100],
    [29, 100],
    [30, 100],
    [59, 100],
    [-1, null],
    [60, null]
  ])("a code %i seconds after its time step starts", (seconds, timeStep) => {
    vi.useFakeTimers({ toFake: ["Date"], now: (100 * 30 + seconds) * 1000 })
    expect(verifyTOTP(credential, generateHOTP(credential, 100, 6))).toBe(timeStep)
  })
})

test.each(["", "12345", "1234567", "abcdef"])("refuses %j", (totp) => {
  expect(verifyTOTP(sha1, totp)).toBeNull()
})

test.each([
  ["SHA1", 20],
  ["SHA256", 32]
] as const)("keys for %s have %i random bytes", (algorithm, length) => {
  const credential = generateTOTPCredential(algorithm)
  expect(credential.algorithm).toBe(algorithm)
  expect(credential.key).toHaveLength(length)
  expect(generateTOTPCredential(algorithm).key).not.toEqual(credential.key)
})

test.each([
  [sha1, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"],
  [sha256, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA"]
])("the URI of $algorithm has everything authenticator apps read", (credential, secret) => {
  const uri = new URL(createTOTPKeyURI("Acme: Test & Co", "me+you@example.com", credential))
  expect(uri.href).toMatch(/^otpauth:\/\/totp\//)
  expect(decodeURIComponent(uri.pathname)).toContain("Acme: Test & Co:me+you@example.com")
  expect(uri.href).not.toContain("+")

  expect(Object.fromEntries(uri.searchParams)).toEqual({
    secret,
    issuer: "Acme: Test & Co",
    algorithm: credential.algorithm,
    digits: "6",
    period: "30"
  })
})

describe.each([sha1, sha256])("encryption with $algorithm", (credential) => {
  const createServer = (encryptionKey: string | string[]) =>
    ({ totp: { issuer: "Example", encryptionKey } }) as SharedServer

  test("a key only works for its user, and can't be changed", async () => {
    const server = createServer("a")
    const encrypted = await encryptTOTPCredential(server, "user", credential)
    expect(Buffer.from(encrypted).includes(Buffer.from(credential.key))).toBe(false)
    expect(await encryptTOTPCredential(server, "user", credential)).not.toEqual(encrypted)

    expect(await decryptTOTPCredential(server, "user", encrypted)).toEqual({
      totpCredential: credential,
      encryptedWithOlderKey: false
    })

    await expect(decryptTOTPCredential(server, "other", encrypted)).rejects.toThrow()
    await expect(decryptTOTPCredential(createServer("b"), "user", encrypted)).rejects.toThrow()

    // The first byte after the nonce says which algorithm it is.
    for (const index of [0, 12, 20, encrypted.length - 1]) {
      const changed = encrypted.with(index, encrypted[index]! ^ 3)
      await expect(decryptTOTPCredential(server, "user", changed)).rejects.toThrow()
    }
  })

  test("an older encryption key still decrypts", async () => {
    const encrypted = await encryptTOTPCredential(createServer("old"), "user", credential)

    expect(await decryptTOTPCredential(createServer(["new", "old"]), "user", encrypted)).toEqual({
      totpCredential: credential,
      encryptedWithOlderKey: true
    })
  })
})

test("a key with the wrong length for its algorithm isn't used", async () => {
  const server = { totp: { issuer: "Example", encryptionKey: "a" } } as SharedServer
  const mixed = { algorithm: "SHA256", key: sha1.key } as const
  const encrypted = await encryptTOTPCredential(server, "user", mixed)

  await expect(decryptTOTPCredential(server, "user", encrypted)).rejects.toThrow(
    "the totp key has an unknown format"
  )
})
