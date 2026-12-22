import type * as NodeCrypto from "node:crypto"
import { vi } from "vitest"

// Hashing at full cost took most of the test time. hashing.test.ts checks the real settings.
vi.mock("node:crypto", async (importOriginal) => {
  const nodeCrypto = await importOriginal<typeof NodeCrypto>()

  return {
    ...nodeCrypto,
    argon2: ((algorithm, parameters, callback) =>
      nodeCrypto.argon2(
        algorithm,
        { ...parameters, memory: 8, passes: 1 },
        callback
      )) satisfies typeof NodeCrypto.argon2
  }
})
