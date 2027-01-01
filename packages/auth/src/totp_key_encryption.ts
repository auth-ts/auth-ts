import type { SharedServer } from "./server"
import { type TOTPCredential, totpAlgorithms, totpKeyLengths } from "./totp"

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

// What is encrypted starts with one of these, and the rest is the key.
const algorithmIds: Record<TOTPCredential["algorithm"], number> = { SHA1: 1, SHA256: 2 }

function decodeTOTPCredential(decrypted: Uint8Array): TOTPCredential {
  const algorithm = totpAlgorithms.find((name) => algorithmIds[name] === decrypted[0])
  const key = decrypted.subarray(1)

  if (algorithm === undefined || key.length !== totpKeyLengths[algorithm]) {
    throw new Error("the totp key has an unknown format")
  }

  return { algorithm, key }
}

// The user ID is authenticated, so a key copied to another user can't be decrypted. Nobody can change
// the algorithm either.
export async function encryptTOTPCredential(
  server: SharedServer,
  userId: string,
  { algorithm, key }: TOTPCredential
): Promise<Uint8Array> {
  const [encryptionKey = ""] = getEncryptionKeys(server)
  const nonce = crypto.getRandomValues(new Uint8Array(nonceLength))

  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: new TextEncoder().encode(userId) },
    await deriveKey(encryptionKey),
    new Uint8Array([algorithmIds[algorithm], ...key])
  )

  const encrypted = new Uint8Array(nonceLength + ciphertext.byteLength)
  encrypted.set(nonce)
  encrypted.set(new Uint8Array(ciphertext), nonceLength)
  return encrypted
}

export async function decryptTOTPCredential(
  server: SharedServer,
  userId: string,
  encryptedTOTPKey: Uint8Array
): Promise<{ totpCredential: TOTPCredential; encryptedWithOlderKey: boolean }> {
  const encryptionKeys = getEncryptionKeys(server)
  const encrypted = Uint8Array.from(encryptedTOTPKey)

  for (const [index, encryptionKey] of encryptionKeys.entries()) {
    let decrypted

    try {
      decrypted = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: encrypted.subarray(0, nonceLength),
          additionalData: new TextEncoder().encode(userId)
        },
        await deriveKey(encryptionKey),
        encrypted.subarray(nonceLength)
      )
    } catch {
      continue
    }

    return {
      totpCredential: decodeTOTPCredential(new Uint8Array(decrypted)),
      encryptedWithOlderKey: index > 0
    }
  }

  throw new Error("no encryption key can decrypt the totp key")
}
