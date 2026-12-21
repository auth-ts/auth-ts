import * as nodeCrypto from "node:crypto"
import { argon2idAsync } from "@noble/hashes/argon2.js"

export function generateHashingSalt(): Uint8Array {
  const saltBytes = new Uint8Array(32)
  crypto.getRandomValues(saltBytes)
  return saltBytes
}

export async function argon2idKey(value: string, salt: Uint8Array): Promise<Uint8Array> {
  try {
    return await nativeArgon2idKey(value, salt)
  } catch {
    // Workers, Bun and older Node versions have no built-in Argon2.
    return await argon2idAsync(value, salt, { t: 3, m: 16 * 1024, p: 1, dkLen: 32 })
  }
}

function nativeArgon2idKey(value: string, salt: Uint8Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    nodeCrypto.argon2(
      "argon2id",
      { message: value, nonce: salt, passes: 3, memory: 16 * 1024, parallelism: 1, tagLength: 32 },
      (error, derivedKey) => {
        if (error !== null) {
          reject(error)
          return
        }
        resolve(new Uint8Array(derivedKey))
      }
    )
  })
}
