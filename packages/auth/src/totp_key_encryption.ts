import type { SharedServer } from "./server"

const nonceLength = 12

function getEncryptionKeys(server: SharedServer): string[] {
  const encryptionKeys = [server.totp?.encryptionKey ?? []].flat()

  if (encryptionKeys.length < 1 || !encryptionKeys.every(Boolean)) {
    throw new Error("password.twoFactor.totp.encryptionKey is not set")
  }

  return encryptionKeys
}

async function deriveKey(encryptionKey: string): Promise<CryptoKey> {
  const encoder = new TextEncoder()

  const key = await crypto.subtle.importKey("raw", encoder.encode(encryptionKey), "HKDF", false, [
    "deriveKey"
  ])

  return await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(0),
      info: encoder.encode("auth-ts totp key encryption")
    },
    key,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  )
}

// The user ID is authenticated, so a key copied to another user can't be decrypted.
export async function encryptTOTPKey(
  server: SharedServer,
  userId: string,
  totpKey: Uint8Array
): Promise<Uint8Array> {
  const [encryptionKey = ""] = getEncryptionKeys(server)
  const nonce = crypto.getRandomValues(new Uint8Array(nonceLength))

  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: new TextEncoder().encode(userId) },
    await deriveKey(encryptionKey),
    Uint8Array.from(totpKey)
  )

  const encrypted = new Uint8Array(nonceLength + ciphertext.byteLength)
  encrypted.set(nonce)
  encrypted.set(new Uint8Array(ciphertext), nonceLength)
  return encrypted
}

export async function decryptTOTPKey(
  server: SharedServer,
  userId: string,
  encryptedTOTPKey: Uint8Array
): Promise<{ totpKey: Uint8Array; encryptedWithOlderKey: boolean }> {
  const encryptionKeys = getEncryptionKeys(server)
  const encrypted = Uint8Array.from(encryptedTOTPKey)

  for (const [index, encryptionKey] of encryptionKeys.entries()) {
    try {
      const totpKey = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: encrypted.subarray(0, nonceLength),
          additionalData: new TextEncoder().encode(userId)
        },
        await deriveKey(encryptionKey),
        encrypted.subarray(nonceLength)
      )

      return { totpKey: new Uint8Array(totpKey), encryptedWithOlderKey: index > 0 }
    } catch {}
  }

  throw new Error("no encryption key can decrypt the totp key")
}
