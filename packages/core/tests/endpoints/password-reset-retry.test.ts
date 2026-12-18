import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthTable, AuthWrite } from "../../src/core/auth-database"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { generateTestKeys } from "../helpers/generate-test-keys"
import { request } from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser } from "../helpers/rows"

afterEach(() => {
  vi.restoreAllMocks()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"
const NEW_PASSWORD = "staple battery horse"
const OTHER_PASSWORD = "battery staple correct"
const BEARER = { "x-auth-transport": "bearer" }

const post = (
  server: TestServer,
  path: string,
  body: unknown = {},
  headers: Record<string, string> = BEARER
) => server.auth.handler(request("POST", `/api/auth${path}`, { body, headers }))

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

const errorOf = async (response: Response) =>
  [
    response.status,
    ((await response.json()) as { code?: string }).code
  ] as const

const signIn = (server: TestServer, password: string) =>
  post(server, "/sign-in/password", { emailAddress: EMAIL, password })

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

const loseReply: Around = async (write) => {
  await write()
  throw new Error("connection reset")
}

const writesPassword = (writes: readonly AuthWrite[]) =>
  writes.some((write) =>
    Object.values(write).some(({ table }) => table === "identities")
  )

async function verifiedReset(transaction: boolean, firstPassword = false) {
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
  if (firstPassword) await insertUser(server.db, { emailAddress: EMAIL })
  await post(server, "/sign-in/send-code", { emailAddress: EMAIL }, {})
  let signedIn = await post(
    server,
    "/sign-in/code",
    { code: lastCode(server) },
    {}
  )
  if (!firstPassword) {
    expect(
      (await post(server, "/sign-in/set-password", { password: PASSWORD }, {}))
        .status
    ).toBe(200)
    signedIn = await signIn(server, PASSWORD)
  }
  expect(signedIn.status).toBe(200)
  const { token } = (await signedIn.json()) as { token: string }
  expect(server.db.sessions()).toHaveLength(firstPassword ? 1 : 2)
  const started = await post(server, "/reset-password/start", {
    emailAddress: EMAIL
  })
  const { passwordResetSessionToken } = (await started.json()) as {
    passwordResetSessionToken: string
  }
  expect(
    (
      await post(server, "/reset-password/verify", {
        code: lastCode(server),
        passwordResetSessionToken
      })
    ).status
  ).toBe(204)
  const set = (newPassword: string) =>
    post(server, "/reset-password/set-new-password", {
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
    const method = firstPassword ? "insert" : "update"
    const write = server.db[method].bind(server.db) as (
      query: unknown
    ) => Promise<unknown>
    let armed = true
    vi.spyOn(server.db, method as "update").mockImplementation((async (query: {
      table: AuthTable
    }) => {
      if (!armed || query.table !== "identities") return write(query)
      armed = false
      return around(() => write(query))
    }) as never)
  }

  return { server, token, claims, set, failPasswordWrite, aroundPasswordWrite }
}

describe.each([true, false])(
  "a reset whose sign-in fails after the password is set (transaction: %s)",
  (transaction) => {
    it("finishes on a retry with the same password", async () => {
      const { server, claims, set } = await verifiedReset(transaction)
      const replaced = storedHash(server)

      claims.failing = true
      expect((await set(NEW_PASSWORD)).status).toBe(500)

      const written = storedHash(server)
      expect(written).not.toBe(replaced)
      expect(server.db.sessions()).toEqual([])
      await vi.waitFor(() => expect(server.sentPasswordUpdates).toHaveLength(1))

      expect(await errorOf(await set(OTHER_PASSWORD))).toEqual([
        401,
        "invalidCode"
      ])
      expect(storedHash(server)).toBe(written)

      const retried = await set(NEW_PASSWORD)
      expect(retried.status).toBe(200)
      expect(await retried.json()).toMatchObject({
        token: expect.any(String),
        sessionToken: expect.any(String)
      })
      expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
      expect(server.db.rows("verifications")).toEqual([])
      expect(storedHash(server)).toBe(written)
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(server.sentPasswordUpdates).toHaveLength(1)

      expect(await errorOf(await set(NEW_PASSWORD))).toEqual([
        401,
        "invalidCode"
      ])
      expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
      expect(await errorOf(await signIn(server, PASSWORD))).toEqual([
        401,
        "incorrectPassword"
      ])
    })

    it("finishes again after a retry's sign-in also fails", async () => {
      const { server, claims, set } = await verifiedReset(transaction)

      claims.failing = true
      expect((await set(NEW_PASSWORD)).status).toBe(500)
      claims.failing = true
      expect((await set(NEW_PASSWORD)).status).toBe(500)
      expect(server.db.sessions()).toEqual([])

      expect((await set(NEW_PASSWORD)).status).toBe(200)
      expect(server.db.sessions()).toHaveLength(1)
      expect(server.db.rows("verifications")).toEqual([])
    })

    it("signs in once from two retries at the same moment", async () => {
      const { server, claims, set } = await verifiedReset(transaction)
      claims.failing = true
      expect((await set(NEW_PASSWORD)).status).toBe(500)

      const responses = await Promise.all([
        set(NEW_PASSWORD),
        set(NEW_PASSWORD)
      ])

      expect(responses.map(({ status }) => status).sort()).toEqual([200, 401])
      const lost = required(
        responses.find(({ status }) => status === 401),
        "losing retry"
      )
      expect(await errorOf(lost)).toEqual([401, "invalidCode"])
      expect(server.db.sessions()).toHaveLength(1)
      expect(server.db.rows("verifications")).toEqual([])
    })

    it("refuses a retry that claims after another retry finished", async () => {
      const { server, claims, set } = await verifiedReset(transaction)
      claims.failing = true
      expect((await set(NEW_PASSWORD)).status).toBe(500)
      let answer = () => {}
      const answered = new Promise<void>((resolve) => {
        answer = resolve
      })
      const remove = server.db.delete.bind(server.db)
      let claimed = 0
      vi.spyOn(server.db, "delete").mockImplementation(async (query) => {
        if (
          query.table === "verifications" &&
          "identityVerified" in query.where
        ) {
          claimed += 1
          if (claimed === 2) await answered
        }
        return remove(query)
      })
      const retries = [set(NEW_PASSWORD), set(NEW_PASSWORD)]
      for (const retry of retries) void retry.then(answer)

      const [won, lost] = (await Promise.all(retries)).sort(
        (left, right) => left.status - right.status
      )

      expect(claimed).toBe(2)
      expect(required(won, "winning retry").status).toBe(200)
      expect(await errorOf(required(lost, "losing retry"))).toEqual([
        401,
        "invalidCode"
      ])
      expect(server.db.sessions()).toHaveLength(1)
      expect(server.db.rows("verifications")).toEqual([])
    })
  }
)

describe.each([true, false])(
  "a reset whose password write fails (transaction: %s)",
  (transaction) => {
    it.each(["account update", "password write"] as const)(
      "keeps the password and finishes on a retry after the %s fails",
      async (step) => {
        const { server, set, failPasswordWrite } =
          await verifiedReset(transaction)
        const replaced = storedHash(server)
        if (step === "password write") failPasswordWrite()
        else failOnce(server.db, "update", "users")

        expect((await set(NEW_PASSWORD)).status).toBe(500)

        expect(storedHash(server)).toBe(replaced)
        expect(resets(server)).toHaveLength(1)
        await new Promise((resolve) => setTimeout(resolve, 10))
        expect(server.sentPasswordUpdates).toEqual([])
        expect((await signIn(server, PASSWORD)).status).toBe(200)

        const retried = await set(NEW_PASSWORD)
        expect(retried.status).toBe(200)
        expect(storedHash(server)).not.toBe(replaced)
        expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
        expect(server.db.rows("verifications")).toEqual([])
        await vi.waitFor(() =>
          expect(server.sentPasswordUpdates).toHaveLength(1)
        )
        expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
        expect((await signIn(server, PASSWORD)).status).toBe(401)
      }
    )

    it("keeps the original expiry when it reopens the reset", async () => {
      const { server, set, failPasswordWrite } =
        await verifiedReset(transaction)
      const [before] = resets(server)
      failPasswordWrite()

      expect((await set(NEW_PASSWORD)).status).toBe(500)

      expect(resets(server)).toEqual([before])
    })

    it("leaves the password unchanged when it cannot reopen the reset", async () => {
      const { server, set, failPasswordWrite } =
        await verifiedReset(transaction)
      const replaced = storedHash(server)
      failPasswordWrite()
      failOnce(server.db, "insert", "verifications")

      expect((await set(NEW_PASSWORD)).status).toBe(500)

      expect(storedHash(server)).toBe(replaced)
      expect(resets(server)).toEqual([])
      expect(
        server.logCalls.filter(
          (call) => call.message === "password reset restore failed"
        )
      ).not.toEqual([])
      expect(await errorOf(await set(NEW_PASSWORD))).toEqual([
        401,
        "invalidCode"
      ])
      expect((await signIn(server, PASSWORD)).status).toBe(200)
      expect(
        (await post(server, "/reset-password/start", { emailAddress: EMAIL }))
          .status
      ).toBe(200)
    })
  }
)

describe.each([true, false])(
  "a reset whose password write commits but loses its reply (transaction: %s)",
  (transaction) => {
    it("signs in and notifies once", async () => {
      const { server, set, aroundPasswordWrite } =
        await verifiedReset(transaction)
      const replaced = storedHash(server)
      aroundPasswordWrite(loseReply)

      const response = await set(NEW_PASSWORD)

      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        token: expect.any(String),
        sessionToken: expect.any(String)
      })
      expect(storedHash(server)).not.toBe(replaced)
      expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
      expect(server.db.rows("verifications")).toEqual([])
      await vi.waitFor(() => expect(server.sentPasswordUpdates).toHaveLength(1))
      expect(await errorOf(await set(NEW_PASSWORD))).toEqual([
        401,
        "invalidCode"
      ])
      expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
      expect((await signIn(server, PASSWORD)).status).toBe(401)
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(server.sentPasswordUpdates).toHaveLength(1)
    })

    it("finishes on a retry when signing in also fails", async () => {
      const { server, claims, set, aroundPasswordWrite } =
        await verifiedReset(transaction)
      aroundPasswordWrite(loseReply)
      claims.failing = true

      expect((await set(NEW_PASSWORD)).status).toBe(500)
      expect(server.db.sessions()).toEqual([])

      expect((await set(NEW_PASSWORD)).status).toBe(200)
      expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
      expect(server.db.rows("verifications")).toEqual([])
      await vi.waitFor(() => expect(server.sentPasswordUpdates).toHaveLength(1))
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(server.sentPasswordUpdates).toHaveLength(1)
    })

    it("leaves things as they are when it cannot read the password back", async () => {
      const { server, set, aroundPasswordWrite } =
        await verifiedReset(transaction)
      const replaced = storedHash(server)
      const select = server.db.select.bind(server.db)
      aroundPasswordWrite(async (write) => {
        await write()
        vi.spyOn(server.db, "select").mockImplementation(async (query) => {
          if (query.table === "identities") throw new Error("connection reset")
          return select(query)
        })
        throw new Error("connection reset")
      })

      expect((await set(NEW_PASSWORD)).status).toBe(500)
      vi.mocked(server.db.select).mockRestore()

      expect(storedHash(server)).not.toBe(replaced)
      expect(resets(server)).toEqual([])
      expect(
        server.logCalls.filter(
          (call) => call.message === "password reset restore failed"
        )
      ).not.toEqual([])
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(server.sentPasswordUpdates).toEqual([])
      expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
    })

    it.each([
      ["arrives", false],
      ["is lost", true]
    ])(
      "keeps the reset closed after a competing change when its reply %s",
      async (_name, lost) => {
        const { server, set, aroundPasswordWrite } =
          await verifiedReset(transaction)
        const competing = "scrypt$14$competing"
        aroundPasswordWrite(async (write) => {
          await server.db.update({
            table: "identities",
            where: { provider: { eq: "password" } },
            values: { passwordHash: competing }
          })
          const rows = await write()
          if (lost) throw new Error("connection reset")
          return rows
        })

        const response = await set(NEW_PASSWORD)

        expect(await errorOf(response)).toEqual(
          lost ? [500, "internalError"] : [409, "conflict"]
        )
        expect(storedHash(server)).toBe(competing)
        expect(resets(server)).toEqual([])
        expect(server.db.sessions()).not.toContainEqual(
          expect.objectContaining({ amr: ["otp"] })
        )
        await new Promise((resolve) => setTimeout(resolve, 10))
        expect(server.sentPasswordUpdates).toEqual([])
      }
    )
  }
)

describe.each([
  [true, false],
  [false, false],
  [true, true],
  [false, true]
])(
  "a reset whose password write loses its reply during an email update (transaction: %s, first password: %s)",
  (transaction, firstPassword) => {
    async function interruptedReset() {
      const reset = await verifiedReset(transaction, firstPassword)
      const { server, token } = reset
      const started = await server.auth.handler(
        request("POST", "/api/auth/user/update-email/start", {
          token,
          headers: BEARER
        })
      )
      expect(started.status).toBe(200)
      expect(
        server.db.rows("verifications").filter((row) => row.sessionId)
      ).toHaveLength(2)
      return reset
    }

    it("deletes the flows of the sessions it ended", async () => {
      const { server, set, aroundPasswordWrite } = await interruptedReset()
      aroundPasswordWrite(loseReply)

      expect((await set(NEW_PASSWORD)).status).toBe(200)

      expect(server.db.rows("verifications")).toEqual([])
      expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
      await vi.waitFor(() => expect(server.sentPasswordUpdates).toHaveLength(1))
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(server.sentPasswordUpdates).toHaveLength(1)
    })

    it.each([
      ["distinct times", 100, (index: number) => new Date(index)],
      ["one shared time", 100, () => new Date(0)],
      ["one shared time past a page", 101, () => new Date(0)]
    ])("finds those flows past %s", async (_, count, createdAt) => {
      const { server, set, aroundPasswordWrite } = await interruptedReset()
      const flow = server.db.rows("verifications").find((row) => row.sessionId)
      for (let index = 0; index < count; index++) {
        await server.db.insert({
          table: "verifications",
          values: {
            ...required(flow, "an email update flow"),
            id: crypto.randomUUID(),
            sessionId: null,
            createdAt: createdAt(index)
          }
        })
      }
      aroundPasswordWrite(loseReply)

      expect((await set(NEW_PASSWORD)).status).toBe(200)

      expect(
        server.db.rows("verifications").filter((row) => row.sessionId)
      ).toEqual([])
      expect(server.db.rows("verifications")).toHaveLength(count)
    })

    it("still signs in when deleting those flows fails", async () => {
      const { server, set, aroundPasswordWrite } = await interruptedReset()
      const select = server.db.select.bind(server.db)
      aroundPasswordWrite(async (write) => {
        await write()
        vi.spyOn(server.db, "select").mockImplementation(async (query) => {
          if (query.table === "verifications") {
            throw new Error("connection reset")
          }
          return select(query)
        })
        throw new Error("connection reset")
      })

      expect((await set(NEW_PASSWORD)).status).toBe(200)
      vi.mocked(server.db.select).mockRestore()

      expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
      expect(
        server.logCalls.filter(
          (call) => call.message === "password reset cleanup failed"
        )
      ).not.toEqual([])
      await vi.waitFor(() => expect(server.sentPasswordUpdates).toHaveLength(1))
      expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
    })
  }
)
