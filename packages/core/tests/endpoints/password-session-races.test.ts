import { afterEach, describe, expect, it, vi } from "vitest"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { beforeWrite } from "../helpers/before-write"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { request } from "../helpers/request"
import { required } from "../helpers/required"

afterEach(() => {
  vi.restoreAllMocks()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"
const NEW_PASSWORD = "staple battery horse"
const BEARER = { "x-auth-transport": "bearer" }

const passwords = (transaction = true) =>
  createTestServer({
    database: createMemoryDatabase({ transaction }),
    password: { verifyPasswordStrength: () => true },
    rateLimit: { passwords: { capacity: 100, refill: "1m" } }
  })

const post = (
  server: TestServer,
  path: string,
  body: unknown = {},
  options: Parameters<typeof request>[2] = {}
) =>
  server.auth.handler(request("POST", `/api/auth${path}`, { ...options, body }))

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

const errorOf = async (response: Response) =>
  [
    response.status,
    ((await response.json()) as { code?: string }).code
  ] as const

const signIn = (server: TestServer, password: string) =>
  post(server, "/sign-in/password", { emailAddress: EMAIL, password })

async function startSignUp(server: TestServer) {
  await post(server, "/sign-in/send-code", { emailAddress: EMAIL })
  await post(server, "/sign-in/code", { code: lastCode(server) })

  return () => post(server, "/sign-in/set-password", { password: PASSWORD })
}

async function signUp(server: TestServer) {
  const response = await (await startSignUp(server))()
  expect(response.status).toBe(200)

  return ((await response.json()) as { token: string }).token
}

async function reset(server: TestServer) {
  const started = await post(
    server,
    "/reset-password/start",
    { emailAddress: EMAIL },
    { headers: BEARER }
  )
  const { passwordResetSessionToken } = (await started.json()) as {
    passwordResetSessionToken: string
  }
  await post(
    server,
    "/reset-password/verify",
    { code: lastCode(server), passwordResetSessionToken },
    { headers: BEARER }
  )

  return post(
    server,
    "/reset-password/set-new-password",
    { newPassword: NEW_PASSWORD, passwordResetSessionToken },
    { headers: BEARER }
  )
}

async function change(server: TestServer, token: string) {
  const options = { token, headers: BEARER }
  const started = await post(server, "/user/update-password/start", {}, options)
  const { passwordUpdateSessionToken, identityVerificationSessionToken } =
    (await started.json()) as Record<string, string>
  await post(
    server,
    "/user/verify/password",
    { password: PASSWORD, identityVerificationSessionToken },
    options
  )

  return post(
    server,
    "/user/update-password/set-new-password",
    { newPassword: NEW_PASSWORD, passwordUpdateSessionToken },
    options
  )
}

function aroundSessionInsert(
  server: TestServer,
  when: "before" | "after",
  write: () => Promise<Response>
) {
  const insert = server.db.insert.bind(server.db)
  let written: Promise<Response> | undefined
  vi.spyOn(server.db, "insert").mockImplementation(async (query) => {
    if (query.table !== "sessions" || written) return insert(query)
    if (when === "before") {
      written = write()
      await written
    }
    const row = await insert(query)
    if (when === "after") {
      written = write()
      await written
    }

    return row
  })

  return () => required(written, "password write")
}

describe("a password reset that crashes after its write", () => {
  async function crashedReset(transaction: boolean) {
    const server = await passwords(transaction)
    await signUp(server)
    expect((await signIn(server, PASSWORD)).status).toBe(200)
    expect(server.db.sessions()).toHaveLength(2)
    const update = server.db.update.bind(server.db)
    const crashing = vi
      .spyOn(server.db, "update")
      .mockImplementation(async (query) => {
        const rows = await update(query)
        if (query.table === "identities") throw new Error("crashed")

        return rows
      })
    const recover = beforeWrite(server.db, (write, inTransaction) => {
      const table = "update" in write && write.update.table
      if (inTransaction && table === "identities") throw new Error("crashed")
    })
    const started = new Date()

    expect((await reset(server)).status).toBe(transaction ? 500 : 200)
    crashing.mockRestore()
    recover()

    return { server, started }
  }

  it("without transaction, leaves no session older than the reset", async () => {
    const { server, started } = await crashedReset(false)

    expect(
      server.db.sessions().filter((session) => session.createdAt < started)
    ).toEqual([])
  })

  it("with transaction, applies nothing: the old password and its sessions stand", async () => {
    const { server } = await crashedReset(true)

    expect(server.db.sessions()).toHaveLength(2)
    expect((await signIn(server, PASSWORD)).status).toBe(200)
    expect(await errorOf(await signIn(server, NEW_PASSWORD))).toEqual([
      401,
      "incorrectPassword"
    ])
  })
})

const writes = {
  "a reset": (server: TestServer) => reset(server),
  "a signed-in password change": (server: TestServer, token: string) =>
    change(server, token)
}

describe.each(Object.entries(writes))(
  "a password sign-in racing %s",
  (_name, write) => {
    it.each(["before", "after"] as const)(
      "keeps no session made with the old password, written %s its insert",
      async (when) => {
        const server = await passwords()
        const token = await signUp(server)
        const written = aroundSessionInsert(server, when, () =>
          write(server, token)
        )

        const response = await signIn(server, PASSWORD)

        expect((await written()).status).toBeLessThan(300)
        expect(await errorOf(response)).toEqual([401, "incorrectPassword"])
        expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
        expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
      }
    )
  }
)

describe("a password sign-in", () => {
  it("makes one session with one extra read of the password", async () => {
    const server = await passwords()
    await signUp(server)
    const select = vi.spyOn(server.db, "select")
    const before = server.db.sessions().length

    expect((await signIn(server, PASSWORD)).status).toBe(200)
    expect(server.db.sessions()).toHaveLength(before + 1)
    expect(
      select.mock.calls.filter(([query]) => query.table === "identities")
    ).toHaveLength(2)
  })
})

describe("a password sign-up racing a reset", () => {
  it("keeps no session made with the replaced password", async () => {
    const server = await passwords()
    const finish = await startSignUp(server)
    const written = aroundSessionInsert(server, "before", () => reset(server))

    const response = await finish()

    expect((await written()).status).toBe(200)
    expect(await errorOf(response)).toEqual([409, "conflict"])
    expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
  })
})
