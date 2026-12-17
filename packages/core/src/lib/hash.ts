import type { AuthConfig } from "../core/auth-config"
import { AuthConfigError } from "../http/auth-config-error"

const textEncoder = new TextEncoder()

/** Lowercase hex of a digest, the form every hash column stores. */
export function toHex(buffer: ArrayBuffer | Uint8Array) {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

/** The bytes a {@link toHex} string encodes. */
export function hexToBytes(hex: string) {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) =>
    Number.parseInt(pair, 16)
  )
}

/** One algorithm and its parameters. */
export type HashParameters =
  | { algorithm: "scrypt"; cost: number }
  | { algorithm: "argon2id"; memory: number }

const KNOWN_ANSWER =
  "5b83956135427d78c6e0bb6a9e1b4e6b051b031d7db2b5bac47a7b74aa727076"

const checked = new WeakSet<object>()

function cpuCount() {
  const count = globalThis.navigator?.hardwareConcurrency
  if (count) return count
  try {
    // Node 20 has no navigator
    return process.getBuiltinModule("node:os").availableParallelism()
  } catch {
    return 1
  }
}

const cpus = cpuCount()
let hashing = 0

/** A random 32-byte salt. */
export function generateHashingSalt() {
  return crypto.getRandomValues(new Uint8Array(32))
}

/** Whether this runtime computes Argon2id itself. */
export function hasBuiltinArgon2id() {
  try {
    // Bun 1.4.0 has it and throws
    process.getBuiltinModule("node:crypto").argon2Sync("argon2id", {
      message: new Uint8Array(1),
      nonce: new Uint8Array(8),
      memory: 8,
      passes: 1,
      parallelism: 1,
      tagLength: 4
    })
    return true
  } catch {
    return false
  }
}

/** Hashes a code or password. */
export async function hashCode(
  hash: AuthConfig["hash"],
  code: string,
  salt: Uint8Array,
  parameters: HashParameters = hash
): Promise<Uint8Array> {
  // Lazy, so Web Crypto-only runtimes still load
  const { argon2, scrypt } = await import("node:crypto")

  // Workers hangs on another request's promise
  while (hashing >= cpus) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  hashing++

  try {
    if (parameters.algorithm === "scrypt") {
      const N = 2 ** parameters.cost
      return await new Promise((resolve, reject) => {
        scrypt(
          textEncoder.encode(code),
          salt,
          32,
          { N, r: 8, p: 1, maxmem: 256 * N * 8 },
          (error, key) => (error ? reject(error) : resolve(new Uint8Array(key)))
        )
      })
    }

    const input = {
      message: textEncoder.encode(code),
      nonce: salt,
      memory: parameters.memory,
      passes: 3,
      parallelism: 1,
      tagLength: 32
    }
    if (!hash.argon2id) {
      return await new Promise((resolve, reject) => {
        argon2("argon2id", input, (error, tag) =>
          error ? reject(error) : resolve(new Uint8Array(tag))
        )
      })
    }
    if (!checked.has(hash.argon2id)) {
      const tag = await hash.argon2id({
        message: textEncoder.encode("password"),
        nonce: new Uint8Array(16).fill(2),
        memory: 32,
        passes: 3,
        parallelism: 1,
        tagLength: 32
      })
      if (toHex(tag) !== KNOWN_ANSWER) {
        throw new AuthConfigError(
          "hash.argon2id returned the wrong hash for a known input. It must compute Argon2id version 1.3 from message, nonce, memory in KiB, passes, parallelism and tagLength."
        )
      }
      checked.add(hash.argon2id)
    }

    return new Uint8Array(await hash.argon2id(input))
  } finally {
    hashing--
  }
}

// Lucia's auth_session.ts, 0BSD
/** Compares two digests in constant time. */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) {
    return false
  }
  let c = 0
  for (let i = 0; i < a.byteLength; i++) {
    c |= (a[i] ?? 0) ^ (b[i] ?? 0)
  }
  return c === 0
}
