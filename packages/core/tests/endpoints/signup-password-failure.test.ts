import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthUser, AuthWrite } from "../../src/core/auth-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { beforeWrite } from "../helpers/before-write"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import {
  readRefreshCookie,
  refreshCookieFor,
  request
} from "../helpers/request"
import { required } from "../helpers/required"

afterEach(() => {
  vi.restoreAllMocks()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"

const post = (
  server: TestServer,
  path: string,
  body: unknown = {},
  options: Parameters<typeof request>[2] = {}
) =>
  server.auth.handler(request("POST", `/api/auth${path}`, { ...options, body }))

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

const insertsPassword = (write: AuthWrite) =>
  "insert" in write &&
  write.insert.table === "identities" &&
  write.insert.values.provider === "password"

async function signUpFailing(
  options: { transaction: boolean; generateId: boolean; guest?: boolean },
  failing: (write: AuthWrite) => boolean
) {
  const database = createMemoryDatabase({ transaction: options.transaction })
  const failed: AuthWrite[] = []
  beforeWrite(database, (write) => {
    if (!failing(write)) return
    failed.push(write)
    throw new Error("database unavailable")
  })
  const server = await createTestServer({
    database,
    guest: true,
    password: { verifyPasswordStrength: () => true },
    ...(options.generateId ? { generateId: () => crypto.randomUUID() } : {})
  })
  let cookies: Record<string, string> = {}
  let guest: AuthUser | undefined
  if (options.guest) {
    const response = await post(server, "/sign-in/guest")
    guest = ((await response.json()) as { user: AuthUser }).user
    cookies = refreshCookieFor(
      required(readRefreshCookie(response), "guest cookie").value,
      guest.id
    )
  }
  await post(server, "/sign-in/send-code", { emailAddress: EMAIL })
  await post(server, "/sign-in/code", { code: lastCode(server) }, { cookies })

  const response = await post(
    server,
    "/sign-in/set-password",
    { password: PASSWORD },
    { cookies }
  )

  return { server, response, failed, guest }
}

describe.each([
  { transaction: true, generateId: true },
  { transaction: true, generateId: false },
  { transaction: false, generateId: true },
  { transaction: false, generateId: false }
])("a sign-up whose password insert fails (%o)", (options) => {
  it("leaves no account without a password", async () => {
    const { server, response, failed } = await signUpFailing(
      options,
      insertsPassword
    )

    expect(response.status).toBe(500)
    expect(failed).toHaveLength(1)
    expect(server.db.users()).toEqual([])
    expect(server.db.rows("identities")).toEqual([])
    expect(server.db.sessions()).toEqual([])
  })

  it("leaves a guest a guest", async () => {
    const { server, response, guest } = await signUpFailing(
      { ...options, guest: true },
      insertsPassword
    )

    expect(response.status).toBe(500)
    expect(server.db.users()).toEqual([
      expect.objectContaining({
        id: guest?.id,
        type: "guest",
        emailAddress: null
      })
    ])
    expect(server.db.rows("identities")).toEqual([])
  })
})

it("logs an undo that fails", async () => {
  const { server, response } = await signUpFailing(
    { transaction: false, generateId: false },
    (write) =>
      insertsPassword(write) ||
      ("delete" in write && write.delete.table === "users")
  )

  expect(response.status).toBe(409)
  expect(server.logCalls).toContainEqual(
    expect.objectContaining({
      level: "error",
      message: "password sign-up restore failed",
      data: expect.objectContaining({ errorName: "Error" })
    })
  )
})
