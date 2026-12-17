import nodeCrypto, { scryptSync } from "node:crypto"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AuthConfigError } from "../../src/http/auth-config-error"
import {
  constantTimeEqual,
  generateHashingSalt,
  hasBuiltinArgon2id,
  hashCode,
  hexToBytes,
  toHex
} from "../../src/lib/hash"
import type { Argon2idInput } from "../helpers/stand-in-argon2id"
import {
  KNOWN_INPUT,
  KNOWN_TAG,
  standInArgon2id
} from "../helpers/stand-in-argon2id"

const SCRYPT = { algorithm: "scrypt", cost: 12 } as const
const ARGON2ID = { algorithm: "argon2id", memory: 16384, passes: 3 } as const
const builtin = hasBuiltinArgon2id()

afterEach(() => {
  vi.restoreAllMocks()
})

describe("hashCode with scrypt", () => {
  it("matches scrypt at N=4096, r=8, p=1 with a 32-byte key", async () => {
    const salt = new Uint8Array(32).fill(7)
    const expected = scryptSync("ABCD2345", salt, 32, { N: 4096, r: 8, p: 1 })
    await expect(hashCode(SCRYPT, "ABCD2345", salt)).resolves.toEqual(
      new Uint8Array(expected)
    )
  })

  it("follows the configured cost", async () => {
    const salt = new Uint8Array(32).fill(7)
    const expected = scryptSync("ABCD2345", salt, 32, { N: 8192, r: 8, p: 1 })
    await expect(
      hashCode({ algorithm: "scrypt", cost: 13 }, "ABCD2345", salt)
    ).resolves.toEqual(new Uint8Array(expected))
  })

  it("hashes at the parameters given, over the configured ones", async () => {
    const salt = new Uint8Array(32).fill(7)
    const expected = scryptSync("ABCD2345", salt, 32, { N: 8192, r: 8, p: 1 })
    await expect(
      hashCode({ ...ARGON2ID, argon2id: standInArgon2id }, "ABCD2345", salt, {
        algorithm: "scrypt",
        cost: 13
      })
    ).resolves.toEqual(new Uint8Array(expected))
  })

  it("depends on the code and on the salt", async () => {
    const salt = generateHashingSalt()
    const hash = await hashCode(SCRYPT, "ABCD2345", salt)
    expect(hash).toHaveLength(32)
    expect(await hashCode(SCRYPT, "ABCD2346", salt)).not.toEqual(hash)
    expect(
      await hashCode(SCRYPT, "ABCD2345", generateHashingSalt())
    ).not.toEqual(hash)
  })

  it("draws a fresh 32-byte salt each time", () => {
    const first = generateHashingSalt()
    expect(first).toHaveLength(32)
    expect(generateHashingSalt()).not.toEqual(first)
  })
})

describe.runIf(builtin)("hashCode with the built-in Argon2id", () => {
  const derive = (input: Argon2idInput) =>
    new Uint8Array(nodeCrypto.argon2Sync("argon2id", input))

  it("matches 16 MiB, 3 passes, 1 thread with a 32-byte tag", async () => {
    const salt = new Uint8Array(32).fill(7)
    const hash = await hashCode(ARGON2ID, "ABCD2345", salt)

    expect(hash).toEqual(
      derive({
        message: new TextEncoder().encode("ABCD2345"),
        nonce: salt,
        memory: 16384,
        passes: 3,
        parallelism: 1,
        tagLength: 32
      })
    )
    expect(await hashCode(ARGON2ID, "ABCD2346", salt)).not.toEqual(hash)
    expect(
      await hashCode(ARGON2ID, "ABCD2345", generateHashingSalt())
    ).not.toEqual(hash)
  })

  it("follows the configured memory and passes", async () => {
    const salt = new Uint8Array(32).fill(7)

    await expect(
      hashCode(
        { algorithm: "argon2id", memory: 32768, passes: 4 },
        "ABCD2345",
        salt
      )
    ).resolves.toEqual(
      derive({
        message: new TextEncoder().encode("ABCD2345"),
        nonce: salt,
        memory: 32768,
        passes: 4,
        parallelism: 1,
        tagLength: 32
      })
    )
  })

  it("computes stored Argon2id parameters while scrypt is configured", async () => {
    const salt = new Uint8Array(32).fill(7)

    expect(await hashCode(SCRYPT, "ABCD2345", salt, ARGON2ID)).toEqual(
      await hashCode(ARGON2ID, "ABCD2345", salt)
    )
  })

  it("has the known answer the supplied function is checked against", () => {
    expect(toHex(derive(KNOWN_INPUT))).toBe(KNOWN_TAG)
  })

  it("takes node:crypto's own function as the supplied one", async () => {
    const salt = new Uint8Array(32).fill(7)

    expect(
      await hashCode(
        {
          ...ARGON2ID,
          argon2id: (parameters) =>
            nodeCrypto.argon2Sync("argon2id", parameters)
        },
        "ABCD2345",
        salt
      )
    ).toEqual(await hashCode(ARGON2ID, "ABCD2345", salt))
  })

  it("refuses a supplied function that swaps memory and passes", async () => {
    await expect(
      hashCode(
        {
          ...ARGON2ID,
          argon2id: ({ memory, passes, ...rest }) =>
            derive({ ...rest, memory: passes * 8, passes: memory })
        },
        "ABCD2345",
        generateHashingSalt()
      )
    ).rejects.toThrow(/hash\.argon2id returned the wrong hash/)
  })
})

describe("hashCode with a supplied Argon2id function", () => {
  it("hands it node:crypto's parameter object, and uses its answer", async () => {
    const argon2id = vi.fn(standInArgon2id)
    const salt = new Uint8Array(32).fill(7)
    const input = {
      message: new TextEncoder().encode("ABCD2345"),
      nonce: salt,
      memory: 16384,
      passes: 3,
      parallelism: 1,
      tagLength: 32
    }

    expect(await hashCode({ ...ARGON2ID, argon2id }, "ABCD2345", salt)).toEqual(
      standInArgon2id(input)
    )
    expect(argon2id.mock.calls.at(-1)).toEqual([input])
  })

  it("computes stored Argon2id parameters while scrypt is configured", async () => {
    const argon2id = vi.fn(standInArgon2id)
    const salt = new Uint8Array(32).fill(7)

    expect(
      await hashCode({ ...SCRYPT, argon2id }, "ABCD2345", salt, {
        algorithm: "argon2id",
        memory: 65536,
        passes: 4
      })
    ).toEqual(
      standInArgon2id({
        message: new TextEncoder().encode("ABCD2345"),
        nonce: salt,
        memory: 65536,
        passes: 4,
        parallelism: 1,
        tagLength: 32
      })
    )
  })

  it("leaves it alone for a scrypt hash", async () => {
    const argon2id = vi.fn(standInArgon2id)

    await hashCode({ ...SCRYPT, argon2id }, "ABCD2345", generateHashingSalt())
    expect(argon2id).not.toHaveBeenCalled()
  })

  it("checks it once, at first use, against the known answer", async () => {
    const argon2id = vi.fn(standInArgon2id)
    const hash = { ...ARGON2ID, argon2id }

    await hashCode(hash, "ABCD2345", generateHashingSalt())
    expect(argon2id.mock.calls.map(([{ memory }]) => memory)).toEqual([
      32, 16384
    ])
    expect(argon2id.mock.calls[0]).toEqual([KNOWN_INPUT])

    await hashCode(hash, "ABCD2345", generateHashingSalt())
    await hashCode({ ...SCRYPT, argon2id }, "ABCD2345", new Uint8Array(32), {
      algorithm: "argon2id",
      memory: 16384,
      passes: 3
    })
    expect(argon2id).toHaveBeenCalledTimes(4)
  })

  it.each([
    ["another digest", () => new Uint8Array(32).fill(1)],
    ["a short tag", () => hexToBytes(KNOWN_TAG).slice(0, 16)],
    ["nothing", () => undefined as unknown as Uint8Array],
    ["the tag as text", () => KNOWN_TAG as unknown as Uint8Array]
  ])("refuses one that returns %s, every time", async (_, wrong) => {
    const argon2id = vi.fn(wrong)
    const hash = { ...ARGON2ID, argon2id }

    for (let attempt = 0; attempt < 2; attempt++) {
      const failed = hashCode(hash, "ABCD2345", generateHashingSalt())
      await expect(failed).rejects.toThrow(AuthConfigError)
      await expect(failed).rejects.toThrow(
        /hash\.argon2id returned the wrong hash for a known input/
      )
    }
    expect(argon2id.mock.calls).toEqual([[KNOWN_INPUT], [KNOWN_INPUT]])
  })

  it("lets its own error through", async () => {
    await expect(
      hashCode(
        {
          ...ARGON2ID,
          argon2id: () => Promise.reject(new Error("out of memory"))
        },
        "ABCD2345",
        generateHashingSalt()
      )
    ).rejects.toThrow("out of memory")
  })
})

describe("hasBuiltinArgon2id", () => {
  it("matches what node:crypto has here", () => {
    expect(builtin).toBe(typeof nodeCrypto.argon2Sync === "function")
  })

  it("is false where node:crypto has no argon2Sync", () => {
    vi.spyOn(process, "getBuiltinModule").mockReturnValue({})

    expect(hasBuiltinArgon2id()).toBe(false)
  })

  it("is false where argon2Sync is there and throws", () => {
    const argon2Sync = vi.fn(() => {
      throw new Error("ERR_CRYPTO_ARGON2_NOT_SUPPORTED")
    })
    vi.spyOn(process, "getBuiltinModule").mockReturnValue({ argon2Sync })

    expect(hasBuiltinArgon2id()).toBe(false)
    expect(argon2Sync).toHaveBeenCalledTimes(1)
  })

  it("is false where the module cannot be read", () => {
    vi.spyOn(process, "getBuiltinModule").mockImplementation(() => {
      throw new TypeError("process.getBuiltinModule is not a function")
    })

    expect(hasBuiltinArgon2id()).toBe(false)
  })
})

describe("constantTimeEqual", () => {
  it("compares equal and unequal digests correctly", () => {
    const bytes = (...values: number[]) => Uint8Array.from(values)
    expect(constantTimeEqual(bytes(1, 2, 3), bytes(1, 2, 3))).toBe(true)
    expect(constantTimeEqual(bytes(1, 2, 3), bytes(1, 2, 4))).toBe(false)
    expect(constantTimeEqual(bytes(1, 2, 3), bytes(1, 2, 3, 0))).toBe(false)
    expect(constantTimeEqual(bytes(), bytes())).toBe(true)
  })
})

describe("hex", () => {
  it("round-trips bytes", () => {
    const bytes = crypto.getRandomValues(new Uint8Array(32))
    expect(toHex(bytes)).toMatch(/^[0-9a-f]{64}$/)
    expect(hexToBytes(toHex(bytes))).toEqual(bytes)
  })
})
