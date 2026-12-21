import { argon2idKey } from "./hashing"
import { encodeBase32 } from "./random"
import type { Server } from "./server"

export function generateEmailCode(): string {
  const emailCodeBytes = new Uint8Array(5)
  crypto.getRandomValues(emailCodeBytes)
  return encodeBase32(emailCodeBytes, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789")
}

export async function hashEmailCode(
  server: Server,
  emailCode: string,
  salt: Uint8Array
): Promise<Uint8Array> {
  await server.cpuIntensiveSemaphore.acquire()

  try {
    return await argon2idKey(emailCode, salt)
  } finally {
    server.cpuIntensiveSemaphore.release()
  }
}

export function formatEmailCode(code: string): string {
  return code.slice(0, 4) + "-" + code.slice(4, 8)
}
