import type * as NodeCrypto from "node:crypto"
import { vi } from "vitest"
import type * as PhoneCode from "../../src/phone_code"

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

// Random codes can be the same twice. contact_verification.test.ts checks the real ones.
let codeCount = 0

vi.mock("../../src/email_address_verification", () => ({
  generateEmailAddressVerificationCode: () => String(++codeCount).padStart(8, "0")
}))

vi.mock("../../src/phone_code", async (importOriginal) => ({
  ...(await importOriginal<typeof PhoneCode>()),
  generatePhoneCode: () => String(++codeCount).padStart(6, "0")
}))
