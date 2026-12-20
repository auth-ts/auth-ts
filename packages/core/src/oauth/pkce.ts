import { randomBytesBase64url } from "../lib/generate-random"
import { bytesToBase64url } from "../shared/base64url"

const textEncoder = new TextEncoder()

/** Generates a PKCE code verifier. */
export function createCodeVerifier() {
  return randomBytesBase64url(32)
}

/** Derives the S256 code challenge. */
export async function codeChallengeS256(verifier: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    textEncoder.encode(verifier)
  )
  return bytesToBase64url(new Uint8Array(digest))
}
