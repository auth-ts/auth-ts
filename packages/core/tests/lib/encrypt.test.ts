import { describe, expect, it } from "vitest"
import { decrypt, deriveEncryptionKey, encrypt } from "../../src/lib/encrypt"
import { base64urlToBytes, bytesToBase64url } from "../../src/shared/base64url"
import { required } from "../helpers/required"

const SECRET = "auth-ts-test-secret-0123456789abcdefghij"

describe("encrypt", () => {
  it("round-trips text under the key the secret derives", async () => {
    const key = await deriveEncryptionKey(SECRET)
    const stored = await encrypt(key, "gho_provider-token ✓")

    expect(stored).not.toContain("gho_provider-token")
    expect(await decrypt(key, stored)).toBe("gho_provider-token ✓")
    expect(await decrypt(await deriveEncryptionKey(SECRET), stored)).toBe(
      "gho_provider-token ✓"
    )
  })

  it("stores a 96-bit nonce, the ciphertext and a 128-bit tag as text", async () => {
    const key = await deriveEncryptionKey(SECRET)
    const stored = await encrypt(key, "token")

    expect(stored).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(required(base64urlToBytes(stored), "bytes")).toHaveLength(
      12 + "token".length + 16
    )
  })

  it("draws a new nonce for every value", async () => {
    const key = await deriveEncryptionKey(SECRET)
    const stored = await Promise.all(
      Array.from({ length: 50 }, () => encrypt(key, "token"))
    )

    expect(new Set(stored).size).toBe(50)
  })

  it("derives an AES-256-GCM key that cannot be exported", async () => {
    const key = await deriveEncryptionKey(SECRET)

    expect(key.algorithm).toEqual({ name: "AES-GCM", length: 256 })
    expect(key.extractable).toBe(false)
  })

  it("refuses another secret's value", async () => {
    const stored = await encrypt(await deriveEncryptionKey(SECRET), "token")
    const other = await deriveEncryptionKey(`${SECRET}!`)

    await expect(decrypt(other, stored)).rejects.toThrow(/AUTH_SECRET/)
  })

  it("refuses a value changed anywhere", async () => {
    const key = await deriveEncryptionKey(SECRET)
    const bytes = required(
      base64urlToBytes(await encrypt(key, "token")),
      "bytes"
    )

    for (const index of [0, 12, bytes.length - 1]) {
      const changed = Uint8Array.from(bytes)
      changed[index] = (changed[index] ?? 0) ^ 1
      await expect(
        decrypt(key, bytesToBase64url(changed)),
        String(index)
      ).rejects.toThrow(/AUTH_SECRET/)
    }
  })

  it("never returns a value that was stored unencrypted", async () => {
    const key = await deriveEncryptionKey(SECRET)

    for (const plain of ["gho_provider-access-token", "", "not base64url!"]) {
      await expect(decrypt(key, plain), plain).rejects.toThrow(/AUTH_SECRET/)
    }
  })
})
