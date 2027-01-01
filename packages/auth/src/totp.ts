import { createHmac } from "node:crypto"
import { encodeBase32UpperCaseNoPadding } from "@oslojs/encoding"
import { constantTimeCompareStrings } from "./crypto"

const totpPeriodSeconds = 30
const totpDigits = 6

/** How an authenticator app makes its codes. */
export type TOTPAlgorithm = "SHA1" | "SHA256"

/** An authenticator app keeps the algorithm of its key, also if the app's default changes later. */
export interface TOTPCredential {
  algorithm: TOTPAlgorithm
  key: Uint8Array
}

// As long as the hash, which RFC 6238 recommends.
export const totpKeyLengths: Record<TOTPAlgorithm, number> = { SHA1: 20, SHA256: 32 }
export const totpAlgorithms: TOTPAlgorithm[] = ["SHA1", "SHA256"]

export function generateTOTPCredential(algorithm: TOTPAlgorithm): TOTPCredential {
  return { algorithm, key: crypto.getRandomValues(new Uint8Array(totpKeyLengths[algorithm])) }
}

export function generateHOTP(
  { algorithm, key }: TOTPCredential,
  counter: number,
  digits: number
): string {
  const counterBytes = new Uint8Array(8)
  new DataView(counterBytes.buffer).setBigUint64(0, BigInt(counter))

  const hmac = createHmac(algorithm.toLowerCase(), key).update(counterBytes).digest()
  const offset = hmac[hmac.byteLength - 1]! & 0x0f
  const value = hmac.readUInt32BE(offset) & 0x7fffffff

  return (value % 10 ** digits).toString().padStart(digits, "0")
}

// Returns the time step of the code, or null. The previous one covers slow typing and clocks.
export function verifyTOTP(credential: TOTPCredential, totp: string): number | null {
  const currentTimeStep = Math.floor(Date.now() / 1000 / totpPeriodSeconds)
  let matchingTimeStep: number | null = null

  for (const timeStep of [currentTimeStep - 1, currentTimeStep]) {
    if (constantTimeCompareStrings(generateHOTP(credential, timeStep, totpDigits), totp)) {
      matchingTimeStep = timeStep
    }
  }

  return matchingTimeStep
}

export function encodeTOTPKey(key: Uint8Array): string {
  return encodeBase32UpperCaseNoPadding(key)
}

export function createTOTPKeyURI(
  issuer: string,
  accountName: string,
  { algorithm, key }: TOTPCredential
): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`

  const parameters = [
    `secret=${encodeTOTPKey(key)}`,
    `issuer=${encodeURIComponent(issuer)}`,
    `algorithm=${algorithm}`,
    `digits=${totpDigits}`,
    `period=${totpPeriodSeconds}`
  ]

  return `otpauth://totp/${label}?${parameters.join("&")}`
}
