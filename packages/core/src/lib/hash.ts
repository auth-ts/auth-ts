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

// 4 MiB, within Workers free
const SCRYPT = { N: 2 ** 12, r: 8, p: 1 }

const cpus =
  globalThis.navigator?.hardwareConcurrency ?? Number.POSITIVE_INFINITY
let hashing = 0
const queued: (() => void)[] = []

/** A random 32-byte salt. */
export function generateHashingSalt() {
  return crypto.getRandomValues(new Uint8Array(32))
}

/** Hashes a code with scrypt. */
export async function hashCode(
  code: string,
  salt: Uint8Array
): Promise<Uint8Array> {
  // Lazy, so Web Crypto-only runtimes still load
  const { scrypt } = await import("node:crypto")

  if (hashing < cpus) hashing++
  else await new Promise<void>((resolve) => queued.push(resolve))

  try {
    return await new Promise((resolve, reject) => {
      scrypt(
        textEncoder.encode(code),
        salt,
        32,
        { ...SCRYPT, maxmem: 256 * SCRYPT.N * SCRYPT.r },
        (error, key) => (error ? reject(error) : resolve(new Uint8Array(key)))
      )
    })
  } finally {
    // A finished hash hands its slot on
    const next = queued.shift()
    if (next) next()
    else hashing--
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
