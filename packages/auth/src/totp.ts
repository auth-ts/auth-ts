import { createHmac } from "node:crypto"
import { encodeBase32UpperCaseNoPadding } from "@oslojs/encoding"
import { constantTimeCompareStrings } from "./crypto"

const totpPeriodSeconds = 30
const totpDigits = 6

export function generateTOTPKey(): Uint8Array {
  const key = new Uint8Array(20)
  crypto.getRandomValues(key)
  return key
}

export function generateHOTP(key: Uint8Array, counter: number, digits: number): string {
  const counterBytes = new Uint8Array(8)
  new DataView(counterBytes.buffer).setBigUint64(0, BigInt(counter))

  const hmac = createHmac("sha1", key).update(counterBytes).digest()
  const offset = hmac[hmac.byteLength - 1]! & 0x0f
  const value = hmac.readUInt32BE(offset) & 0x7fffffff

  return (value % 10 ** digits).toString().padStart(digits, "0")
}

// Returns the time step of the code, or null. The previous one covers slow typing and clocks.
export function verifyTOTP(key: Uint8Array, totp: string): number | null {
  const currentTimeStep = Math.floor(Date.now() / 1000 / totpPeriodSeconds)
  let matchingTimeStep: number | null = null

  for (const timeStep of [currentTimeStep - 1, currentTimeStep]) {
    if (constantTimeCompareStrings(generateHOTP(key, timeStep, totpDigits), totp)) {
      matchingTimeStep = timeStep
    }
  }

  return matchingTimeStep
}

export function encodeTOTPKey(key: Uint8Array): string {
  return encodeBase32UpperCaseNoPadding(key)
}

export function createTOTPKeyURI(issuer: string, accountName: string, key: Uint8Array): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`

  const parameters = [
    `secret=${encodeTOTPKey(key)}`,
    `issuer=${encodeURIComponent(issuer)}`,
    "algorithm=SHA1",
    `digits=${totpDigits}`,
    `period=${totpPeriodSeconds}`
  ]

  return `otpauth://totp/${label}?${parameters.join("&")}`
}
