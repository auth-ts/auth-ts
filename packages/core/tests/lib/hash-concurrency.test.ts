import nodeCrypto from "node:crypto"
import { syncBuiltinESMExports } from "node:module"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthConfig } from "../../src/core/auth-config"
import type { Argon2idInput } from "../helpers/stand-in-argon2id"
import { standInArgon2id } from "../helpers/stand-in-argon2id"

type Callback = (error: Error | null, key?: Uint8Array) => void
type Scrypt = (
  value: Uint8Array,
  salt: Uint8Array,
  keyLength: number,
  options: object,
  callback: Callback
) => void
type Argon2 = (
  algorithm: string,
  parameters: Argon2idInput,
  callback: Callback
) => void

const SCRYPT = { algorithm: "scrypt", cost: 12 } as const
const ARGON2ID = { algorithm: "argon2id", memory: 16384 } as const
const realScrypt = nodeCrypto.scrypt
const realArgon2 = nodeCrypto.argon2

async function deriveWith(
  cpus: number | undefined,
  hash: AuthConfig["hash"],
  builtins: { scrypt?: Scrypt; argon2?: Argon2 } = {}
) {
  if (builtins.scrypt) nodeCrypto.scrypt = builtins.scrypt as typeof realScrypt
  if (builtins.argon2) nodeCrypto.argon2 = builtins.argon2 as typeof realArgon2
  syncBuiltinESMExports()
  vi.resetModules()
  vi.stubGlobal(
    "navigator",
    cpus === undefined ? undefined : { hardwareConcurrency: cpus }
  )
  const { hashCode } = await import("../../src/lib/hash")
  return () => hashCode(hash, "code", new Uint8Array(32))
}

function counter() {
  const count = { active: 0, peak: 0 }
  const during = <Result>(result: () => Result) => {
    count.active++
    count.peak = Math.max(count.peak, count.active)
    return new Promise<Result>((resolve) => {
      setTimeout(() => {
        count.active--
        resolve(result())
      }, 5)
    })
  }

  return { count, during }
}

async function peakOf(cpus: number | undefined, calls: number) {
  const { count, during } = counter()
  const derive = await deriveWith(cpus, SCRYPT, {
    scrypt: (_value, _salt, keyLength, _options, callback) => {
      during(() => callback(null, new Uint8Array(keyLength)))
    }
  })
  const keys = await Promise.all(Array.from({ length: calls }, derive))
  expect(keys).toHaveLength(calls)
  return count.peak
}

describe("hash concurrency", () => {
  afterEach(() => {
    nodeCrypto.scrypt = realScrypt
    nodeCrypto.argon2 = realArgon2
    syncBuiltinESMExports()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("runs no more hashes at once than there are CPUs", async () => {
    await expect(peakOf(2, 7)).resolves.toBe(2)
  })

  it("caps at the runtime's CPU count where navigator is missing", async () => {
    const getBuiltinModule = process.getBuiltinModule
    vi.spyOn(process, "getBuiltinModule").mockImplementation(((id: string) =>
      id === "node:os"
        ? { availableParallelism: () => 3 }
        : getBuiltinModule(id)) as typeof process.getBuiltinModule)

    await expect(peakOf(undefined, 7)).resolves.toBe(3)
  })

  it("caps at the runtime's CPU count where navigator has none", async () => {
    vi.spyOn(process, "getBuiltinModule").mockImplementation((() => ({
      availableParallelism: () => 2
    })) as unknown as typeof process.getBuiltinModule)
    const { count, during } = counter()
    nodeCrypto.scrypt = ((_value, _salt, keyLength, _options, callback) => {
      during(() => callback(null, new Uint8Array(keyLength)))
    }) as Scrypt as typeof realScrypt
    syncBuiltinESMExports()
    vi.resetModules()
    vi.stubGlobal("navigator", {})
    const { hashCode } = await import("../../src/lib/hash")

    await Promise.all(
      Array.from({ length: 7 }, () =>
        hashCode(SCRYPT, "code", new Uint8Array(32))
      )
    )
    expect(count.peak).toBe(2)
  })

  it("runs one hash at a time where no CPU count can be read", async () => {
    vi.spyOn(process, "getBuiltinModule").mockImplementation(() => {
      throw new TypeError("process.getBuiltinModule is not a function")
    })

    await expect(peakOf(undefined, 7)).resolves.toBe(1)
  })

  it("never runs uncapped, whatever the runtime reports", async () => {
    vi.stubGlobal("navigator", undefined)
    vi.resetModules()
    const os = process.getBuiltinModule("node:os")
    const { hashCode } = await import("../../src/lib/hash")
    const { count, during } = counter()
    nodeCrypto.scrypt = ((_value, _salt, keyLength, _options, callback) => {
      during(() => callback(null, new Uint8Array(keyLength)))
    }) as Scrypt as typeof realScrypt
    syncBuiltinESMExports()

    await Promise.all(
      Array.from({ length: os.availableParallelism() + 3 }, () =>
        hashCode(SCRYPT, "code", new Uint8Array(32))
      )
    )
    expect(count.peak).toBe(os.availableParallelism())
  })

  it("frees the slot when a hash fails", async () => {
    let calls = 0
    const derive = await deriveWith(1, SCRYPT, {
      scrypt: (_value, _salt, keyLength, _options, callback) => {
        const failing = calls++ === 0
        setTimeout(
          () =>
            failing
              ? callback(new Error("out of memory"))
              : callback(null, new Uint8Array(keyLength)),
          1
        )
      }
    })
    const [first, second] = await Promise.allSettled([derive(), derive()])
    expect(calls).toBe(2)
    expect(first.status).toBe("rejected")
    expect(second.status).toBe("fulfilled")
  })

  it("caps the built-in Argon2id the same way", async () => {
    const { count, during } = counter()
    const derive = await deriveWith(2, ARGON2ID, {
      argon2: (_algorithm, { tagLength }, callback) => {
        during(() => callback(null, new Uint8Array(tagLength)))
      }
    })

    expect(await Promise.all(Array.from({ length: 7 }, derive))).toHaveLength(7)
    expect(count.peak).toBe(2)
  })

  it("caps a supplied Argon2id function, its check included", async () => {
    const { count, during } = counter()
    const argon2id = vi.fn((input: Argon2idInput) =>
      during(() => standInArgon2id(input))
    )
    const derive = await deriveWith(2, { ...ARGON2ID, argon2id })

    expect(await Promise.all(Array.from({ length: 7 }, derive))).toHaveLength(7)
    expect(count.peak).toBe(2)
    expect(argon2id.mock.calls.length).toBeGreaterThan(7)
  })

  it("shares one cap between scrypt and a supplied function", async () => {
    const { count, during } = counter()
    const argon2id = (input: Argon2idInput) =>
      during(() => standInArgon2id(input))
    const scrypt: Scrypt = (_value, _salt, keyLength, _options, callback) => {
      during(() => callback(null, new Uint8Array(keyLength)))
    }
    const derive = await deriveWith(2, { ...ARGON2ID, argon2id }, { scrypt })
    const { hashCode } = await import("../../src/lib/hash")

    await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        index % 2
          ? derive()
          : hashCode({ ...ARGON2ID, argon2id }, "code", new Uint8Array(32), {
              algorithm: "scrypt",
              cost: 12
            })
      )
    )
    expect(count.peak).toBe(2)
  })

  it("frees the slot when a supplied function fails", async () => {
    let calls = 0
    const derive = await deriveWith(1, {
      ...ARGON2ID,
      argon2id: (input) => {
        if (calls++ === 0) throw new Error("out of memory")
        return standInArgon2id(input)
      }
    })
    const [first, second] = await Promise.allSettled([derive(), derive()])

    expect(first.status).toBe("rejected")
    expect(second.status).toBe("fulfilled")
  })
})
