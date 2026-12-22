import { afterEach, beforeEach, expect, test, vi } from "vitest"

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
  expect(instantiate).not.toHaveBeenCalled()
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
