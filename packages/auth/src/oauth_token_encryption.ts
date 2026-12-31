import { decodeBase64, encodeBase64 } from "@oslojs/encoding"
import type { OAuthProvider, OAuthTokens } from "./oauth"

export interface EncryptedOAuthTokens {
  accessToken: string
  refreshToken: string | null
  accessTokenExpiresAt: Date | null
}

export type OAuthTokenType = "access" | "refresh"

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

// Names the account and the type, so a token can't be used for another account or as the other type.
function createAdditionalData(
  providerName: string,
  providerUserId: string,
  tokenType: OAuthTokenType
): string {
  // Not joined with a separator, because names and IDs can contain any character.
  return JSON.stringify([providerName, providerUserId, tokenType])
}

async function encryptOAuthToken(
  key: CryptoKey,
  token: string,
  additionalData: string
): Promise<string> {
  const encoder = new TextEncoder()
  const nonce = crypto.getRandomValues(new Uint8Array(nonceLength))

  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: encoder.encode(additionalData) },
    key,
    encoder.encode(token)
  )

  const encrypted = new Uint8Array(nonceLength + ciphertext.byteLength)
  encrypted.set(nonce)
  encrypted.set(new Uint8Array(ciphertext), nonceLength)
  return encodeBase64(encrypted)
}

export async function encryptOAuthTokens(
  providerName: string,
  provider: OAuthProvider,
  { accessToken, refreshToken, accessTokenExpiresAt }: OAuthTokens,
  providerUserId: string
): Promise<EncryptedOAuthTokens> {
  const [encryptionKey] = getOAuthEncryptionKeys(providerName, provider)
  const key = await deriveKey(encryptionKey!)

  return {
    accessToken: await encryptOAuthToken(
      key,
      accessToken,
      createAdditionalData(providerName, providerUserId, "access")
    ),
    refreshToken:
      refreshToken === null
        ? null
        : await encryptOAuthToken(
            key,
            refreshToken,
            createAdditionalData(providerName, providerUserId, "refresh")
          ),
    accessTokenExpiresAt
  }
}

// Throws if none of the keys can decrypt the token.
export async function decryptOAuthToken(
  encryptionKeys: string[],
  encryptedToken: string,
  providerName: string,
  providerUserId: string,
  tokenType: OAuthTokenType
): Promise<string> {
  const encrypted = Uint8Array.from(decodeBase64(encryptedToken))
  const iv = encrypted.subarray(0, nonceLength)
  const ciphertext = encrypted.subarray(nonceLength)

  const algorithm: AesGcmParams = {
    name: "AES-GCM",
    iv,
    additionalData: new TextEncoder().encode(
      createAdditionalData(providerName, providerUserId, tokenType)
    )
  }

  let lastError: unknown

  for (const encryptionKey of encryptionKeys) {
    try {
      const key = await deriveKey(encryptionKey)
      const token = await crypto.subtle.decrypt(algorithm, key, ciphertext)
      return new TextDecoder().decode(token)
    } catch (error) {
      lastError = error
    }
  }

  throw lastError
}

export async function reencryptOAuthToken(
  providerName: string,
  provider: OAuthProvider,
  encryptedToken: string,
  providerUserId: string,
  tokenType: OAuthTokenType
): Promise<string> {
  const encryptionKeys = getOAuthEncryptionKeys(providerName, provider)

  const token = await decryptOAuthToken(
    encryptionKeys,
    encryptedToken,
    providerName,
    providerUserId,
    tokenType
  )

  const key = await deriveKey(encryptionKeys[0]!)

  return await encryptOAuthToken(
    key,
    token,
    createAdditionalData(providerName, providerUserId, tokenType)
  )
}
