import nodeCrypto, { scryptSync } from "node:crypto"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { HashOptions } from "../../src/core/auth-options"
import { hasBuiltinArgon2id, toHex } from "../../src/lib/hash"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode } from "../helpers/flows"
import { action, errorCodeOf, readSetCookies } from "../helpers/request"
import { required } from "../helpers/required"
import type { Argon2idInput } from "../helpers/stand-in-argon2id"
import { standInArgon2id } from "../helpers/stand-in-argon2id"

const EMAIL = "ada@example.com"
const SIGN_IN_COOKIE = "__Host-auth-ts.sign-in"

afterEach(() => {
  vi.restoreAllMocks()
})

const post = (server: TestServer, name: string, values: object) =>
  server.auth.handler(action(name, values))

async function sendCode(server: TestServer) {
  await post(server, "start_email_code_signin", { email: EMAIL })
  const [flow] = server.db.rows("verifications")

  return {
    code: required(server.sentCodes.at(-1), "sent code").code,
    hash: required(flow?.codeHash, "code hash"),
    salt: Uint8Array.from(
      Buffer.from(required(flow?.codeSalt, "code salt"), "hex")
    )
  }
}

const verify = async (server: TestServer, code: string) => {
  const response = await post(server, "verify_email_code_signin_email_code", {
    code
  })

  return [response.status, await errorCodeOf(response)]
}

const argon2idInput = (
  code: string,
  nonce: Uint8Array,
  memory = 16384
): Argon2idInput => ({
  message: new TextEncoder().encode(code),
  nonce,
  memory,
  passes: 3,
  parallelism: 1,
  tagLength: 32
})

describe("a code under the hash setting", () => {
  it("is stored under scrypt at cost 12 by default, as bare hex", async () => {
    const server = await createTestServer()
    const { code, hash, salt } = await sendCode(server)

    expect(salt).toHaveLength(32)
    expect(hash).toBe(
      toHex(scryptSync(code, salt, 32, { N: 4096, r: 8, p: 1 }))
    )
    expect(await verify(server, "22222222")).toEqual([
      401,
      "incorrect_email_code"
    ])
    expect((await verify(server, code))[0]).toBe(200)
  })

  it("follows the configured scrypt cost", async () => {
    const server = await createTestServer({ hash: { cost: 13 } })
    const { code, hash, salt } = await sendCode(server)

    expect(hash).toBe(
      toHex(scryptSync(code, salt, 32, { N: 8192, r: 8, p: 1 }))
    )
    expect((await verify(server, code))[0]).toBe(200)
  })

  it("is hashed by a supplied Argon2id function, at the configured parameters", async () => {
    const argon2id = vi.fn(standInArgon2id)
    const server = await createTestServer({
      hash: { algorithm: "argon2id", memory: 32768, argon2id }
    })
    const { code, hash, salt } = await sendCode(server)

    expect(hash).toBe(toHex(standInArgon2id(argon2idInput(code, salt, 32768))))
    expect(argon2id.mock.calls.at(-1)).toEqual([
      argon2idInput(code, salt, 32768)
    ])
    expect(await verify(server, "22222222")).toEqual([
      401,
      "incorrect_email_code"
    ])
    expect((await verify(server, code))[0]).toBe(200)
  })

  it.runIf(hasBuiltinArgon2id())(
    "is hashed by the built-in Argon2id at 16 MiB, 3 passes and 1 thread",
    async () => {
      const server = await createTestServer({ hash: { algorithm: "argon2id" } })
      const { code, hash, salt } = await sendCode(server)

      expect(hash).toBe(
        toHex(nodeCrypto.argon2Sync("argon2id", argon2idInput(code, salt)))
      )
      expect(await verify(server, "22222222")).toEqual([
        401,
        "incorrect_email_code"
      ])
      expect((await verify(server, code))[0]).toBe(200)
      expect((await signInWithCode(server)).response.status).toBe(200)
    },
    30_000
  )

  it.each<[string, HashOptions, HashOptions]>([
    ["a higher cost", {}, { cost: 13 }],
    [
      "another algorithm",
      {},
      { algorithm: "argon2id", argon2id: standInArgon2id }
    ],
    [
      "more memory",
      { algorithm: "argon2id", argon2id: standInArgon2id },
      { algorithm: "argon2id", memory: 32768, argon2id: standInArgon2id }
    ]
  ])("fails once the setting has %s", async (_, before, after) => {
    const database = createMemoryDatabase()
    const issuing = await createTestServer({ database, hash: before })
    const sent = await post(issuing, "start_email_code_signin", {
      email: EMAIL
    })
    const { code } = required(issuing.sentCodes.at(-1), "sent code")
    const cookies = {
      [SIGN_IN_COOKIE]: required(
        readSetCookies(sent).get(SIGN_IN_COOKIE),
        "flow cookie"
      ).value
    }
    const server = await createTestServer({ database, hash: after })

    const response = await server.auth.handler(
      action("verify_email_code_signin_email_code", { code }, { cookies })
    )

    expect([response.status, await errorCodeOf(response)]).toEqual([
      401,
      "incorrect_email_code"
    ])
    expect((await verify(issuing, code))[0]).toBe(200)
  })
})
