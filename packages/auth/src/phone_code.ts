import { argon2idKey } from "./hashing"
import type { Server } from "./server"

export function generatePhoneCode(): string {
  for (;;) {
    const randomBytes = new Uint8Array(4)
    crypto.getRandomValues(randomBytes)
    const randomUint = new DataView(randomBytes.buffer).getUint32(0) >>> 12

    if (randomUint < 1_000_000) {
      return randomUint.toString().padStart(6, "0")
    }
  }
}

export async function hashPhoneCode(
  server: Server,
  phoneCode: string,
  salt: Uint8Array
): Promise<Uint8Array> {
  await server.cpuIntensiveSemaphore.acquire()

  try {
    return await argon2idKey(phoneCode, salt)
  } finally {
    server.cpuIntensiveSemaphore.release()
  }
}

export function isPhoneCodeExpired(createdAt: Date): boolean {
  return Date.now() - createdAt.getTime() >= 10 * 60 * 1000
}
