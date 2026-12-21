import * as nodeCrypto from "node:crypto"
import { argon2idAsync } from "@noble/hashes/argon2.js"
import { decodeBase64 } from "@oslojs/encoding"
import Argon2 from "@phi-ag/argon2"
import { argon2Wasm } from "./argon2_wasm"

// Cloudflare Workers only compile WebAssembly while the script starts, so this runs on import.
let argon2Module: WebAssembly.Module | null = null

try {
  argon2Module = new WebAssembly.Module(decodeBase64(argon2Wasm) as BufferSource)
} catch {}

let idleArgon2: Argon2 | null = null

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
  }

  if (argon2Module !== null) {
    return wasmArgon2idKey(argon2Module, value, salt)
  }

  return await argon2idAsync(value, salt, { t: 3, m: 16 * 1024, p: 1, dkLen: 32 })
}

function wasmArgon2idKey(module: WebAssembly.Module, value: string, salt: Uint8Array): Uint8Array {
  // A hash stopped by a CPU limit breaks its instance, so an instance is only reused after it finishes.
  const argon2 = idleArgon2 ?? new Argon2(new WebAssembly.Instance(module))
  idleArgon2 = null

  const { hash } = argon2.hash(value, {
    salt,
    timeCost: 3,
    memoryCost: 16 * 1024,
    parallelism: 1,
    hashLength: 32
  })

  idleArgon2 = argon2
  return hash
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
