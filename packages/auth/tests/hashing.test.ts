import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import type * as NodeCrypto from "node:crypto"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { argon2Wasm } from "../src/argon2_wasm"

const salt = Uint8Array.from({ length: 32 }, (_, index) => index)

beforeEach(() => {
  vi.doUnmock("node:crypto")
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

async function hash(passwords: string[]): Promise<string[]> {
  vi.resetModules()
  const { argon2idKey } = await import("../src/hashing")
  const hashes = await Promise.all(passwords.map((password) => argon2idKey(password, salt)))
  return hashes.map((bytes) => Buffer.from(bytes).toString("hex"))
}

test("Argon2 gives the same hash natively, in WebAssembly and in JavaScript", async () => {
  const passwords = ["correct horse battery", "~".repeat(100), "a"]
  const instantiate = vi.spyOn(WebAssembly, "Instance")
  const native = await hash(passwords)
  const { argon2 } = await vi.importActual<Partial<typeof NodeCrypto>>("node:crypto")

  // Node 24.6 has no built-in Argon2.
  if (argon2 !== undefined) {
    expect(instantiate).not.toHaveBeenCalled()
  }

  instantiate.mockClear()
  expect(new Set(native).size).toBe(3)

  // Argon2id with 16 MiB, 3 iterations and 1 thread, as in his book.
  expect(native[0]).toBe("7fcefdc02cd8fdc115d806a07a9f6c87319bf02c855283d04d92e76513ef56e1")

  vi.doMock("node:crypto", () => ({}))
  expect(await hash(passwords)).toEqual(native)
  expect(instantiate).toHaveBeenCalled()

  instantiate.mockClear()

  vi.stubGlobal("WebAssembly", {
    Module: class {
      constructor() {
        throw new Error("WebAssembly is turned off")
      }
    }
  })

  expect(await hash(passwords)).toEqual(native)
  expect(instantiate).not.toHaveBeenCalled()
})

test("embedded argon2Wasm is valid WebAssembly and matches installed @phi-ag/argon2", async () => {
  const embeddedBytes = Buffer.from(argon2Wasm, "base64")
  expect(WebAssembly.validate(embeddedBytes)).toBe(true)

  const require = createRequire(import.meta.url)
  const installedBytes = await readFile(require.resolve("@phi-ag/argon2/argon2.wasm"))

  const embeddedHash = createHash("sha256").update(embeddedBytes).digest("hex")
  const installedHash = createHash("sha256").update(installedBytes).digest("hex")

  expect(embeddedHash).toBe(installedHash)
})
