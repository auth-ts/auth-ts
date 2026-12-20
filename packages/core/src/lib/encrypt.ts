import { base64urlToBytes, bytesToBase64url } from "../shared/base64url"

const INFO = new TextEncoder().encode("auth.ts provider tokens")
const NONCE_LENGTH = 12

/** Derives the AES-256-GCM key from `AUTH_SECRET`. */
export async function deriveEncryptionKey(secret: string) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    "HKDF",
    false,
    ["deriveKey"]
  )

  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: INFO },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  )
}

/** Encrypts text under a fresh nonce. */
export async function encrypt(key: CryptoKey, plaintext: string) {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_LENGTH))
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce },
    key,
    new TextEncoder().encode(plaintext)
  )
  const stored = new Uint8Array(NONCE_LENGTH + ciphertext.byteLength)
  stored.set(nonce)
  stored.set(new Uint8Array(ciphertext), NONCE_LENGTH)

  return bytesToBase64url(stored)
}

/** Decrypts text, throwing when it cannot. */
export async function decrypt(key: CryptoKey, stored: string) {
  const bytes = base64urlToBytes(stored)
  try {
    if (!bytes) throw new Error("not base64url")
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(0, NONCE_LENGTH) },
      key,
      bytes.subarray(NONCE_LENGTH)
    )

    return new TextDecoder().decode(plaintext)
  } catch (cause) {
    throw new Error("AUTH_SECRET does not decrypt this stored value", {
      cause
    })
  }
}
