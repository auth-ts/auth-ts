import { decodeBase64, encodeBase64 } from "@oslojs/encoding"
import type { OAuthProvider, OAuthTokens } from "./oauth"
import { toUnixSeconds } from "./time"

export interface EncryptedOAuthTokens {
  accessToken: string
  refreshToken: string | null
  accessTokenExpiresAt: number | null
}

const nonceLength = 12

/** Throws if there is no key, because anyone could decrypt with an empty one. */
export function getOAuthEncryptionKeys(providerName: string, provider: OAuthProvider): string[] {
  // With clientSecret instead, tokens would be saved with the wrong key.
  if (Object.hasOwn(provider, "tokenEncryptionKey") && provider.tokenEncryptionKey === undefined) {
    throw new Error(`oauth.${providerName}.tokenEncryptionKey is not set`)
  }

  const keys = [provider.tokenEncryptionKey ?? [], provider.clientSecret].flat().filter(Boolean)

  if (keys.length < 1) {
    throw new Error(`oauth.${providerName}.clientSecret is not set`)
  }

  return Array.from(new Set(keys))
}

async function deriveKey(secret: string): Promise<CryptoKey> {
  const encoder = new TextEncoder()

  const keyMaterial = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, [
    "deriveKey"
  ])

  return await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(0),
      info: encoder.encode("auth-ts oauth token encryption")
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  )
}

async function encryptOAuthToken(
  key: CryptoKey,
  token: string,
  additionalData?: Uint8Array<ArrayBuffer>
): Promise<string> {
  const nonce = crypto.getRandomValues(new Uint8Array(nonceLength))

  const algorithm: AesGcmParams =
    additionalData === undefined
      ? { name: "AES-GCM", iv: nonce }
      : { name: "AES-GCM", iv: nonce, additionalData }

  const ciphertext = await crypto.subtle.encrypt(algorithm, key, new TextEncoder().encode(token))

  const encrypted = new Uint8Array(nonceLength + ciphertext.byteLength)
  encrypted.set(nonce)
  encrypted.set(new Uint8Array(ciphertext), nonceLength)
  return encodeBase64(encrypted)
}

export async function encryptOAuthTokens(
  providerName: string,
  provider: OAuthProvider,
  { accessToken, refreshToken, accessTokenExpiresAt }: OAuthTokens,
  additionalData?: string
): Promise<EncryptedOAuthTokens> {
  const [encryptionKey] = getOAuthEncryptionKeys(providerName, provider)
  const key = await deriveKey(encryptionKey!)
  const aad = additionalData === undefined ? undefined : new TextEncoder().encode(additionalData)

  return {
    accessToken: await encryptOAuthToken(key, accessToken, aad),
    refreshToken: refreshToken === null ? null : await encryptOAuthToken(key, refreshToken, aad),
    accessTokenExpiresAt: accessTokenExpiresAt === null ? null : toUnixSeconds(accessTokenExpiresAt)
  }
}

// Throws if no configured key can decrypt the token.
export async function decryptOAuthToken(
  providerName: string,
  provider: OAuthProvider,
  encryptedToken: string,
  additionalData?: string
): Promise<string> {
  const encrypted = Uint8Array.from(decodeBase64(encryptedToken))
  const iv = encrypted.subarray(0, nonceLength)
  const ciphertext = encrypted.subarray(nonceLength)
  const rawKeys = getOAuthEncryptionKeys(providerName, provider)
  const derivedKeys: CryptoKey[] = []

  const getDerivedKey = async (index: number): Promise<CryptoKey> => {
    derivedKeys[index] ??= await deriveKey(rawKeys[index]!)
    return derivedKeys[index]!
  }

  const aadAttempts: (Uint8Array<ArrayBuffer> | undefined)[] =
    additionalData !== undefined
      ? [new TextEncoder().encode(additionalData), undefined]
      : [undefined]

  let lastError: unknown

  for (const aad of aadAttempts) {
    for (let index = 0; index < rawKeys.length; index++) {
      try {
        const algorithm: AesGcmParams =
          aad === undefined ? { name: "AES-GCM", iv } : { name: "AES-GCM", iv, additionalData: aad }

        const token = await crypto.subtle.decrypt(algorithm, await getDerivedKey(index), ciphertext)

        return new TextDecoder().decode(token)
      } catch (error) {
        lastError = error
      }
    }
  }

  throw lastError
}

export async function reencryptOAuthToken(
  providerName: string,
  provider: OAuthProvider,
  encryptedToken: string,
  additionalData?: string
): Promise<string> {
  const token = await decryptOAuthToken(providerName, provider, encryptedToken, additionalData)
  const [encryptionKey] = getOAuthEncryptionKeys(providerName, provider)
  const key = await deriveKey(encryptionKey!)
  const aad = additionalData === undefined ? undefined : new TextEncoder().encode(additionalData)
  return await encryptOAuthToken(key, token, aad)
}
