import nodeCrypto from "node:crypto"
import { syncBuiltinESMExports } from "node:module"
import { afterEach, describe, expect, it, vi } from "vitest"

type Callback = (error: Error | null, key?: Uint8Array) => void
type Scrypt = (
  value: Uint8Array,
  salt: Uint8Array,
  keyLength: number,
  options: object,
  callback: Callback
) => void

const realScrypt = nodeCrypto.scrypt

async function deriveWith(cpus: number | undefined, scrypt: Scrypt) {
  nodeCrypto.scrypt = scrypt as typeof realScrypt
  syncBuiltinESMExports()
  vi.resetModules()
  vi.stubGlobal(
    "navigator",
    cpus === undefined ? undefined : { hardwareConcurrency: cpus }
  )
  const { scryptDerive } = await import("../../src/lib/hash")
  return () =>
    scryptDerive("code", new Uint8Array(32), { ln: 10, r: 8, p: 1 }, 32)
}

async function peakOf(cpus: number | undefined, calls: number) {
  let active = 0
  let peak = 0
  const derive = await deriveWith(
    cpus,
    (_value, _salt, keyLength, _options, callback) => {
      active++
      peak = Math.max(peak, active)
      setTimeout(() => {
        active--
        callback(null, new Uint8Array(keyLength))
      }, 5)
    }
  )
  const keys = await Promise.all(Array.from({ length: calls }, derive))
  expect(keys).toHaveLength(calls)
  return peak
}

describe("scrypt concurrency", () => {
  afterEach(() => {
    nodeCrypto.scrypt = realScrypt
    syncBuiltinESMExports()
    vi.unstubAllGlobals()
  })

  it("runs no more hashes at once than there are CPUs", async () => {
    await expect(peakOf(2, 7)).resolves.toBe(2)
  })

  it("does not cap where the CPU count cannot be read", async () => {
    await expect(peakOf(undefined, 7)).resolves.toBe(7)
  })

  it("frees the slot when a hash fails", async () => {
    let calls = 0
    const derive = await deriveWith(
      1,
      (_value, _salt, keyLength, _options, callback) => {
        const failing = calls++ === 0
        setTimeout(
          () =>
            failing
              ? callback(new Error("out of memory"))
              : callback(null, new Uint8Array(keyLength)),
          1
        )
      }
    )
    const [first, second] = await Promise.allSettled([derive(), derive()])
    expect(calls).toBe(2)
    expect(first.status).toBe("rejected")
    expect(second.status).toBe("fulfilled")
  })
})
