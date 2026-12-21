import { decodeBase64, encodeBase64 } from "@oslojs/encoding"
import type { OAuthProvider, OAuthTokens } from "./oauth"
import { toUnixSeconds } from "./time"

export interface EncryptedOAuthTokens {
  accessToken: string
  refreshToken: string | null
  accessTokenExpiresAt: number | null
}

const nonceLength = 12

async function deriveKey(provider: OAuthProvider): Promise<CryptoKey> {
  const encoder = new TextEncoder()

  const clientSecret = await crypto.subtle.importKey(
    "raw",
    encoder.encode(provider.clientSecret),
    "HKDF",
    false,
    ["deriveKey"]
  )

  return await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(0),
      info: encoder.encode("auth-ts oauth token encryption")
    },
    clientSecret,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  )
}

async function encryptOAuthToken(key: CryptoKey, token: string): Promise<string> {
  const nonce = crypto.getRandomValues(new Uint8Array(nonceLength))

  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce },
    key,
    new TextEncoder().encode(token)
  )

  const encrypted = new Uint8Array(nonceLength + ciphertext.byteLength)
  encrypted.set(nonce)
  encrypted.set(new Uint8Array(ciphertext), nonceLength)
  return encodeBase64(encrypted)
}

export async function encryptOAuthTokens(
  provider: OAuthProvider,
  { accessToken, refreshToken, accessTokenExpiresAt }: OAuthTokens
): Promise<EncryptedOAuthTokens> {
  const key = await deriveKey(provider)

  return {
    accessToken: await encryptOAuthToken(key, accessToken),
    refreshToken: refreshToken === null ? null : await encryptOAuthToken(key, refreshToken),
    accessTokenExpiresAt: accessTokenExpiresAt === null ? null : toUnixSeconds(accessTokenExpiresAt)
  }
}

// Throws if the client secret has changed since the token was encrypted.
export async function decryptOAuthToken(
  provider: OAuthProvider,
  encryptedToken: string
): Promise<string> {
  const encrypted = Uint8Array.from(decodeBase64(encryptedToken))

  const token = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: encrypted.subarray(0, nonceLength) },
    await deriveKey(provider),
    encrypted.subarray(nonceLength)
  )

  return new TextDecoder().decode(token)
}
