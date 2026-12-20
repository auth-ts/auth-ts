import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthTable, AuthWrite } from "../../src/core/auth-database"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { generateTestKeys } from "../helpers/generate-test-keys"
import { action, errorCodeOf, valuesOf } from "../helpers/request"
import { required } from "../helpers/required"

afterEach(() => {
  vi.restoreAllMocks()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"
const NEW_PASSWORD = "staple battery horse"
const BEARER = { "x-auth-transport": "bearer" }

const post = (
  server: TestServer,
  name: string,
  values: object = {},
  headers: Record<string, string> = BEARER
) => server.auth.handler(action(name, values, { headers }))

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

const errorOf = async (response: Response) =>
  [response.status, await errorCodeOf(response)] as const

const signIn = (server: TestServer, password: string) =>
  post(server, "sign_in", { email: EMAIL, password })

const storedHash = (server: TestServer) =>
  required(
    server.db.rows("identities").find((row) => row.provider === "password"),
    "password row"
  ).passwordHash

const resets = (server: TestServer) =>
  server.db
    .rows("verifications")
    .filter((row) => row.verifyingAction === "password_reset")

function failOnce(
  db: MemoryDatabase,
  method: "update" | "insert",
  table: AuthTable
) {
  const write = db[method].bind(db) as (input: unknown) => Promise<unknown>
  let failed = false
  vi.spyOn(db, method as "update").mockImplementation((async (input: {
    table: AuthTable
  }) => {
    if (!failed && input.table === table) {
      failed = true
      throw new Error("connection reset")
    }
    return write(input)
  }) as never)
}

type Around = <T>(write: () => Promise<T>) => Promise<T>

const writesPassword = (writes: readonly AuthWrite[]) =>
  writes.some((write) =>
    Object.values(write).some(({ table }) => table === "identities")
  )

async function verifiedReset(transaction: boolean) {
  const { privateKeyPem } = await generateTestKeys("ES256")
  const claims = { failing: false }
  const database = createMemoryDatabase({ transaction })
  const commit = database.transaction?.bind(database)
  const passwordWrite: { failing: boolean; around?: Around } = {
    failing: false
  }
  if (commit) {
    database.transaction = async (writes) => {
      if (passwordWrite.failing && writesPassword(writes)) {
        passwordWrite.failing = false
        throw new Error("connection reset")
      }
      const { around } = passwordWrite
      if (around && writesPassword(writes)) {
        passwordWrite.around = undefined
        return around(() => commit(writes))
      }
      return commit(writes)
    }
  }
  const server = await createTestServer({
    database,
    password: { verifyPasswordStrength: () => true },
    rateLimit: { passwords: { capacity: 100, refill: "1m" } },
    jwt: {
      privateKey: privateKeyPem,
      claims: async () => {
        if (claims.failing) {
          claims.failing = false
          throw new Error("claims unavailable")
        }
        return {}
      }
    }
  })
  await post(server, "start_email_code_signin", { email: EMAIL }, {})
  await post(
    server,
    "verify_email_code_signin_email_code",
    { code: lastCode(server) },
    {}
  )
  expect(
    (await post(server, "set_signup_password", { password: PASSWORD }, {}))
      .status
  ).toBe(200)
  expect((await signIn(server, PASSWORD)).status).toBe(200)
  expect(server.db.sessions()).toHaveLength(2)
  const started = await post(server, "start_password_reset", {
    email: EMAIL
  })
  const { passwordResetSessionToken } = await valuesOf<{
    passwordResetSessionToken: string
  }>(started)
  expect(
    (
      await post(server, "verify_password_reset_email_code", {
        code: lastCode(server),
        passwordResetSessionToken
      })
    ).status
  ).toBe(200)
  const set = (newPassword: string) =>
    post(server, "set_password_reset_new_password", {
      newPassword,
      passwordResetSessionToken
    })

  const failPasswordWrite = () => {
    if (commit) passwordWrite.failing = true
    else failOnce(server.db, "update", "identities")
  }

  const aroundPasswordWrite = (around: Around) => {
    if (commit) {
      passwordWrite.around = around
      return
    }
    const write = server.db.update.bind(server.db) as (
      query: unknown
    ) => Promise<unknown>
    let armed = true
    vi.spyOn(server.db, "update").mockImplementation((async (query: {
      table: AuthTable
    }) => {
      if (!armed || query.table !== "identities") return write(query)
      armed = false
      return around(() => write(query))
    }) as never)
  }

  return { server, claims, set, failPasswordWrite, aroundPasswordWrite }
}

describe.each([true, false])(
  "a reset that fails after its claim (transaction: %s)",
  (transaction) => {
    it.each(["account update", "password write"] as const)(
      "keeps the password and needs a new reset after the %s fails",
      async (step) => {
        const { server, set, failPasswordWrite } =
          await verifiedReset(transaction)
        const replaced = storedHash(server)
        if (step === "password write") failPasswordWrite()
        else failOnce(server.db, "update", "users")

        expect((await set(NEW_PASSWORD)).status).toBe(500)

        expect(storedHash(server)).toBe(replaced)
        expect(resets(server)).toEqual([])
        await new Promise((resolve) => setTimeout(resolve, 10))
        expect(server.sentPasswordUpdates).toEqual([])
        expect(await errorOf(await set(NEW_PASSWORD))).toEqual([
          401,
          "invalid_password_reset_session_token"
        ])
        expect((await signIn(server, PASSWORD)).status).toBe(200)
      }
    )

    it("keeps the new password when signing in fails", async () => {
      const { server, claims, set } = await verifiedReset(transaction)
      const replaced = storedHash(server)
      claims.failing = true

      expect((await set(NEW_PASSWORD)).status).toBe(500)

      expect(storedHash(server)).not.toBe(replaced)
      expect(server.db.sessions()).toEqual([])
      expect(server.db.rows("verifications")).toEqual([])
      await vi.waitFor(() => expect(server.sentPasswordUpdates).toHaveLength(1))
      expect(await errorOf(await set(NEW_PASSWORD))).toEqual([
        401,
        "invalid_password_reset_session_token"
      ])
      expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
    })

    it("keeps the reset closed after a competing change", async () => {
      const { server, set, aroundPasswordWrite } =
        await verifiedReset(transaction)
      const competing = "scrypt$14$competing"
      aroundPasswordWrite(async (write) => {
        await server.db.update({
          table: "identities",
          where: { provider: { eq: "password" } },
          values: { passwordHash: competing }
        })
        return write()
      })

      expect(await errorOf(await set(NEW_PASSWORD))).toEqual([409, "conflict"])

      expect(storedHash(server)).toBe(competing)
      expect(resets(server)).toEqual([])
      expect(server.db.sessions()).not.toContainEqual(
        expect.objectContaining({ amr: ["otp"] })
      )
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(server.sentPasswordUpdates).toEqual([])
    })
  }
)
